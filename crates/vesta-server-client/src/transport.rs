use crate::{
    endpoint::Endpoint,
    scheduler::{Admission, RequestClass, RequestPriority, Scheduler},
    trust, Error, ErrorCode, Result,
};
use futures_util::{
    future::{BoxFuture, Shared, WeakShared},
    FutureExt,
};
use reqwest::{Method, StatusCode};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

// Closed method/path allowlist: the legacy interactive flag cannot promote reads
// or unrelated mutations. Aliases, query strings and future routes stay ordinary.
fn request_priority(method: &Method, path: &str, interactive: bool) -> RequestPriority {
    if *method == Method::POST
        && matches!(
            path,
            "/api/v3/manage/lifecycle/sleep"
                | "/api/v3/manage/lifecycle/stop"
                | "/api/v3/manage/lifecycle/kill"
                | "/api/v3/manage/lifecycle/restart"
                | "/api/v3/auth/session/challenge"
                | "/api/v3/auth/session"
        )
    {
        RequestPriority::Urgent
    } else if *method == Method::POST
        && crate::endpoint::native_path(path)
        && path.ends_with("/power")
    {
        // Every v1 power action shares one route; none waits behind reads.
        RequestPriority::Urgent
    } else if interactive {
        RequestPriority::Foreground
    } else {
        RequestPriority::Background
    }
}

fn read_ttl(path: &str) -> Duration {
    if path.starts_with("/api/v3/manage/automation/")
        || path.ends_with("/policy")
        || path.starts_with("/api/v3/manage/backups/")
        || path == "/api/v3/manage/server"
        || path == "/api/v3/manage/session"
        || [
            "users",
            "roles",
            "devices",
            "invitations",
            "access-sources",
            "players/whitelist",
            "players/ops",
            "players/bans",
        ]
        .iter()
        .any(|route| {
            path.strip_prefix("/api/v3/manage/").is_some_and(|p| {
                p == *route
                    || p.starts_with(&format!("{route}?"))
                    || p.starts_with(&format!("{route}/"))
            })
        })
    {
        Duration::from_secs(10)
    } else {
        Duration::from_millis(250)
    }
}

pub(crate) const REQUEST_BUDGET: Duration = Duration::from_secs(60);
pub(crate) const TRANSFER_BUDGET: Duration = Duration::from_secs(3630);

pub(crate) fn request_budget(path: &str) -> Duration {
    match path {
        "/api/v3/manage/pack/install/plan"
        | "/api/v3/manage/pack/install/apply"
        | "/api/v3/manage/pack/archive/inspect"
        | "/api/v3/manage/pack/draft/uploads/begin"
        | "/api/v3/manage/pack/draft/uploads/chunk"
        | "/api/v3/manage/pack/draft/uploads/finish" => TRANSFER_BUDGET,
        _ => REQUEST_BUDGET,
    }
}

pub(crate) async fn within_budget<T>(
    budget: Duration,
    request: impl std::future::Future<Output = Result<T>>,
) -> Result<T> {
    // Boxed: each wrapper layer otherwise embeds the whole request future, and debug
    // builds copy those on the stack, which overflowed Tokio worker stacks.
    tokio::time::timeout(budget, Box::pin(request))
        .await
        .map_err(|_| Error::new(ErrorCode::Timeout))?
}

pub(crate) fn retry_after_ms(value: Option<&str>) -> Option<u64> {
    let value = value?.trim();
    value
        .parse::<u64>()
        .ok()
        .map(|seconds| seconds.saturating_mul(1000))
        .or_else(|| {
            let date = chrono::DateTime::parse_from_rfc2822(value).ok()?;
            Some((date.timestamp_millis() - chrono::Utc::now().timestamp_millis()).max(0) as u64)
        })
}

pub(crate) fn observe_status(scheduler: &Scheduler, status: u16, retry: Option<u64>) {
    if matches!(status, 429 | 503) {
        scheduler.observe_pressure(retry);
    }
}

pub(crate) fn response_overload(
    scheduler: Option<&Scheduler>,
    status: u16,
    retry: Option<u64>,
    body: &Value,
) -> Option<Error> {
    if !matches!(status, 429 | 503) {
        return None;
    }
    // Some older Hosts use these statuses for typed domain refusals.
    let typed_refusal = [
        Error::response_code(body),
        body.pointer("/error/reason")
            .or_else(|| body.get("reason"))
            .and_then(Value::as_str)
            .unwrap_or(""),
    ]
    .into_iter()
    .any(|reason| {
        matches!(
            reason,
            "worker_unavailable"
                | "management_unavailable"
                | "players_file_malformed"
                | "players_file_too_large"
                | "players_file_unavailable"
                | "minecraft_busy"
                | "minecraft_unavailable"
                | "minecraft_rate_limited"
                | "software_runtime_unavailable"
                | "pack_storage_low"
                | "host_updating"
        )
    });
    if typed_refusal {
        return None;
    }
    if let Some(scheduler) = scheduler {
        observe_status(scheduler, status, retry);
    }
    Some(overload_error(status, retry))
}

fn overload_error(status: u16, retry: Option<u64>) -> Error {
    let mut error = Error::wire(status, "host_overloaded", retry);
    error.overloaded = true;
    error
}

pub(crate) async fn retry_overload<T, F: std::future::Future<Output = Result<T>>>(
    repeatable: bool,
    send: impl FnMut() -> F,
) -> Result<T> {
    retry_request(repeatable, false, send).await
}

async fn retry_request<T, F: std::future::Future<Output = Result<T>>>(
    repeatable: bool,
    upload_receipt: bool,
    mut send: impl FnMut() -> F,
) -> Result<T> {
    for attempt in 0..=4 {
        let result = Box::pin(send()).await;
        let Err(error) = &result else { return result };
        if !repeatable || !error.overloaded {
            if let Some(delay) = upload_receipt
                .then(|| upload_retry_delay(error, attempt))
                .flatten()
            {
                tokio::time::sleep(delay).await;
                continue;
            }
            return result;
        }
        if attempt == 4 {
            let mut timeout = Error::new(ErrorCode::Timeout);
            timeout.retry_after_ms = error.retry_after_ms;
            return Err(timeout);
        }
        let delay = error.retry_after_ms.map_or_else(
            || {
                let jitter = uuid::Uuid::new_v4().as_bytes()[0] as u64;
                Duration::from_millis(250 * (1 << attempt) + jitter)
            },
            Duration::from_millis,
        );
        tokio::time::sleep(delay).await;
    }
    unreachable!("the final attempt returns");
}

pub(crate) fn observe_error(scheduler: &Scheduler, error: &Error) {
    if !error.local_pressure
        && (error.code == ErrorCode::Timeout || error.reason.as_deref() == Some("server_busy"))
    {
        scheduler.observe_pressure(error.retry_after_ms);
    }
}

fn upload_retry_delay(error: &Error, attempt: u32) -> Option<Duration> {
    if attempt >= 3
        || (error.code == ErrorCode::ServerBusy && !error.overloaded)
        || !matches!(
            error.code,
            ErrorCode::RateLimited
                | ErrorCode::ServerBusy
                | ErrorCode::Timeout
                | ErrorCode::Unreachable
                | ErrorCode::OutcomeUnknown
        )
    {
        return None;
    }
    let backoff = Duration::from_millis(250 * (1 << attempt));
    let delay = error
        .retry_after_ms
        .map(Duration::from_millis)
        .unwrap_or(backoff)
        .max(backoff);
    // Do not shorten a server's Retry-After or hold an upload indefinitely.
    (delay <= Duration::from_secs(120)).then_some(delay)
}
use tokio_tungstenite::{
    tungstenite::{client::IntoClientRequest, protocol::WebSocketConfig},
    Connector, MaybeTlsStream, WebSocketStream,
};

pub type Socket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;
type ReadFuture = BoxFuture<'static, Result<Value>>;
type SharedRead = Shared<ReadFuture>;
enum ReadEntry {
    Pending(WeakShared<ReadFuture>, RequestClass),
    Complete(Instant, Result<Value>),
}
#[derive(Clone)]
struct Validator {
    credential: Option<String>,
    tag: String,
    data: Value,
}

pub struct Transport {
    access_guard: Mutex<Option<Arc<dyn Fn() -> bool + Send + Sync>>>,
    pub(crate) host: Option<Arc<crate::host::HostSession>>,
    pub(crate) endpoint: Endpoint,
    pub(crate) http: reqwest::Client,
    read_epoch: std::sync::atomic::AtomicU64,
    tls: Arc<rustls::ClientConfig>,
    pub(crate) expected: Option<String>,
    observed: Arc<Mutex<Option<String>>>,
    pub scheduler: Arc<Scheduler>,
    reads: tokio::sync::Mutex<HashMap<String, ReadEntry>>,
    validators: tokio::sync::Mutex<HashMap<String, Validator>>,
}
impl Transport {
    pub fn new(endpoint: Endpoint, expected: Option<String>) -> Result<Arc<Self>> {
        let scheduler = Scheduler::for_origin(endpoint.url().as_str())?;
        Self::with_scheduler(endpoint, expected, scheduler)
    }
    fn with_scheduler(
        endpoint: Endpoint,
        expected: Option<String>,
        scheduler: Arc<Scheduler>,
    ) -> Result<Arc<Self>> {
        let expected = expected
            .map(|v| crate::endpoint::fingerprint(&v))
            .transpose()?;
        let observed = Arc::new(Mutex::new(None));
        let tls = trust::config(expected.clone(), observed.clone());
        let http = reqwest::Client::builder()
            .use_preconfigured_tls(tls.clone())
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .connect_timeout(Duration::from_secs(5))
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(30))
            .tcp_keepalive(Duration::from_secs(30))
            .build()
            .map_err(|_| Error::new(ErrorCode::Internal))?;
        Ok(Arc::new(Self {
            access_guard: Default::default(),
            host: None,
            read_epoch: Default::default(),
            endpoint,
            http,
            tls: Arc::new(tls),
            expected,
            observed,
            scheduler,
            reads: Default::default(),
            validators: Default::default(),
        }))
    }
    /// Called for every request, including retries and retained background clients.
    pub fn set_access_guard(&self, guard: Arc<dyn Fn() -> bool + Send + Sync>) -> Result<()> {
        *self
            .access_guard
            .lock()
            .map_err(|_| Error::new(ErrorCode::Internal))? = Some(guard);
        Ok(())
    }
    pub(crate) fn check_access(&self) -> Result<()> {
        let guard = self
            .access_guard
            .lock()
            .map_err(|_| Error::new(ErrorCode::Internal))?;
        if guard.as_ref().is_some_and(|allowed| !allowed()) {
            return Err(Error::new(ErrorCode::CredentialsRejected));
        }
        Ok(())
    }
    pub fn for_host(endpoint: Endpoint, host: Arc<crate::host::HostSession>) -> Result<Arc<Self>> {
        let mut transport = Self::with_scheduler(
            endpoint,
            Some(host.host.fingerprint.clone()),
            host.scheduler()?,
        )?;
        Arc::get_mut(&mut transport).expect("new transport").host = Some(host);
        Ok(transport)
    }
    pub(crate) fn routes(&self, path: &str) -> Result<Vec<url::Url>> {
        if let Some(host) = &self.host {
            host.endpoints()
                .iter()
                .map(|address| {
                    crate::endpoint::Endpoint::host(address)?
                        .for_server(
                            self.endpoint
                                .server_id()
                                .ok_or_else(|| Error::new(ErrorCode::Internal))?,
                        )?
                        .route(path)
                })
                .collect()
        } else {
            Ok(vec![self.endpoint.route(path)?])
        }
    }
    pub(crate) async fn send_fallback(
        &self,
        request: reqwest::RequestBuilder,
        path: &str,
    ) -> Result<reqwest::Response> {
        let mut last = Error::new(ErrorCode::Unreachable);
        for url in self.routes(path)? {
            let mut candidate = request
                .try_clone()
                .ok_or_else(|| Error::new(ErrorCode::Internal))?
                .build()
                .map_err(|e| self.network_error(e))?;
            *candidate.url_mut() = url;
            match self.http.execute(candidate).await {
                Ok(response) => return Ok(response),
                Err(e) => {
                    let retry = e.is_connect();
                    last = self.network_error(e);
                    if !retry {
                        return Err(last);
                    }
                }
            }
        }
        Err(last)
    }
    pub fn observed(&self) -> Option<String> {
        self.observed.lock().ok().and_then(|v| v.clone())
    }
    pub(crate) fn network_error(&self, error: reqwest::Error) -> Error {
        if self
            .expected
            .as_ref()
            .zip(self.observed())
            .is_some_and(|(a, b)| a != &b)
        {
            return Error::new(ErrorCode::FingerprintMismatch);
        }
        if error.is_timeout() {
            return Error::new(ErrorCode::Timeout);
        }
        // TLS record EOF during an established response is a truncated body,
        // not a trust failure. Downloads may resume only with a strong validator.
        if error.is_body() || error.is_decode() {
            return Error::new(ErrorCode::OutcomeUnknown);
        }
        // Error strings are classified here only; never logged (may contain URLs).
        let message = format!("{error:?}").to_ascii_lowercase();
        Error::new(
            if message.contains("certificate") || message.contains("tls") {
                ErrorCode::TlsFailed
            } else if error.is_connect() {
                ErrorCode::Unreachable
            } else {
                ErrorCode::OutcomeUnknown
            },
        )
    }
    /// Retire cached projections after asynchronous work changes server state.
    pub fn invalidate_reads(&self) {
        self.read_epoch
            .fetch_add(1, std::sync::atomic::Ordering::AcqRel);
    }

    pub async fn request(
        self: &Arc<Self>,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
        key: Option<&str>,
        interactive: bool,
    ) -> Result<Value> {
        self.check_access()?;
        let priority = request_priority(&method, path, interactive);
        if method != Method::GET {
            return self
                .execute(method, path, token, body, key, None, &priority.into())
                .await;
        }
        // Include credential identity without keeping a plaintext token in cache keys.
        let credential = token
            .map(|v| trust::leaf_fingerprint(v.as_bytes()))
            .unwrap_or_default();
        let epoch = self.read_epoch.load(std::sync::atomic::Ordering::Acquire);
        let cache_key = format!("{epoch}:{credential}:{path}");
        let future = {
            let mut reads = self.reads.lock().await;
            reads.retain(|_, entry| match entry {
                ReadEntry::Pending(weak, _) => weak.upgrade().is_some(),
                ReadEntry::Complete(at, _) => at.elapsed() < Duration::from_secs(10),
            });
            if let Some(entry) = reads.get(&cache_key) {
                match entry {
                    ReadEntry::Pending(weak, class) => {
                        if let Some(future) = weak.upgrade() {
                            if interactive {
                                class.promote();
                            }
                            drop(reads);
                            let result = future.await;
                            self.check_access()?;
                            return result;
                        }
                    }
                    ReadEntry::Complete(at, result) => {
                        let ttl = if result.is_ok() {
                            read_ttl(path)
                        } else {
                            Duration::from_millis(250)
                        };
                        if at.elapsed() < ttl {
                            self.check_access()?;
                            return result.clone();
                        }
                    }
                }
                reads.remove(&cache_key);
            }
            if reads.len() >= 128 {
                // A full deduplication cache does not reject independent reads.
                drop(reads);
                return self
                    .execute(method, path, token, body, key, None, &priority.into())
                    .await;
            }
            let owner = self.clone();
            let path = path.to_owned();
            let token = token.map(|v| zeroize::Zeroizing::new(v.to_owned()));
            let task_key = cache_key.clone();
            let class = RequestClass::shared_read(priority);
            let active_class = class.clone();
            let future: SharedRead = async move {
                let result = owner
                    .execute(
                        Method::GET,
                        &path,
                        token.as_ref().map(|v| v.as_str()),
                        None,
                        None,
                        None,
                        &active_class,
                    )
                    .await;
                owner.reads.lock().await.insert(
                    task_key,
                    ReadEntry::Complete(Instant::now(), result.clone()),
                );
                result
            }
            .boxed()
            .shared();
            // If the last caller leaves, the pending read drops its queue entry or permit.
            reads.insert(
                cache_key,
                ReadEntry::Pending(future.downgrade().unwrap(), class),
            );
            future
        };
        let result = future.await;
        self.check_access()?;
        result
    }
    /// A conditional mutation: `If-Match` carries the validator it was built from.
    pub async fn request_if_match(
        self: &Arc<Self>,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
        if_match: &str,
    ) -> Result<Value> {
        self.check_access()?;
        if method == Method::GET {
            return Err(Error::new(ErrorCode::InvalidInput));
        }
        let priority = request_priority(&method, path, true);
        self.execute(
            method,
            path,
            token,
            body,
            None,
            Some(if_match),
            &priority.into(),
        )
        .await
    }
    // One request: method, route, credential, body, idempotency key and `If-Match`.
    #[allow(clippy::too_many_arguments)]
    async fn execute(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
        key: Option<&str>,
        if_match: Option<&str>,
        class: &RequestClass,
    ) -> Result<Value> {
        let send = || {
            self.execute_once(
                method.clone(),
                path,
                token,
                body.clone(),
                key,
                if_match,
                class,
            )
        };
        // Pack upload receipts are durable and cover lost replies as well as overload.
        let upload_receipt = method == Method::POST
            && key.is_some()
            && matches!(
                path,
                "/api/v3/manage/pack/draft/uploads/begin"
                    | "/api/v3/manage/pack/draft/uploads/chunk"
                    | "/api/v3/manage/pack/draft/uploads/finish"
            );
        within_budget(
            request_budget(path),
            retry_request(method == Method::GET || key.is_some(), upload_receipt, send),
        )
        .await
    }

    // One request: method, route, credential, body, idempotency key and `If-Match`.
    #[allow(clippy::too_many_arguments)]
    async fn execute_once(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
        key: Option<&str>,
        if_match: Option<&str>,
        class: &RequestClass,
    ) -> Result<Value> {
        let permit = self
            .scheduler
            .admit_class(class.clone(), token.is_some())
            .await?;
        let result = self
            .execute_admitted(method, path, token, body, key, if_match, &permit)
            .await;
        if let Err(error) = &result {
            if error.code == ErrorCode::Timeout {
                observe_error(&self.scheduler, error);
            }
        }
        result
    }

    // One request: method, route, credential, body, idempotency key and `If-Match`.
    #[allow(clippy::too_many_arguments)]
    async fn execute_admitted(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
        key: Option<&str>,
        if_match: Option<&str>,
        permit: &Admission,
    ) -> Result<Value> {
        if self.expected.is_none()
            && (method != Method::GET
                || !matches!(path, "/api/v3/status" | "/api/v3/setup")
                || token.is_some())
        {
            return Err(Error::new(ErrorCode::TlsFailed));
        }
        let mutation = method != Method::GET;
        let conditional = method == Method::GET
            && (crate::endpoint::workspace_path(path)
                || matches!(
                    path,
                    "/api/v3/manage/server/status"
                        | "/api/v3/manage/metrics/current"
                        | "/api/v3/manage/roles"
                        | "/api/v3/manage/roles/capabilities"
                ));
        let credential = if conditional {
            token.map(|value| trust::leaf_fingerprint(value.as_bytes()))
        } else {
            None
        };
        let validator = if conditional {
            self.validators
                .lock()
                .await
                .get(path)
                .filter(|validator| validator.credential == credential)
                .cloned()
        } else {
            None
        };
        self.check_access()?;
        let mut request = self.http.request(method, self.endpoint.route(path)?);
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        if let Some(body) = body {
            request = request.json(&body);
        }
        if let Some(key) = key {
            request = request.header("Idempotency-Key", key);
        }
        if let Some(validator) = &validator {
            request = request.header("If-None-Match", &validator.tag);
        }
        if let Some(tag) = if_match {
            request = request.header("If-Match", tag);
        }
        let sent_at = tokio::time::Instant::now();
        let mut response = self.send_fallback(request, path).await?;
        self.check_access()?;
        let status = response.status();
        // A rejected revision means the cached observation used to construct the
        // mutation may already be stale. Retire before returning the error, even
        // if its body is truncated. Conservatively include generic 409 conflicts:
        // routes use several version-conflict wire codes, not just HTTP 412.
        let conflict = mutation && matches!(status.as_u16(), 409 | 412);
        if conflict {
            self.invalidate_reads();
        }
        let uncertain_gateway = mutation && matches!(status.as_u16(), 502 | 504);
        let retry = retry_after_ms(
            response
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok()),
        );
        let overload =
            |body: &Value| response_overload(Some(&self.scheduler), status.as_u16(), retry, body);

        if !mutation && (status.is_success() || status == StatusCode::NOT_MODIFIED) {
            permit.read_completed(sent_at.elapsed());
        }
        if status == StatusCode::NOT_MODIFIED {
            return validator
                .map(|validator| validator.data)
                .ok_or_else(|| Error::new(ErrorCode::Unsupported));
        }
        let tag = response
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .filter(|v| v.len() <= 128)
            .map(str::to_owned);
        let body_limit = if matches!(status.as_u16(), 429 | 503) {
            64 * 1024
        } else if path.starts_with("/api/v3/manage/pack/")
            || path.split('?').next() == Some("/api/v3/manage/content")
        {
            32 * 1024 * 1024
        } else if path == "/api/v3/manage/backups/history" {
            // Complete graph, bounded by the repository's 10,000 restore points.
            8 * 1024 * 1024
        } else {
            1024 * 1024
        };
        if response
            .content_length()
            .is_some_and(|n| n > body_limit as u64)
        {
            if let Some(error) = overload(&Value::Null) {
                return Err(error);
            }
            return Err(Error::new(if uncertain_gateway {
                ErrorCode::OutcomeUnknown
            } else {
                ErrorCode::Unsupported
            }));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| {
            if let Some(error) = overload(&Value::Null) {
                error
            } else if uncertain_gateway {
                Error::new(ErrorCode::OutcomeUnknown)
            } else {
                self.network_error(e)
            }
        })? {
            if bytes.len() + chunk.len() > body_limit {
                if let Some(error) = overload(&Value::Null) {
                    return Err(error);
                }
                return Err(Error::new(if uncertain_gateway {
                    ErrorCode::OutcomeUnknown
                } else {
                    ErrorCode::Unsupported
                }));
            }
            bytes.extend_from_slice(&chunk);
        }
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| {
            if let Some(error) = overload(&Value::Null) {
                error
            } else if uncertain_gateway {
                Error::new(ErrorCode::OutcomeUnknown)
            } else if status.is_success() {
                Error::new(ErrorCode::Unsupported)
            } else {
                Error::wire(status.as_u16(), "", retry)
            }
        })?;
        // A typed agent refusal proves this provider step failed before applying
        // anything. A proxy/gateway failure still has an uncertain outcome.
        if uncertain_gateway
            && !(value["api_version"] == "3"
                && matches!(
                    Error::response_code(&value),
                    "content_pack_metadata_invalid"
                        | "content_pack_download_failed"
                        | "content_pack_hash_mismatch"
                        | "content_pack_source_unsafe"
                ))
        {
            return Err(Error::new(ErrorCode::OutcomeUnknown));
        }
        if !status.is_success() {
            if let Some(error) = overload(&value) {
                return Err(error);
            }
            let error = Error::from_response(status.as_u16(), &value, retry, path);
            // Some policy adapters signal revision conflicts by wire code with
            // another status. Apply the same rule after closed-code decoding.
            if mutation
                && !conflict
                && matches!(error.code, ErrorCode::StaleTarget | ErrorCode::Conflict)
            {
                self.invalidate_reads();
            }
            observe_error(&self.scheduler, &error);
            return Err(error);
        }
        // Auth and pending setup use plain DTOs. Setup decoding is strict and
        // authenticated setup requests still require the enrolled TLS pin.
        let auth = path.starts_with("/api/v3/auth/") || path == "/api/v3/manage/pair";
        let setup = matches!(
            path,
            "/api/v3/setup/claim"
                | "/api/v3/setup/status"
                | "/api/v3/setup/plan"
                | "/api/v3/setup/apply"
        ) || path
            .strip_prefix("/api/v3/setup/jobs/")
            .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok());
        if !auth
            && !setup
            && !crate::endpoint::native_path(path)
            && value.get("api_version").and_then(Value::as_str) != Some("3")
        {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        let data = value.get("data").cloned().unwrap_or(value);
        if mutation
            && (path.starts_with("/api/v3/manage/") || setup || crate::endpoint::native_path(path))
        {
            // New reads must not reuse a pre-mutation projection. In-flight old
            // readers may complete, but their epoch cannot repopulate the new cache.
            self.read_epoch
                .fetch_add(1, std::sync::atomic::Ordering::AcqRel);
        }
        if conditional {
            if let Some(tag) = tag {
                self.validators.lock().await.insert(
                    path.to_owned(),
                    Validator {
                        credential,
                        tag,
                        data: data.clone(),
                    },
                );
            }
        }
        self.check_access()?;
        Ok(data)
    }
    pub async fn socket(&self, path: &str, token: &str) -> Result<Socket> {
        within_budget(REQUEST_BUDGET, self.connect_socket(path, token)).await
    }

    async fn connect_socket(&self, path: &str, token: &str) -> Result<Socket> {
        self.check_access()?;
        let mut last = Error::new(ErrorCode::Unreachable);
        for url in self.routes(path)? {
            match self.socket_at(url, token).await {
                Ok(s) => return Ok(s),
                Err(e) => {
                    if !matches!(
                        e.code,
                        ErrorCode::Unreachable
                            | ErrorCode::TlsFailed
                            | ErrorCode::FingerprintMismatch
                    ) {
                        return Err(e);
                    }
                    last = e;
                }
            }
        }
        Err(last)
    }
    async fn socket_at(&self, mut url: url::Url, token: &str) -> Result<Socket> {
        if self.expected.is_none() {
            return Err(Error::new(ErrorCode::TlsFailed));
        }
        let _admission = self.scheduler.admit_authenticated_request(false).await?;
        self.check_access()?;

        url.set_scheme("wss")
            .map_err(|_| Error::new(ErrorCode::Internal))?;
        let mut request = url
            .as_str()
            .into_client_request()
            .map_err(|_| Error::new(ErrorCode::InvalidInput))?;
        request.headers_mut().insert(
            "Authorization",
            format!("Bearer {token}")
                .parse()
                .map_err(|_| Error::new(ErrorCode::Internal))?,
        );
        let config = WebSocketConfig {
            max_message_size: Some(64 * 1024),
            max_frame_size: Some(64 * 1024),
            ..Default::default()
        };
        let result = tokio::time::timeout(
            Duration::from_secs(15),
            tokio_tungstenite::connect_async_tls_with_config(
                request,
                Some(config),
                false,
                Some(Connector::Rustls(self.tls.clone())),
            ),
        )
        .await;
        self.check_access()?;
        match result {
            Ok(Ok((socket, _))) => Ok(socket),
            Err(_) => {
                self.scheduler.observe_pressure(None);
                Err(Error::new(ErrorCode::Timeout))
            }
            Ok(Err(tokio_tungstenite::tungstenite::Error::Http(response))) => {
                let retry = retry_after_ms(
                    response
                        .headers()
                        .get("retry-after")
                        .and_then(|v| v.to_str().ok()),
                );
                observe_status(&self.scheduler, response.status().as_u16(), retry);
                Err(Error::wire(response.status().as_u16(), "", retry))
            }
            Ok(Err(_)) => Err(Error::new(
                if self
                    .expected
                    .as_ref()
                    .zip(self.observed())
                    .is_some_and(|(a, b)| a != &b)
                {
                    ErrorCode::FingerprintMismatch
                } else {
                    ErrorCode::Unreachable
                },
            )),
        }
    }
}

#[cfg(test)]
mod priority_tests {
    use super::*;

    #[tokio::test]
    async fn retired_account_clients_refuse_reads_mutations_files_and_sockets_before_network() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let transport = Transport::new(
            Endpoint::parse("localhost:1").unwrap(),
            Some("ab".repeat(32)),
        )
        .unwrap();
        let current = Arc::new(AtomicBool::new(true));
        let selected = current.clone();
        transport
            .set_access_guard(Arc::new(move || selected.load(Ordering::Acquire)))
            .unwrap();
        assert!(transport.check_access().is_ok());
        current.store(false, Ordering::Release);
        for method in [Method::GET, Method::POST] {
            assert_eq!(
                transport
                    .request(
                        method,
                        "/api/v3/manage/server/status",
                        Some("old-session"),
                        None,
                        None,
                        true
                    )
                    .await
                    .unwrap_err()
                    .code,
                ErrorCode::CredentialsRejected
            );
        }
        assert_eq!(
            transport
                .socket("/api/v3/manage/stream", "old-session")
                .await
                .unwrap_err()
                .code,
            ErrorCode::CredentialsRejected
        );
        let input = crate::file_transport::Request {
            method: Method::GET,
            path: "/api/v3/manage/files".into(),
            body: vec![],
            headers: Default::default(),
            key: None,
            bulk: false,
        };
        // File requests reach the same guard before constructing a credentialed request.
        assert_eq!(
            transport
                .file_request(
                    &input,
                    "old-session",
                    tokio::time::Instant::now() + REQUEST_BUDGET
                )
                .await
                .err()
                .unwrap()
                .code,
            ErrorCode::CredentialsRejected
        );
    }
    #[tokio::test(start_paused = true)]
    async fn retries_follow_guidance_inside_the_request_budget() {
        let start = tokio::time::Instant::now();
        let mut attempts = 0;
        let result = within_budget(
            REQUEST_BUDGET,
            retry_overload(true, || {
                attempts += 1;
                std::future::ready(if attempts <= 3 {
                    Err(overload_error(503, Some(2_000)))
                } else {
                    Ok("recovered")
                })
            }),
        )
        .await;
        assert_eq!(result.unwrap(), "recovered");
        assert_eq!(start.elapsed(), Duration::from_secs(6));

        let start = tokio::time::Instant::now();
        attempts = 0;
        let result = within_budget(
            REQUEST_BUDGET,
            retry_overload(true, || {
                attempts += 1;
                std::future::ready(Err::<(), _>(overload_error(429, Some(600_000))))
            }),
        )
        .await;
        assert_eq!(result.unwrap_err().code, ErrorCode::Timeout);
        assert_eq!(attempts, 1);
        assert_eq!(start.elapsed(), REQUEST_BUDGET);
    }

    #[test]
    fn retry_after_accepts_seconds_and_http_date() {
        assert_eq!(retry_after_ms(Some(" 2 ")), Some(2000));
        let date = (chrono::Utc::now() + chrono::TimeDelta::seconds(10))
            .format("%a, %d %b %Y %H:%M:%S GMT")
            .to_string();
        assert!(matches!(retry_after_ms(Some(&date)), Some(8_000..=10_000)));
        assert_eq!(
            retry_after_ms(Some("Sat, 01 Jan 2000 00:00:00 GMT")),
            Some(0)
        );
        assert_eq!(retry_after_ms(Some("no guidance")), None);
    }

    #[test]
    fn archive_upload_can_wait_out_a_session_rate_window() {
        let mut error = Error::wire(429, "rate_limited", Some(60_000));
        error.retry_after_ms = Some(60_000);
        assert_eq!(upload_retry_delay(&error, 0), Some(Duration::from_secs(60)));
        assert_eq!(upload_retry_delay(&error, 3), None);
    }
    #[test]
    fn upload_retry_honors_pacing_and_never_retries_refusals() {
        let mut error = Error::new(ErrorCode::RateLimited).local_pressure();
        error.retry_after_ms = Some(1500);
        assert_eq!(
            upload_retry_delay(&error, 0),
            Some(Duration::from_millis(1500))
        );
        assert_eq!(upload_retry_delay(&error, 3), None);
        error.retry_after_ms = Some(120_001);
        assert_eq!(upload_retry_delay(&error, 0), None);
        for code in [
            ErrorCode::Timeout,
            ErrorCode::Unreachable,
            ErrorCode::OutcomeUnknown,
        ] {
            assert!(upload_retry_delay(&Error::new(code), 0).is_some());
        }
        for code in [
            ErrorCode::InvalidInput,
            ErrorCode::Forbidden,
            ErrorCode::Conflict,
            ErrorCode::TlsFailed,
            ErrorCode::FingerprintMismatch,
            ErrorCode::Unsupported,
        ] {
            assert_eq!(upload_retry_delay(&Error::new(code), 0), None);
        }
    }

    #[test]
    fn only_closed_control_and_session_routes_are_urgent() {
        for path in [
            "/api/v3/manage/lifecycle/sleep",
            "/api/v3/manage/lifecycle/stop",
            "/api/v3/manage/lifecycle/restart",
            "/api/v3/manage/lifecycle/kill",
            "/api/v3/auth/session/challenge",
            "/api/v3/auth/session",
        ] {
            assert_eq!(
                request_priority(&Method::POST, path, false),
                RequestPriority::Urgent
            );
            assert_eq!(
                request_priority(&Method::GET, path, true),
                RequestPriority::Foreground
            );
            assert_eq!(
                request_priority(&Method::POST, &format!("{path}?urgent=1"), true),
                RequestPriority::Foreground
            );
        }
        for path in [
            "/api/v3/manage/lifecycle/start",
            "/api/v3/manage/server/status",
            "/api/v3/manage/pair",
            "/api/v3/auth/session/other",
        ] {
            assert_eq!(
                request_priority(&Method::POST, path, true),
                RequestPriority::Foreground
            );
            assert_eq!(
                request_priority(&Method::GET, path, false),
                RequestPriority::Background
            );
        }
    }
}
