use crate::{Error, ErrorCode, Result};
use std::{
    collections::{HashMap, VecDeque},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tokio::sync::{Notify, OwnedSemaphorePermit, Semaphore};

static GLOBAL_REQUESTS: OnceLock<Arc<Semaphore>> = OnceLock::new();
static GLOBAL_ORDINARY: OnceLock<Arc<Semaphore>> = OnceLock::new();
static GLOBAL_URGENT: OnceLock<Arc<Semaphore>> = OnceLock::new();
static GLOBAL_BACKGROUND: OnceLock<Arc<Semaphore>> = OnceLock::new();
static GLOBAL_BULK: OnceLock<Arc<Semaphore>> = OnceLock::new();
static CAPACITY_CHANGED: Notify = Notify::const_new();
const MIN_ORDINARY: usize = 2;
const INITIAL_ORDINARY: usize = 3;
const MAX_ORDINARY: usize = 5;
const FOREGROUND_BURST: usize = 3;

/// Capacity priority grants no authentication or rate-limit exemption.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RequestPriority {
    Background,
    Foreground,
    Urgent,
}
impl RequestPriority {
    fn from_interactive(interactive: bool) -> Self {
        if interactive {
            Self::Foreground
        } else {
            Self::Background
        }
    }
}

/// A shared background GET can acquire an interactive reader while still queued.
#[derive(Clone)]
pub(crate) struct RequestClass {
    priority: RequestPriority,
    promoted: Option<Arc<AtomicBool>>,
}
impl From<RequestPriority> for RequestClass {
    fn from(priority: RequestPriority) -> Self {
        Self {
            priority,
            promoted: None,
        }
    }
}
impl RequestClass {
    pub(crate) fn shared_read(priority: RequestPriority) -> Self {
        let promoted =
            (priority == RequestPriority::Background).then(|| Arc::new(AtomicBool::new(false)));
        Self { priority, promoted }
    }
    pub(crate) fn promote(&self) {
        if let Some(promoted) = &self.promoted {
            if !promoted.swap(true, Ordering::Relaxed) {
                CAPACITY_CHANGED.notify_waiters();
            }
        }
    }
    pub(crate) fn priority(&self) -> RequestPriority {
        if self
            .promoted
            .as_ref()
            .is_some_and(|value| value.load(Ordering::Relaxed))
        {
            RequestPriority::Foreground
        } else {
            self.priority
        }
    }
}

fn now() -> Instant {
    tokio::time::Instant::now().into_std()
}

fn local_busy() -> Error {
    Error::new(ErrorCode::ServerBusy).local_pressure()
}

fn local_rate_limit(wait: Duration) -> Error {
    let mut error = Error::new(ErrorCode::RateLimited).local_pressure();
    error.retry_after_ms = Some(wait.as_millis().max(1) as u64);
    error
}

pub struct TokenBucket {
    capacity: f64,
    tokens: f64,
    updated: Instant,
    paused_until: Instant,
}
impl TokenBucket {
    pub fn new(now: Instant) -> Self {
        Self::with_capacity(now, 40.)
    }
    fn with_capacity(now: Instant, capacity: f64) -> Self {
        Self {
            capacity,
            tokens: capacity,
            updated: now,
            paused_until: now,
        }
    }
    fn available(&self, now: Instant) -> f64 {
        (self.tokens
            + now.saturating_duration_since(self.updated).as_secs_f64() * self.capacity / 60.)
            .min(self.capacity)
    }
    fn wait(&self, interactive: bool, now: Instant) -> Duration {
        let required = if interactive { 1. } else { 11. };
        let refill = (required - self.available(now)).max(0.) * 60. / self.capacity;
        self.paused_until
            .saturating_duration_since(now)
            .max(Duration::from_secs_f64(refill))
    }
    pub fn admit(&mut self, interactive: bool, now: Instant) -> Result<()> {
        let wait = self.wait(interactive, now);
        if !wait.is_zero() {
            return Err(local_rate_limit(wait));
        }
        self.tokens = self.available(now) - 1.;
        self.updated = now;
        Ok(())
    }
    pub fn pause(&mut self, delay: Duration) {
        self.pause_at(now(), delay);
    }
    fn pause_at(&mut self, now: Instant, delay: Duration) {
        self.paused_until = self.paused_until.max(
            now.checked_add(delay)
                .unwrap_or_else(|| now + Duration::from_secs(100 * 365 * 86400)),
        );
    }
}

pub struct Scheduler {
    host: Arc<Mutex<HostQueue>>,
    bulk: Arc<Semaphore>,
}

#[derive(Clone)]
struct Request {
    class: RequestClass,
    authenticated: bool,
}
impl Request {
    fn interactive(&self) -> bool {
        self.class.priority() != RequestPriority::Background
    }
}

struct HostQueue {
    buckets: [TokenBucket; 2],
    waiters: VecDeque<(u64, Request)>,
    next_id: u64,
    ordinary: usize,
    urgent: bool,
    background: bool,
    foreground_streak: usize,
    limit: usize,
    baseline: Option<Duration>,
    healthy: usize,
    recover_at: Instant,
}
impl HostQueue {
    fn new(now: Instant) -> Self {
        Self {
            buckets: [TokenBucket::new(now), TokenBucket::with_capacity(now, 240.)],
            waiters: VecDeque::new(),
            next_id: 0,
            ordinary: 0,
            urgent: false,
            background: false,
            foreground_streak: 0,
            limit: INITIAL_ORDINARY,
            baseline: None,
            healthy: 0,
            recover_at: now,
        }
    }

    fn can_start(&self, priority: RequestPriority) -> bool {
        match priority {
            RequestPriority::Urgent => !self.urgent,
            RequestPriority::Foreground => self.ordinary < self.limit,
            RequestPriority::Background => {
                !self.background
                    && self.ordinary < self.limit
                    && GLOBAL_BACKGROUND
                        .get()
                        .is_none_or(|global| global.available_permits() > 0)
            }
        }
    }

    fn next(&self, urgent: bool, now: Instant) -> Option<u64> {
        let first_ready = |priority| {
            if !self.can_start(priority) {
                return None;
            }
            // A request waiting for its rate budget cannot hold up a separate bucket.
            self.waiters
                .iter()
                .find(|(_, request)| {
                    request.class.priority() == priority
                        && self.buckets[usize::from(request.authenticated)]
                            .wait(request.interactive(), now)
                            .is_zero()
                })
                .map(|(id, _)| *id)
        };
        if urgent {
            return first_ready(RequestPriority::Urgent);
        }
        let background = first_ready(RequestPriority::Background);
        if background.is_some() && self.foreground_streak >= FOREGROUND_BURST {
            background
        } else {
            first_ready(RequestPriority::Foreground).or(background)
        }
    }

    fn started(&mut self, priority: RequestPriority) -> bool {
        match priority {
            RequestPriority::Urgent => self.urgent = true,
            RequestPriority::Foreground => {
                self.ordinary += 1;
                self.foreground_streak = if self
                    .waiters
                    .iter()
                    .any(|(_, request)| request.class.priority() == RequestPriority::Background)
                {
                    (self.foreground_streak + 1).min(FOREGROUND_BURST)
                } else {
                    0
                };
            }
            RequestPriority::Background => {
                self.ordinary += 1;
                self.background = true;
                self.foreground_streak = 0;
            }
        }
        priority != RequestPriority::Urgent && self.ordinary == self.limit
    }

    fn finished(&mut self, priority: RequestPriority) {
        if priority == RequestPriority::Urgent {
            self.urgent = false;
        } else {
            self.ordinary -= 1;
            if priority == RequestPriority::Background {
                self.background = false;
            }
        }
    }

    fn decrease(&mut self, now: Instant) {
        if now >= self.recover_at {
            self.limit = (self.limit / 2).max(MIN_ORDINARY);
            self.healthy = 0;
            // Coalesce simultaneous refusals and let the reduced window drain.
            self.recover_at = now + Duration::from_secs(1);
        }
    }

    fn read_completed(
        &mut self,
        started: Instant,
        latency: Duration,
        saturated: bool,
        now: Instant,
    ) {
        if started < self.recover_at {
            return;
        }
        let baseline = self.baseline.unwrap_or(latency);
        let saturated = saturated || self.ordinary >= self.limit;
        if saturated && latency > (baseline * 2).max(baseline + Duration::from_millis(50)) {
            self.decrease(now);
        } else if saturated {
            self.baseline = Some(baseline.min(latency));
            self.healthy += 1;
            if self.healthy >= self.limit {
                self.limit = (self.limit + 1).min(MAX_ORDINARY);
                self.healthy = 0;
            }
        } else {
            // Unsaturated samples can re-anchor the baseline when the link changes.
            self.baseline = Some((baseline * 3 + latency) / 4);
        }
    }
}

struct Queued<'a> {
    host: &'a Mutex<HostQueue>,
    id: u64,
}
impl Drop for Queued<'_> {
    fn drop(&mut self) {
        if let Ok(mut host) = self.host.lock() {
            host.waiters.retain(|(id, _)| *id != self.id);
        }
        CAPACITY_CHANGED.notify_waiters();
    }
}

pub struct Admission {
    host: Arc<Mutex<HostQueue>>,
    priority: RequestPriority,
    permits: Option<GlobalAdmission>,
    started: Instant,
    saturated: bool,
}
impl Admission {
    pub(crate) fn read_completed(&self, latency: Duration) {
        if self.priority != RequestPriority::Urgent {
            if let Ok(mut host) = self.host.lock() {
                host.read_completed(self.started, latency, self.saturated, now());
            }
        }
    }
}
impl Drop for Admission {
    fn drop(&mut self) {
        drop(self.permits.take());
        if let Ok(mut host) = self.host.lock() {
            host.finished(self.priority);
        }
        CAPACITY_CHANGED.notify_waiters();
    }
}

struct GlobalAdmission {
    _global: OwnedSemaphorePermit,
    _lane: OwnedSemaphorePermit,
    _background: Option<OwnedSemaphorePermit>,
}
impl GlobalAdmission {
    fn try_acquire(priority: RequestPriority) -> Option<Self> {
        let (lane, limit) = if priority == RequestPriority::Urgent {
            (&GLOBAL_URGENT, 2)
        } else {
            (&GLOBAL_ORDINARY, 10)
        };
        let lane = Self::permit(lane, limit)?;
        let background = if priority == RequestPriority::Background {
            Some(Self::permit(&GLOBAL_BACKGROUND, 8)?)
        } else {
            None
        };
        Some(Self {
            _global: Self::permit(&GLOBAL_REQUESTS, 12)?,
            _lane: lane,
            _background: background,
        })
    }

    fn permit(semaphore: &OnceLock<Arc<Semaphore>>, limit: usize) -> Option<OwnedSemaphorePermit> {
        semaphore
            .get_or_init(|| Arc::new(Semaphore::new(limit)))
            .clone()
            .try_acquire_owned()
            .ok()
    }
}

impl Default for Scheduler {
    fn default() -> Self {
        Self {
            host: Arc::new(Mutex::new(HostQueue::new(now()))),
            bulk: Arc::new(Semaphore::new(1)),
        }
    }
}

impl Scheduler {
    pub fn for_origin(origin: &str) -> Result<Arc<Self>> {
        static OWNERS: OnceLock<Mutex<HashMap<String, Arc<Scheduler>>>> = OnceLock::new();
        let mut owners = OWNERS
            .get_or_init(Default::default)
            .lock()
            .map_err(|_| Error::new(ErrorCode::Internal))?;
        let now = now();
        // Keep an idle origin through its refill window even when every pool is
        // retired. Repeated failed enrollment must not refill a fresh bucket.
        owners.retain(|_, scheduler| {
            Arc::strong_count(scheduler) > 1
                || scheduler.host.lock().is_ok_and(|host| {
                    host.buckets.iter().any(|bucket| {
                        now.saturating_duration_since(bucket.updated) < Duration::from_secs(120)
                            || bucket.paused_until > now
                    })
                })
        });
        if let Some(scheduler) = owners.get(origin) {
            return Ok(scheduler.clone());
        }
        if owners.len() >= 128 {
            return Err(local_busy());
        }
        let scheduler = Arc::new(Self::default());
        owners.insert(origin.into(), scheduler.clone());
        Ok(scheduler)
    }

    pub fn paused_for(&self) -> Duration {
        self.host
            .lock()
            .map(|host| {
                host.buckets[0]
                    .paused_until
                    .saturating_duration_since(now())
            })
            .unwrap_or_default()
    }

    /// Immediate capacity probe used by integration tests.
    #[doc(hidden)]
    pub fn admit_bulk(&self) -> Result<(OwnedSemaphorePermit, OwnedSemaphorePermit)> {
        let paused = self.paused_for();
        if !paused.is_zero() {
            return Err(local_rate_limit(paused));
        }
        let local = self
            .bulk
            .clone()
            .try_acquire_owned()
            .map_err(|_| local_busy())?;
        let global = GlobalAdmission::permit(&GLOBAL_BULK, 2).ok_or_else(local_busy)?;
        Ok((local, global))
    }

    /// Transfers retain independent per-Host and global capacity through the final body frame.
    pub(crate) async fn admit_bulk_request(
        &self,
    ) -> Result<(OwnedSemaphorePermit, OwnedSemaphorePermit)> {
        loop {
            let paused = self.paused_for();
            if !paused.is_zero() {
                tokio::time::sleep(paused).await;
            }
            let local = self
                .bulk
                .clone()
                .acquire_owned()
                .await
                .map_err(|_| Error::new(ErrorCode::Internal))?;
            let global = GLOBAL_BULK
                .get_or_init(|| Arc::new(Semaphore::new(2)))
                .clone()
                .acquire_owned()
                .await
                .map_err(|_| Error::new(ErrorCode::Internal))?;
            if self.paused_for().is_zero() {
                return Ok((local, global));
            }
        }
    }

    /// Immediate capacity probe used by integration tests.
    #[doc(hidden)]
    pub fn admit(&self, interactive: bool) -> Result<Admission> {
        let request = Request {
            class: RequestPriority::from_interactive(interactive).into(),
            authenticated: false,
        };
        let mut host = self
            .host
            .lock()
            .map_err(|_| Error::new(ErrorCode::Internal))?;
        let now = now();
        if !host.can_start(request.class.priority()) || host.next(false, now).is_some() {
            return Err(local_busy());
        }
        self.start(&mut host, &request, now)
    }

    fn start(&self, host: &mut HostQueue, request: &Request, now: Instant) -> Result<Admission> {
        let priority = request.class.priority();
        let permits = GlobalAdmission::try_acquire(priority).ok_or_else(local_busy)?;
        host.buckets[usize::from(request.authenticated)]
            .admit(priority != RequestPriority::Background, now)?;
        let saturated = host.started(priority);
        Ok(Admission {
            host: self.host.clone(),
            priority,
            permits: Some(permits),
            started: now,
            saturated,
        })
    }

    pub async fn admit_request(&self, interactive: bool) -> Result<Admission> {
        self.admit_priority_request(RequestPriority::from_interactive(interactive), false)
            .await
    }

    pub async fn admit_authenticated_request(&self, interactive: bool) -> Result<Admission> {
        self.admit_priority_request(RequestPriority::from_interactive(interactive), true)
            .await
    }

    /// FIFO within each eligible priority. A separate urgent slot remains available
    /// even at the minimum ordinary limit. Queued work owns no permits or tokens.
    pub async fn admit_priority_request(
        &self,
        priority: RequestPriority,
        authenticated: bool,
    ) -> Result<Admission> {
        self.admit_class(priority.into(), authenticated).await
    }

    pub(crate) async fn admit_class(
        &self,
        class: RequestClass,
        authenticated: bool,
    ) -> Result<Admission> {
        let urgent = class.priority() == RequestPriority::Urgent;
        let request = Request {
            class,
            authenticated,
        };
        let queued = {
            let mut host = self
                .host
                .lock()
                .map_err(|_| Error::new(ErrorCode::Internal))?;
            let id = host.next_id;
            host.next_id += 1;
            host.waiters.push_back((id, request.clone()));
            Queued {
                host: &self.host,
                id,
            }
        };
        loop {
            let changed = CAPACITY_CHANGED.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            let wait = {
                let mut host = self
                    .host
                    .lock()
                    .map_err(|_| Error::new(ErrorCode::Internal))?;
                let now = now();
                let budget =
                    host.buckets[usize::from(authenticated)].wait(request.interactive(), now);
                if !budget.is_zero() {
                    Some(budget)
                } else if host.next(urgent, now) == Some(queued.id) {
                    if let Ok(admission) = self.start(&mut host, &request, now) {
                        return Ok(admission);
                    }
                    // A partial global admission can release a permit without notifying.
                    Some(Duration::from_millis(20))
                } else {
                    None
                }
            };
            tokio::select! {
                _ = &mut changed => {},
                _ = async {
                    match wait {
                        Some(delay) => tokio::time::sleep(delay).await,
                        None => std::future::pending().await,
                    }
                } => {},
            }
        }
    }

    pub fn pause(&self, ms: u64) {
        self.observe_pressure(Some(ms));
    }

    pub(crate) fn observe_pressure(&self, retry_after_ms: Option<u64>) {
        if let Ok(mut host) = self.host.lock() {
            let now = now();
            host.decrease(now);
            if let Some(ms) = retry_after_ms {
                for bucket in &mut host.buckets {
                    bucket.pause_at(now, Duration::from_millis(ms));
                }
            }
        }
        CAPACITY_CHANGED.notify_waiters();
    }
}

/// Held by tests that use the process-wide request permits, so they do not
/// overlap. The paused-clock tests below count exact waits, and a permit held
/// by another test's real request turns into extra 20 ms retries.
#[cfg(test)]
pub(crate) static ADMISSION_TEST_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(test)]
mod adaptive_tests {
    use super::*;
    use std::{future::Future, task::Poll};

    use super::ADMISSION_TEST_LOCK as OWNER;
    const LATENCY: Duration = Duration::from_millis(120);

    fn limit(host: &Scheduler) -> usize {
        host.host.lock().unwrap().limit
    }

    async fn mock_request(host: &Scheduler, screen: bool, latency: Duration) {
        let request = host.admit_authenticated_request(screen).await.unwrap();
        tokio::time::sleep(latency).await;
        request.read_completed(latency);
    }

    async fn warm_up(host: &Scheduler) {
        for _ in 0..8 {
            futures_util::future::join_all((0..6).map(|_| mock_request(host, true, LATENCY))).await;
        }
        assert_eq!(limit(host), MAX_ORDINARY);
    }

    async fn roles_with_polls(host: &Scheduler) -> Duration {
        let started = tokio::time::Instant::now();
        let server_latencies = [LATENCY; 3];
        let (_, _, elapsed) = tokio::join!(
            mock_request(host, false, server_latencies[1]),
            mock_request(host, false, server_latencies[2]),
            async {
                futures_util::future::join_all(
                    (0..4).map(|_| mock_request(host, true, server_latencies[0])),
                )
                .await;
                started.elapsed()
            },
        );
        elapsed
    }

    #[tokio::test(start_paused = true)]
    async fn healthy_host_grows_and_roles_finish_sooner_with_background_polls() {
        let _owner = OWNER.lock().await;
        let cold = Scheduler::default();
        let cold_time = roles_with_polls(&cold).await;
        assert_eq!(cold_time, LATENCY * 2);

        let warm = Scheduler::default();
        warm_up(&warm).await;
        let warm_time = roles_with_polls(&warm).await;
        assert_eq!(warm_time, LATENCY);
        assert!(limit(&cold) < limit(&warm));
        println!(
            "mock Host Roles: cold {} ms, warmed {} ms",
            cold_time.as_millis(),
            warm_time.as_millis()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn fifty_requests_wait_past_the_old_queue_limit() {
        let _owner = OWNER.lock().await;
        let host = Scheduler::default();
        let start = tokio::time::Instant::now();
        let budget = crate::transport::REQUEST_BUDGET;
        let results = futures_util::future::join_all((0..50).map(|_| async {
            crate::transport::within_budget(budget, async {
                mock_request(&host, true, Duration::from_secs(1)).await;
                Ok(())
            })
            .await
        }))
        .await;
        assert!(results.into_iter().all(|result| result.is_ok()));
        assert!(start.elapsed() > Duration::from_secs(5));
    }

    #[tokio::test(start_paused = true)]
    async fn latency_busy_and_timeout_reduce_the_host_limit() {
        let _owner = OWNER.lock().await;
        let host = Scheduler::default();
        warm_up(&host).await;
        futures_util::future::join_all((0..5).map(|_| mock_request(&host, true, LATENCY * 3)))
            .await;
        assert_eq!(limit(&host), MIN_ORDINARY);
        for error in [
            Error::wire(409, "server_busy", None),
            Error::new(ErrorCode::Timeout),
        ] {
            tokio::time::advance(Duration::from_secs(1)).await;
            warm_up(&host).await;
            crate::transport::observe_error(&host, &error);
            assert_eq!(limit(&host), MIN_ORDINARY);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn retry_after_stops_every_lane_past_the_old_queue_cutoff() {
        let _owner = OWNER.lock().await;
        let host = Scheduler::default();
        crate::transport::observe_status(&host, 503, Some(2_000));
        assert_eq!(limit(&host), MIN_ORDINARY);
        let start = tokio::time::Instant::now();
        let (screen, poll, urgent, bulk) = tokio::join!(
            host.admit_authenticated_request(true),
            host.admit_authenticated_request(false),
            host.admit_priority_request(RequestPriority::Urgent, false),
            host.admit_bulk_request(),
        );
        assert_eq!(start.elapsed(), Duration::from_secs(2));
        drop((
            screen.unwrap(),
            poll.unwrap(),
            urgent.unwrap(),
            bulk.unwrap(),
        ));
        crate::transport::observe_status(&host, 429, Some(6_000));
        let paused_at = tokio::time::Instant::now();
        assert!(host.admit_authenticated_request(true).await.is_ok());
        assert_eq!(paused_at.elapsed(), Duration::from_secs(6));
    }

    #[tokio::test(start_paused = true)]
    async fn a_foreground_reader_promotes_a_shared_poll_already_in_queue() {
        let _owner = OWNER.lock().await;
        let host = Scheduler::default();
        let kept_poll = host.admit_authenticated_request(false).await.unwrap();
        let class = RequestClass::shared_read(RequestPriority::Background);
        let mut shared = Box::pin(host.admit_class(class.clone(), true));
        assert!(matches!(futures_util::poll!(&mut shared), Poll::Pending));
        class.promote();
        let foreground = shared.await.unwrap();
        assert_eq!(foreground.priority, RequestPriority::Foreground);
        drop(kept_poll);
    }

    #[tokio::test(start_paused = true)]
    async fn screen_fifo_overtakes_polls_and_gives_them_a_turn() {
        let _owner = OWNER.lock().await;
        let host = Scheduler::default();
        let mut held = Vec::new();
        for _ in 0..INITIAL_ORDINARY {
            held.push(host.admit_authenticated_request(true).await.unwrap());
        }

        async fn queue(
            future: impl Future<Output = Result<Admission>>,
        ) -> impl Future<Output = Result<Admission>> {
            let mut future = Box::pin(future);
            assert!(matches!(futures_util::poll!(&mut future), Poll::Pending));
            future
        }

        let mut poll = queue(host.admit_authenticated_request(false)).await;
        let cancelled = queue(host.admit_authenticated_request(true)).await;
        let first = queue(host.admit_authenticated_request(true)).await;
        let second = queue(host.admit_authenticated_request(true)).await;
        let third = queue(host.admit_authenticated_request(true)).await;
        let mut fourth = queue(host.admit_authenticated_request(true)).await;
        assert_eq!(host.host.lock().unwrap().waiters.len(), 6);
        drop(cancelled);
        assert_eq!(host.host.lock().unwrap().waiters.len(), 5);
        drop(held.pop());
        assert!(matches!(futures_util::poll!(&mut fourth), Poll::Pending));
        assert!(matches!(futures_util::poll!(&mut poll), Poll::Pending));
        drop(first.await.unwrap());
        drop(second.await.unwrap());
        drop(third.await.unwrap());
        assert!(matches!(futures_util::poll!(&mut fourth), Poll::Pending));
        drop(poll.await.unwrap());
        drop(fourth.await.unwrap());
    }
}
