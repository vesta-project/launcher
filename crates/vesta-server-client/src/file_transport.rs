//! Binary file responses retain their admission through the final body frame.
use crate::{
    scheduler::Admission,
    transport::{
        observe_error, response_overload, retry_after_ms, retry_overload, Transport,
        REQUEST_BUDGET, TRANSFER_BUDGET,
    },
    Client, Error, ErrorCode, Result,
};
use reqwest::{header::HeaderMap, Method};
use serde_json::Value;
use std::sync::Arc;
use tokio::{
    sync::OwnedSemaphorePermit,
    time::{timeout_at, Instant},
};

#[derive(Clone)]
pub(crate) struct Request {
    pub method: Method,
    pub path: String,
    pub body: Vec<u8>,
    pub headers: HeaderMap,
    pub key: Option<String>,
    pub bulk: bool,
}
pub(crate) struct Response {
    pub raw: reqwest::Response,
    /// From a native `/v1/servers/{id}/...` route: bare JSON, no v3 envelope headers.
    pub native: bool,
    transport: Arc<Transport>,
    deadline: Instant,
    _control: Option<Admission>,
    _bulk: Option<(OwnedSemaphorePermit, OwnedSemaphorePermit)>,
}
impl Response {
    pub fn header(&self, name: &str) -> Result<&str> {
        self.raw
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| Error::new(ErrorCode::Unsupported))
    }
    pub async fn chunk(&mut self) -> Result<Option<bytes::Bytes>> {
        self.transport.check_access()?;
        let chunk = timeout_at(self.deadline, self.raw.chunk())
            .await
            .map_err(|_| Error::new(ErrorCode::Timeout))?
            .map_err(|e| {
                let error = self.transport.network_error(e);
                observe_error(&self.transport.scheduler, &error);
                error
            })?;
        self.transport.check_access()?;
        Ok(chunk)
    }
    pub async fn bytes(mut self, limit: usize) -> Result<Vec<u8>> {
        let mut bytes = Vec::new();
        if self.raw.content_length().is_some_and(|n| n > limit as u64) {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        while let Some(chunk) = self.chunk().await? {
            if chunk.len() > limit.saturating_sub(bytes.len()) {
                return Err(Error::new(ErrorCode::Unsupported));
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
    pub async fn json(self, limit: usize) -> Result<Value> {
        let native = self.native;
        let bytes = self.bytes(limit).await?;
        let mut value: Value =
            serde_json::from_slice(&bytes).map_err(|_| Error::new(ErrorCode::Unsupported))?;
        if native {
            return Ok(value);
        }
        if value["api_version"] != "3" || value.get("data").is_none() {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        Ok(value["data"].take())
    }
}
impl Transport {
    pub(crate) async fn file_request(
        self: &Arc<Self>,
        input: &Request,
        token: &str,
        deadline: Instant,
    ) -> Result<Response> {
        let repeatable = input.method == Method::GET
            || input.key.is_some()
            || input.headers.contains_key(reqwest::header::IF_MATCH);
        timeout_at(
            deadline,
            retry_overload(repeatable, || {
                self.file_request_once(input, token, deadline)
            }),
        )
        .await
        .map_err(|_| Error::new(ErrorCode::Timeout))?
    }

    async fn file_request_once(
        self: &Arc<Self>,
        input: &Request,
        token: &str,
        deadline: Instant,
    ) -> Result<Response> {
        self.check_access()?;
        if self.expected.is_none() {
            return Err(Error::new(ErrorCode::TlsFailed));
        }
        let control = if input.bulk {
            None
        } else {
            Some(self.scheduler.admit_authenticated_request(true).await?)
        };
        let bulk = if input.bulk {
            Some(self.scheduler.admit_bulk_request().await?)
        } else {
            None
        };
        self.check_access()?;
        let mut request = self
            .http
            .request(input.method.clone(), self.endpoint.route(&input.path)?)
            .bearer_auth(token)
            .headers(input.headers.clone())
            .body(input.body.clone());
        if let Some(key) = &input.key {
            request = request.header("Idempotency-Key", key);
        }
        let sent_at = tokio::time::Instant::now();
        let raw = self
            .send_fallback(request, &input.path)
            .await
            .map_err(|error| {
                observe_error(&self.scheduler, &error);
                error
            })?;
        self.check_access()?;
        let status = raw.status();
        let retry = retry_after_ms(
            raw.headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok()),
        );
        if status.is_success() && input.method == Method::GET {
            if let Some(admission) = &control {
                admission.read_completed(sent_at.elapsed());
            }
        }
        let response = Response {
            raw,
            native: crate::endpoint::native_path(&input.path),
            transport: self.clone(),
            deadline,
            _control: control,
            _bulk: bulk,
        };
        if !status.is_success() {
            if input.method != Method::GET && matches!(status.as_u16(), 502 | 504) {
                return Err(Error::new(ErrorCode::OutcomeUnknown));
            }
            let bytes = response.bytes(64 * 1024).await.map_err(|error| {
                response_overload(Some(&self.scheduler), status.as_u16(), retry, &Value::Null)
                    .unwrap_or(error)
            })?;
            let value: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            if let Some(error) =
                response_overload(Some(&self.scheduler), status.as_u16(), retry, &value)
            {
                return Err(error);
            }
            let error = Error::from_response(status.as_u16(), &value, retry, &input.path);
            observe_error(&self.scheduler, &error);
            return Err(error);
        }
        Ok(response)
    }
}
impl Client {
    pub(crate) async fn redeem_pack_ticket(
        &self,
        input: &Request,
        ticket: &str,
    ) -> Result<Response> {
        let deadline = Instant::now() + TRANSFER_BUDGET;
        // The first request may have consumed the ticket, even if it returned
        // overload. Any later download must start with a fresh ticket.
        timeout_at(
            deadline,
            self.transport.file_request_once(input, ticket, deadline),
        )
        .await
        .map_err(|_| Error::new(ErrorCode::Timeout))?
    }

    pub(crate) async fn file_request(&self, input: Request) -> Result<Response> {
        let budget = if input.bulk {
            TRANSFER_BUDGET
        } else {
            REQUEST_BUDGET
        };
        let deadline = Instant::now() + budget;
        timeout_at(deadline, self.file_request_with_session(input, deadline))
            .await
            .map_err(|_| Error::new(ErrorCode::Timeout))?
    }

    async fn file_request_with_session(
        &self,
        input: Request,
        deadline: Instant,
    ) -> Result<Response> {
        let mut token = self.token(None).await?;
        let result = self.transport.file_request(&input, &token, deadline).await;
        if result.as_ref().is_err_and(|e| e.session_needs_renewal()) {
            token = self.token(Some(&token)).await?;
            return self.transport.file_request(&input, &token, deadline).await;
        }
        result
    }
}
