//! One Host events stream (`GET /v1/events`) per Host session, shared by every
//! subscriber in this process. The controller connects while anyone listens,
//! resumes with `Last-Event-ID`, reconnects with jitter and reports its health
//! so callers can fall back to polling while it is down.
use crate::{
    host::HostSession,
    model::{Error, ErrorCode},
    Result,
};
use hyper::body::HttpBody;
use serde::Serialize;
use serde_json::Value;
use std::{
    sync::{Arc, Mutex as StdMutex, Weak},
    time::Duration,
};
use tokio::sync::{broadcast, watch};

/// The capability a Host advertises when it serves `GET /v1/events`.
pub const CAPABILITY: &str = "host-events-v1";
/// Frames larger than this are not ours; the stream is dropped and reopened.
const FRAME_LIMIT: usize = 256 * 1024;

/// One delivered event. `keepalive` frames are consumed here and never delivered.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HostEvent {
    pub kind: String,
    pub id: String,
    pub data: Value,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Health {
    /// No stream yet, or reconnecting after a clean end.
    Connecting,
    /// The stream is open and the Host has said `ready`.
    Live,
    /// The last attempt failed; the controller retries with backoff.
    Down,
    /// This Host does not offer the stream; keep polling.
    Unsupported,
}

#[derive(Clone, Copy)]
pub(crate) struct Timing {
    /// Longest silence before the stream counts as dead (the Host sends a keepalive every 15 s).
    pub idle: Duration,
    /// First retry delay after a failure; doubles up to `max_backoff`.
    pub backoff: Duration,
    pub max_backoff: Duration,
    /// Upper bound of the random delay before reopening after a clean end.
    pub reopen_jitter: Duration,
    /// How long to wait before asking an unsupporting Host again.
    pub unsupported_retry: Duration,
}
impl Default for Timing {
    fn default() -> Self {
        Self {
            idle: Duration::from_secs(45),
            backoff: Duration::from_secs(1),
            max_backoff: Duration::from_secs(30),
            reopen_jitter: Duration::from_secs(2),
            unsupported_retry: Duration::from_secs(60),
        }
    }
}

pub struct HostEvents {
    session: Weak<HostSession>,
    sender: broadcast::Sender<HostEvent>,
    health: watch::Sender<Health>,
    running: StdMutex<bool>,
    cursor: StdMutex<Option<String>>,
    timing: Timing,
}

/// What a subscriber holds. Dropping it unsubscribes; the stream closes once
/// nobody listens (at the latest on the next keepalive).
pub struct Subscription {
    pub events: broadcast::Receiver<HostEvent>,
    pub health: watch::Receiver<Health>,
}

impl HostEvents {
    pub(crate) fn new(session: Weak<HostSession>, timing: Timing) -> Arc<Self> {
        Arc::new(Self {
            session,
            sender: broadcast::channel(256).0,
            health: watch::channel(Health::Connecting).0,
            running: StdMutex::new(false),
            cursor: StdMutex::new(None),
            timing,
        })
    }

    pub fn health(&self) -> Health {
        *self.health.borrow()
    }

    /// Listen to this Host. The first subscriber starts the stream.
    pub fn subscribe(self: &Arc<Self>) -> Subscription {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        let subscription = Subscription {
            events: self.sender.subscribe(),
            health: self.health.subscribe(),
        };
        if !*running {
            *running = true;
            let this = self.clone();
            tokio::spawn(async move { this.run().await });
        }
        subscription
    }

    /// Whether to keep going. Decided under the same lock `subscribe` takes, so
    /// a subscriber arriving while the task winds down always gets a new task.
    fn keep_running(&self) -> bool {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        if self.sender.receiver_count() == 0 || self.session.strong_count() == 0 {
            *running = false;
            self.health.send_replace(Health::Connecting);
            return false;
        }
        true
    }

    async fn run(self: Arc<Self>) {
        let mut failures = 0u32;
        while self.keep_running() {
            let Some(session) = self.session.upgrade() else {
                continue;
            };
            if !session.supports(CAPABILITY).await {
                drop(session);
                self.health.send_replace(Health::Unsupported);
                self.idle_wait(self.timing.unsupported_retry).await;
                continue;
            }
            let outcome = self.connect_once(&session).await;
            drop(session);
            let wait = match outcome {
                // The Host ended a stream it had opened (its lifetime ran out):
                // reopen soon and resume. Health stays as it was, so pollers do
                // not speed up for a planned reconnect.
                Ok(true) => {
                    failures = 0;
                    jitter(self.timing.reopen_jitter)
                }
                // Ended before `ready`, or failed: back off.
                outcome => {
                    let error = outcome
                        .err()
                        .unwrap_or_else(|| Error::new(ErrorCode::Unreachable));
                    failures = failures.saturating_add(1);
                    self.health.send_replace(Health::Down);
                    let base = error
                        .retry_after_ms
                        .map(Duration::from_millis)
                        .unwrap_or_else(|| {
                            self.timing
                                .backoff
                                .saturating_mul(1 << failures.min(6).saturating_sub(1))
                                .min(self.timing.max_backoff)
                        });
                    base + jitter(base / 2)
                }
            };
            self.idle_wait(wait).await;
        }
    }

    /// Sleep, waking early when the last subscriber leaves.
    async fn idle_wait(&self, wait: Duration) {
        let deadline = tokio::time::Instant::now() + wait;
        while tokio::time::Instant::now() < deadline && self.sender.receiver_count() > 0 {
            let step = (deadline - tokio::time::Instant::now()).min(Duration::from_millis(250));
            tokio::time::sleep(step).await;
        }
    }

    /// Open one stream and read it until it ends. `Ok` after a clean end
    /// (lifetime reached, Host closed it, nobody listening), saying whether the
    /// Host got as far as `ready`; `Err` otherwise.
    async fn connect_once(&self, session: &HostSession) -> Result<bool> {
        let cursor = self.cursor.lock().ok().and_then(|c| c.clone());
        let open = |token: zeroize::Zeroizing<String>| {
            let cursor = cursor.clone();
            async move {
                let mut connection = session.connect().await?;
                let response = connection
                    .stream(&format!("Bearer {}", token.as_str()), cursor.as_deref())
                    .await?;
                // The connection task must outlive the body.
                Ok::<_, Error>((connection, response))
            }
        };
        let token = session.token(None).await?;
        let (_connection, response) = match open(token.clone()).await {
            Err(error) if error.code == ErrorCode::CredentialsRejected => {
                open(session.token(Some(&token)).await?).await?
            }
            other => other?,
        };
        drop(token);
        let mut body = response.into_body();
        let mut buffer: Vec<u8> = Vec::new();
        let mut ready = false;
        loop {
            let chunk = match tokio::time::timeout(self.timing.idle, body.data()).await {
                Err(_) => return Err(Error::new(ErrorCode::Timeout)),
                Ok(None) => return Ok(ready),
                Ok(Some(Err(_))) => return Err(Error::new(ErrorCode::Unreachable)),
                Ok(Some(Ok(chunk))) => chunk,
            };
            buffer.extend_from_slice(&chunk);
            while let Some(end) = frame_end(&buffer) {
                let frame: Vec<u8> = buffer.drain(..end.1).collect();
                if let Some(event) = parse(&frame[..end.0]) {
                    ready |= event.kind == "ready";
                    if !self.deliver(event) {
                        return Ok(true);
                    }
                }
            }
            if buffer.len() > FRAME_LIMIT {
                return Err(Error::new(ErrorCode::Internal));
            }
        }
    }

    /// Record the cursor and pass the event on. `false` once nobody listens.
    fn deliver(&self, event: HostEvent) -> bool {
        if !event.id.is_empty() {
            if let Ok(mut cursor) = self.cursor.lock() {
                *cursor = Some(event.id.clone());
            }
        }
        match event.kind.as_str() {
            "keepalive" => {}
            "ready" => {
                self.health.send_replace(Health::Live);
                let _ = self.sender.send(event);
            }
            _ => {
                let _ = self.sender.send(event);
            }
        }
        self.sender.receiver_count() > 0
    }
}

/// Where the first complete frame ends: (content length, length including the blank line).
fn frame_end(buffer: &[u8]) -> Option<(usize, usize)> {
    let mut i = 0;
    while i + 1 < buffer.len() {
        if buffer[i] == b'\n' {
            if buffer[i + 1] == b'\n' {
                return Some((i, i + 2));
            }
            if buffer[i + 1] == b'\r' && buffer.get(i + 2) == Some(&b'\n') {
                return Some((i, i + 3));
            }
        }
        i += 1;
    }
    None
}

fn parse(frame: &[u8]) -> Option<HostEvent> {
    let text = std::str::from_utf8(frame).ok()?;
    let (mut kind, mut id, mut data) = (String::from("message"), String::new(), String::new());
    for line in text.lines() {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.starts_with(':') {
            continue;
        }
        let (field, value) = line.split_once(':').unwrap_or((line, ""));
        let value = value.strip_prefix(' ').unwrap_or(value);
        match field {
            "event" => kind = value.to_owned(),
            "id" => id = value.to_owned(),
            "data" => {
                if !data.is_empty() {
                    data.push('\n');
                }
                data.push_str(value);
            }
            _ => {}
        }
    }
    let data = if data.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&data).ok()?
    };
    Some(HostEvent { kind, id, data })
}

/// A random delay in `[0, upper]`, so launchers do not reconnect in step.
fn jitter(upper: Duration) -> Duration {
    let millis = upper.as_millis() as u64;
    if millis == 0 {
        return Duration::ZERO;
    }
    let random = u64::from_le_bytes(
        uuid::Uuid::new_v4().as_bytes()[..8]
            .try_into()
            .unwrap_or([0; 8]),
    );
    Duration::from_millis(random % (millis + 1))
}

#[cfg(test)]
#[path = "host_events_tests.rs"]
mod tests;
