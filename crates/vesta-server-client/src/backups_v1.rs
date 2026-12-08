//! `server-backups-v1` and `server-worlds-v1`: the native backup and world
//! routes under `/v1/servers/{id}`. Older Hosts keep the `manage/*` flows;
//! the calls that only exist natively answer `Unsupported` there.
use crate::{
    files::{json_body, request},
    management::BackupJob,
    model::{Error, ErrorCode, Result},
    Client,
};
use reqwest::{header::HeaderValue, Method};
use serde_json::{json, Value};

pub(crate) const BACKUPS: &str = "server-backups-v1";
pub(crate) const WORLDS: &str = "server-worlds-v1";
/// Native replies here are small JSON documents.
const REPLY_BYTES: usize = 256 * 1024;
/// Backup jobs carry this prefix in the operations collection.
const OPERATION_PREFIX: &str = "backup-";

fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
/// A backup point id: 32 lowercase hex characters.
fn backup_id(id: &str) -> Result<&str> {
    (id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .then_some(id)
        .ok_or_else(invalid)
}
/// A world revision: 64 hex characters.
fn revision(value: &str) -> Result<&str> {
    (value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .then_some(value)
        .ok_or_else(invalid)
}
/// A datapack id (`file/extra.zip`, `vanilla`) as one percent-encoded path
/// segment: everything but unreserved characters is escaped, `/` included.
fn datapack_segment(id: &str) -> Result<String> {
    if id.is_empty() || id.len() > 256 || id.chars().any(char::is_control) {
        return Err(invalid());
    }
    let mut out = String::with_capacity(id.len() * 3);
    for byte in id.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    Ok(out)
}
/// The backup job id inside an accepted operation (`backup-<jobId>`).
pub(crate) fn job_id(operation: &Value) -> Result<String> {
    operation["operationId"]
        .as_str()
        .and_then(|id| id.strip_prefix(OPERATION_PREFIX))
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
        .map(str::to_owned)
        .ok_or_else(unsupported)
}

impl Client {
    pub(crate) async fn backups_v1(&self) -> bool {
        self.native(BACKUPS).await
    }
    pub(crate) async fn worlds_v1(&self) -> bool {
        self.native(WORLDS).await
    }
    /// One native JSON call. `intent` sends an `Idempotency-Key`; `if_match`
    /// a quoted validator.
    pub(crate) async fn native_json(
        &self,
        method: Method,
        suffix: &str,
        body: Option<Value>,
        intent: Option<&str>,
        if_match: Option<&str>,
    ) -> Result<Option<Value>> {
        let mut input = request(method, self.native_route(suffix), intent, false)?;
        if let Some(body) = body {
            json_body(&mut input, body)?;
        }
        if let Some(tag) = if_match {
            input.headers.insert(
                "if-match",
                HeaderValue::from_str(&format!("\"{tag}\"")).map_err(|_| invalid())?,
            );
        }
        let response = self.file_request(input).await?;
        if response.raw.status() == reqwest::StatusCode::NO_CONTENT {
            return Ok(None);
        }
        response.json(REPLY_BYTES).await.map(Some)
    }
    /// Submit a backup job natively and read it back as the job the UI follows.
    async fn backup_job_from(&self, value: Option<Value>) -> Result<BackupJob> {
        let id = value
            .as_ref()
            .ok_or_else(|| Error::new(ErrorCode::OutcomeUnknown))
            .and_then(job_id)
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))?;
        // Accepted already; a failed detail read must not suggest submitting again.
        self.backup_job(&id)
            .await
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }
    /// `POST backups` (run now) or `POST backups/{id}/restore {mode:"asNew"}`.
    /// `None` when the Host has no native backup routes.
    pub(crate) async fn backup_submit_v1(
        &self,
        action: &str,
        body: &Value,
        intent: &str,
    ) -> Result<Option<BackupJob>> {
        if !self.backups_v1().await {
            return Ok(None);
        }
        let (suffix, native) = match action {
            "run" => ("/backups".to_owned(), json!({"profile": body["profile"]})),
            "restore" => {
                let snapshot = backup_id(body["snapshot"].as_str().unwrap_or_default())?;
                let paths = body.get("paths").cloned().unwrap_or_else(|| json!([]));
                (
                    format!("/backups/{snapshot}/restore"),
                    json!({"mode": "asNew", "paths": paths}),
                )
            }
            // Verify on the old route checks a whole profile; natively it is one point.
            _ => return Ok(None),
        };
        let value = self
            .native_json(Method::POST, &suffix, Some(native), Some(intent), None)
            .await?;
        self.backup_job_from(value).await.map(Some)
    }
    /// Restore a backup over the server's files in one request. The Host takes a
    /// safety snapshot first; the finished job's `result.safetySnapshotId` undoes
    /// it. The game must be stopped. Native Hosts only.
    pub async fn backup_restore_in_place(
        &self,
        snapshot: &str,
        paths: Vec<String>,
        intent: &str,
    ) -> Result<BackupJob> {
        let snapshot = backup_id(snapshot)?;
        if paths.len() > 64 {
            return Err(invalid());
        }
        if !self.backups_v1().await {
            return Err(unsupported());
        }
        let value = self
            .native_json(
                Method::POST,
                &format!("/backups/{snapshot}/restore"),
                Some(json!({"mode": "inPlace", "paths": paths})),
                Some(intent),
                None,
            )
            .await?;
        self.backup_job_from(value).await
    }
    /// Remove a backup point for good. Native Hosts only.
    pub async fn backup_delete(&self, snapshot: &str, intent: &str) -> Result<()> {
        let snapshot = backup_id(snapshot)?;
        if !self.backups_v1().await {
            return Err(unsupported());
        }
        self.native_json(
            Method::DELETE,
            &format!("/backups/{snapshot}"),
            None,
            Some(intent),
            None,
        )
        .await?;
        Ok(())
    }
    /// Accept the current files of an interrupted in-place restore. `false`
    /// when the Host has no native backup routes.
    pub(crate) async fn backup_keep_current_v1(&self, job: &str, intent: &str) -> Result<bool> {
        if !self.backups_v1().await {
            return Ok(false);
        }
        self.native_json(
            Method::POST,
            &format!("/operations/{OPERATION_PREFIX}{job}/resolve"),
            Some(json!({"choice": "keepCurrent"})),
            Some(intent),
            None,
        )
        .await?;
        Ok(true)
    }
    /// `POST worlds`: a fresh world. `None` on Hosts without native world routes.
    pub(crate) async fn new_world_v1(
        &self,
        expected_revision: &str,
        intent: &str,
    ) -> Result<Option<()>> {
        if !self.worlds_v1().await {
            return Ok(None);
        }
        self.native_json(
            Method::POST,
            "/worlds",
            Some(json!({})),
            Some(intent),
            Some(revision(expected_revision)?),
        )
        .await?;
        Ok(Some(()))
    }
    /// `PUT worlds/active`: make a kept world active again (the Undo of a new
    /// world). Native Hosts only.
    pub async fn world_select(
        &self,
        world_id: &str,
        expected_revision: &str,
        intent: &str,
    ) -> Result<()> {
        if world_id.is_empty()
            || world_id.len() > 128
            || world_id.contains(['/', '\\'])
            || world_id.chars().any(char::is_control)
        {
            return Err(invalid());
        }
        if !self.worlds_v1().await {
            return Err(unsupported());
        }
        self.native_json(
            Method::PUT,
            "/worlds/active",
            Some(json!({"worldId": world_id})),
            Some(intent),
            Some(revision(expected_revision)?),
        )
        .await?;
        Ok(())
    }
    /// `PATCH worlds/active/datapacks/{id}` while the game is stopped. `None`
    /// on Hosts without native world routes.
    pub(crate) async fn datapack_offline_v1(
        &self,
        pack_id: &str,
        enabled: bool,
        expected_revision: &str,
        intent: &str,
    ) -> Result<Option<()>> {
        if !self.worlds_v1().await {
            return Ok(None);
        }
        let name = datapack_segment(pack_id)?;
        self.native_json(
            Method::PATCH,
            &format!("/worlds/active/datapacks/{name}"),
            Some(json!({"enabled": enabled})),
            Some(intent),
            Some(revision(expected_revision)?),
        )
        .await?;
        Ok(Some(()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_checked_before_anything_is_sent() {
        assert!(backup_id("0123456789abcdef0123456789abcdef").is_ok());
        for bad in ["", "0123456789ABCDEF0123456789ABCDEF", "../x", "0123"] {
            assert!(backup_id(bad).is_err(), "{bad}");
        }
        assert!(revision(&"a".repeat(64)).is_ok());
        assert!(revision("\"x\"").is_err());
        assert_eq!(
            datapack_segment("file/my pack+1.zip").unwrap(),
            "file%2Fmy%20pack%2B1.zip"
        );
        assert!(datapack_segment("").is_err());
        assert_eq!(
            job_id(&json!({"operationId":"backup-0b7c4c1e-6f0e"})).unwrap(),
            "0b7c4c1e-6f0e"
        );
        for bad in [
            json!({"operationId":"op-1"}),
            json!({"operationId":"backup-a/b"}),
            json!({}),
        ] {
            assert!(job_id(&bad).is_err(), "{bad}");
        }
    }
}
