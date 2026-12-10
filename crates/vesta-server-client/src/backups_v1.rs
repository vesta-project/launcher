//! `server-backups-v1` and `server-worlds-v1`: the native backup and world
//! routes under `/v1/servers/{id}`. Older Hosts keep the `manage/*` flows;
//! the calls that only exist natively answer `Unsupported` there.
use crate::{
    files::{json_body, request},
    hosting::ServerWorld,
    management::{
        BackupHistory, BackupJob, BackupOverview, BackupPoint, BackupPointMetadata,
        BackupPointUpdate, BackupSnapshot, BackupSnapshotDetail, BackupStorage,
    },
    model::{Error, ErrorCode, Result},
    Client,
};
use reqwest::{header::HeaderValue, Method};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::collections::HashSet;

#[allow(dead_code)] // Host capability names kept for the protocol docs.
pub(crate) const BACKUPS: &str = "server-backups-v1";
#[allow(dead_code)]
pub(crate) const WORLDS: &str = "server-worlds-v1";
/// Native replies here are small JSON documents.
const REPLY_BYTES: usize = 256 * 1024;
/// Backup jobs carry this prefix in the operations collection.
const OPERATION_PREFIX: &str = "backup-";

#[derive(Deserialize)]
pub(crate) struct NativePage<T> {
    pub items: Vec<T>,
    pub next: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Point {
    #[serde(rename = "backupId")]
    id: String,
    time: String,
    profile: Option<String>,
    kind: String,
    parent_id: Option<String>,
    label: Option<String>,
    kept: bool,
    head: bool,
}

impl Point {
    fn into_point(self) -> BackupPoint {
        BackupPoint {
            id: self.id,
            time: self.time,
            profile: self.profile,
            safety: self.kind == "safety",
            parent_id: self.parent_id,
            label: self.label,
            kept: self.kept,
        }
    }
}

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

fn backup_job(operation: &Value) -> Result<BackupJob> {
    let kind = match operation["kind"].as_str() {
        Some("backup.create") => "backup",
        Some("backup.verify") => "verify",
        Some("backup.restoreAsNew") => "restore",
        Some("backup.restoreInPlace") => "restore_in_place",
        _ => return Err(unsupported()),
    };
    let text = |value: &Value| value.as_str().map(str::to_owned);
    let result = match &operation["result"] {
        Value::Null => None,
        value => Some(serde_json::from_value(value.clone()).map_err(|_| unsupported())?),
    };
    Ok(BackupJob {
        id: job_id(operation)?,
        profile: text(&operation["summary"]["profile"]).ok_or_else(unsupported)?,
        kind: kind.into(),
        state: text(&operation["state"]).ok_or_else(unsupported)?,
        requested_by: text(&operation["actor"]["principalId"]),
        snapshot_id: text(&operation["result"]["backupId"])
            .or_else(|| text(&operation["summary"]["backupId"])),
        error_code: text(&operation["outcome"]["code"]),
        created_at_ms: operation["createdAtMs"].as_i64().ok_or_else(unsupported)?,
        started_at_ms: operation["startedAtMs"].as_i64(),
        finished_at_ms: operation["finishedAtMs"].as_i64(),
        result,
    })
}

impl Client {
    pub(crate) fn backups_v1(&self) -> bool {
        self.transport.endpoint.is_host_server()
    }
    pub(crate) fn worlds_v1(&self) -> bool {
        self.transport.endpoint.is_host_server()
    }

    pub(crate) async fn native_get(
        &self,
        path: &str,
        interactive: bool,
        capability: &str,
    ) -> Result<Value> {
        self.request(
            Method::GET,
            &self.native_route(path),
            None,
            None,
            interactive,
            capability,
        )
        .await
    }

    /// All bounded pages of one collection, preserving the caller's query.
    pub(crate) async fn native_items<T: DeserializeOwned>(
        &self,
        base: &str,
        interactive: bool,
        capability: &str,
    ) -> Result<Vec<T>> {
        let mut path = base.to_owned();
        let mut cursors = HashSet::new();
        let mut items = Vec::new();
        let sep = if base.contains('?') { '&' } else { '?' };
        for _ in 0..64 {
            let page: NativePage<T> =
                serde_json::from_value(self.native_get(&path, interactive, capability).await?)
                    .map_err(|_| unsupported())?;
            items.extend(page.items);
            match page.next {
                None => return Ok(items),
                Some(cursor) if valid_cursor(&cursor) && cursors.insert(cursor.clone()) => {
                    path = format!("{base}{sep}cursor={cursor}");
                }
                _ => break,
            }
        }
        Err(Error::new(ErrorCode::ServerBusy))
    }

    async fn name_backup_jobs(&self, jobs: &mut [BackupJob]) {
        let names = self.names().await;
        for job in jobs {
            job.requested_by = job
                .requested_by
                .as_ref()
                .and_then(|id| names.get(id).cloned());
        }
    }

    pub(crate) async fn backups_overview_v1(&self, before: Option<&str>) -> Result<BackupOverview> {
        let mut path = "/operations?kind=backup&order=newest".to_owned();
        if let Some(before) = before {
            if !valid_cursor(before) {
                return Err(invalid());
            }
            path.push_str("&cursor=");
            path.push_str(before);
        }
        let settings = self
            .native_get("/backups/settings", true, "backups.view")
            .await?;
        let page: NativePage<Value> =
            serde_json::from_value(self.native_get(&path, true, "backups.view").await?)
                .map_err(|_| unsupported())?;
        let mut jobs = page
            .items
            .iter()
            .map(backup_job)
            .collect::<Result<Vec<_>>>()?;
        self.name_backup_jobs(&mut jobs).await;
        Ok(BackupOverview {
            profiles: serde_json::from_value(settings["profiles"].clone())
                .map_err(|_| unsupported())?,
            jobs,
            next_before: page.next,
            recovery_required: settings["recoveryRequired"]
                .as_bool()
                .ok_or_else(unsupported)?,
        })
    }

    pub(crate) async fn backup_detail_v1(&self, id: &str, interactive: bool) -> Result<BackupJob> {
        let path = format!(
            "/operations/{OPERATION_PREFIX}{}",
            crate::management::segment(id)?
        );
        let mut job = backup_job(&self.native_get(&path, interactive, "backups.view").await?)?;
        self.name_backup_jobs(std::slice::from_mut(&mut job)).await;
        Ok(job)
    }

    pub(crate) async fn backup_history_v1(&self) -> Result<BackupHistory> {
        let points: Vec<Point> = self
            .native_items("/backups?limit=200", true, "backups.view")
            .await?;
        let head = points
            .iter()
            .find(|point| point.head)
            .map(|point| point.id.clone());
        let mut seen = HashSet::new();
        Ok(BackupHistory {
            head,
            points: points
                .into_iter()
                .filter(|point| seen.insert(point.id.clone()))
                .map(Point::into_point)
                .collect(),
        })
    }

    pub(crate) async fn backup_snapshots_v1(&self, profile: &str) -> Result<Vec<BackupSnapshot>> {
        let mut snapshots = self
            .backup_history_v1()
            .await?
            .points
            .into_iter()
            .filter(|point| point.profile.as_deref() == Some(profile))
            .map(|point| BackupSnapshot {
                id: point.id,
                time: point.time,
                safety: point.safety,
            })
            .collect::<Vec<_>>();
        snapshots.sort_by(|a, b| b.time.cmp(&a.time).then_with(|| a.id.cmp(&b.id)));
        Ok(snapshots)
    }

    pub(crate) async fn backup_snapshot_v1(
        &self,
        profile: &str,
        id: &str,
    ) -> Result<BackupSnapshotDetail> {
        let value = self
            .native_get(
                &format!("/backups/{}", backup_id(id)?),
                true,
                "backups.view",
            )
            .await?;
        if value["profile"].as_str() != Some(profile) {
            return Err(Error::new(ErrorCode::NotFound));
        }
        serde_json::from_value(json!({
            "id": value["backupId"],
            "time": value["time"],
            "tags": value.get("tags").cloned().unwrap_or_else(|| json!([])),
            "sizeBytes": value["sizeBytes"],
            "addedBytes": value["addedBytes"],
            "fileCount": value["fileCount"],
        }))
        .map_err(|_| unsupported())
    }

    pub async fn backup_point_metadata(&self, id: &str) -> Result<BackupPointMetadata> {
        if !self.backups_v1() {
            return Err(unsupported());
        }
        let path = format!("/backups/{}/metadata", backup_id(id)?);
        let response = self
            .file_request(request(Method::GET, self.native_route(&path), None, false)?)
            .await?;
        let tag = response
            .header("etag")?
            .strip_prefix('"')
            .and_then(|tag| tag.strip_suffix('"'))
            .filter(|tag| revision(tag).is_ok())
            .ok_or_else(unsupported)?
            .to_owned();
        let mut value = response.json(REPLY_BYTES).await?;
        value
            .as_object_mut()
            .ok_or_else(unsupported)?
            .insert("revision".into(), json!(tag));
        serde_json::from_value(value).map_err(|_| unsupported())
    }

    pub(crate) async fn backup_point_update_v1(
        &self,
        id: &str,
        update: BackupPointUpdate,
        expected_revision: &str,
        intent: &str,
    ) -> Result<BackupPoint> {
        let path = format!("/backups/{}/metadata", backup_id(id)?);
        let value = self
            .native_json(
                Method::PATCH,
                &path,
                Some(serde_json::to_value(update).map_err(|_| invalid())?),
                Some(intent),
                Some(revision(expected_revision)?),
            )
            .await?
            .ok_or_else(unsupported)?;
        serde_json::from_value(value).map_err(|_| unsupported())
    }

    pub(crate) async fn backup_storage_v1(&self) -> Result<BackupStorage> {
        let mut value = self
            .native_get("/backups/storage", true, "backups.view")
            .await?;
        value["stopped"] = value["backupsStopped"].take();
        serde_json::from_value(value).map_err(|_| unsupported())
    }

    /// Verify the newest restore point of a profile on a native Host.
    pub(crate) async fn backup_verify_v1(&self, profile: &str, intent: &str) -> Result<BackupJob> {
        let id = self
            .backup_history_v1()
            .await?
            .points
            .into_iter()
            .find(|point| point.profile.as_deref() == Some(profile) && !point.safety)
            .map(|point| point.id)
            .ok_or_else(|| Error::new(ErrorCode::NotFound))?;
        let value = self
            .native_json(
                Method::POST,
                &format!("/backups/{}/verify", backup_id(&id)?),
                None,
                Some(intent),
                None,
            )
            .await?;
        self.backup_job_from(value).await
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
        if !self.backups_v1() {
            return Ok(None);
        }
        match action {
            "run" => {
                let value = self
                    .native_json(
                        Method::POST,
                        "/backups",
                        Some(json!({"profile": body["profile"]})),
                        Some(intent),
                        None,
                    )
                    .await?;
                self.backup_job_from(value).await.map(Some)
            }
            "verify" => {
                let profile = body["profile"].as_str().ok_or_else(invalid)?;
                self.backup_verify_v1(profile, intent).await.map(Some)
            }
            "restore" => {
                let snapshot = backup_id(body["snapshot"].as_str().unwrap_or_default())?;
                let paths = body.get("paths").cloned().unwrap_or_else(|| json!([]));
                let value = self
                    .native_json(
                        Method::POST,
                        &format!("/backups/{snapshot}/restore"),
                        Some(json!({"mode": "asNew", "paths": paths})),
                        Some(intent),
                        None,
                    )
                    .await?;
                self.backup_job_from(value).await.map(Some)
            }
            _ => Err(invalid()),
        }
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
        if !self.backups_v1() {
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
        if !self.backups_v1() {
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
        if !self.backups_v1() {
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
    /// `GET worlds` + `GET worlds/active/datapacks` as the hosting screen shows one world.
    pub(crate) async fn world_v1(&self) -> Result<ServerWorld> {
        let list = self.native_get("/worlds", true, "config.view").await?;
        let mut active = list.get("active").cloned().ok_or_else(unsupported)?;
        if active.get("name").is_none() {
            active["name"] = active["worldId"].clone();
        }
        let packs = self
            .native_get("/worlds/active/datapacks", true, "config.view")
            .await?;
        active["datapacks"] = packs["items"].clone();
        if active.get("datapackStateSource").is_none() {
            active["datapackStateSource"] = packs["source"].clone();
        }
        serde_json::from_value(active).map_err(|_| unsupported())
    }

    /// `POST worlds`: a fresh world. `None` on Hosts without native world routes.
    pub(crate) async fn new_world_v1(
        &self,
        expected_revision: &str,
        intent: &str,
    ) -> Result<Option<()>> {
        if !self.worlds_v1() {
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
        if !self.worlds_v1() {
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
        if !self.worlds_v1() {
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

pub(crate) fn valid_cursor(cursor: &str) -> bool {
    !cursor.is_empty()
        && cursor.len() <= 650
        && cursor
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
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
