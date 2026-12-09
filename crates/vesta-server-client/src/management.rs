//! Management projections. Only these allowlisted DTOs may cross launcher IPC.
use super::*;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

macro_rules! dto {
    ($name:ident { $($field:ident: $ty:ty),* $(,)? }) => {
        #[derive(Clone, Debug, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $name { $(pub $field: $ty),* }
    };
}
dto!(BackupProfile { name: String, mode: String, keep_total: Option<u64>, keep_hourly: Option<u64>, keep_last: u64, keep_daily: u64,
    keep_weekly: u64, keep_monthly: u64, on_mutation: String, warn_seconds: u64, max_snapshots: Option<u64>,
    max_snapshot_bytes: Option<u64>, max_collection_bytes: Option<u64> });
dto!(BackupJob { id: String, profile: String, kind: String, state: String,
    requested_by: Option<String>, snapshot_id: Option<String>, error_code: Option<String>,
    created_at_ms: i64, started_at_ms: Option<i64>, finished_at_ms: Option<i64>, result: Option<BackupResult> });
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files_new: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files_changed: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files_unmodified: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_added: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_bytes_processed: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub consistency: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world_changed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verified: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files_written: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files_removed: Option<u64>,
    pub safety_snapshot_id: Option<String>,
}
dto!(BackupPoint { id: String, time: String, profile: Option<String>, safety: bool, parent_id: Option<String>, label: Option<String>, kept: bool });
dto!(BackupHistory { head: Option<String>, points: Vec<BackupPoint> });
fn present_backup_label<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupPointUpdate {
    #[serde(
        default,
        deserialize_with = "present_backup_label",
        skip_serializing_if = "Option::is_none"
    )]
    pub label: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kept: Option<bool>,
}
dto!(BackupSnapshot {
    id: String,
    time: String,
    safety: bool
});
dto!(BackupSnapshotDetail { id: String, time: String, size_bytes: Option<u64>, added_bytes: Option<u64>, file_count: Option<u64>, tags: Vec<String> });
dto!(BackupOverview { profiles: Vec<BackupProfile>, jobs: Vec<BackupJob>, next_before: Option<String>, recovery_required: bool });
dto!(BackupLimits { max_snapshots: Option<u64>, max_repository_bytes: Option<u64>, min_free_bytes: u64 });
dto!(BackupProfileStorage { name: String, collection_bytes: u64,
    max_snapshot_bytes: Option<u64>, max_collection_bytes: Option<u64> });
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStorage {
    pub repository_bytes: u64,
    pub restore_points: u64,
    pub safety_snapshots: u64,
    pub free_bytes: Option<u64>,
    pub limits: BackupLimits,
    pub stopped: Option<String>,
    #[serde(default)]
    pub profiles: Vec<BackupProfileStorage>,
}
dto!(RestorePreparation {
    job: BackupJob,
    expires_at_ms: i64
});
dto!(RoleCapability {
    capability: String,
    scope: String
});
// `editable` and `modified` are absent on older servers: read them as unknown.
dto!(RoleSummary { id: String, name: String, rank: i32, builtin: bool, editable: Option<bool>, modified: Option<bool>,
    capabilities: Vec<RoleCapability> });
dto!(RolesView { version: String, roles: Vec<RoleSummary> });
dto!(RoleCapabilityInfo {
    id: String,
    label: String,
    description: String,
    group: String,
    // `host` or `server`; absent on servers from before Host access.
    layer: Option<String>,
    delegable: bool
});
dto!(RoleWriteOutcome {
    version: String,
    role: RoleSummary
});
dto!(RoleDeleteOutcome {
    version: String,
    id: String
});
dto!(ServerEnabled {
    version: String,
    enabled: bool,
    can_manage: bool
});
dto!(ServerEnabledOutcome {
    version: String,
    enabled: bool
});
dto!(RoleDraft { name: String, rank: i32, capabilities: Vec<RoleCapability> });
dto!(RolePatch { name: Option<String>, rank: Option<i32>, capabilities: Option<Vec<RoleCapability>> });
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OverrideEffect {
    Allow,
    Deny,
}
dto!(RoleOverride {
    capability: String,
    effect: OverrideEffect
});
dto!(MinecraftAccount { uuid: String, name: Option<String> });
dto!(RoleAssignment { role: RoleSummary, expires_at_ms: Option<i64> });
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerUser {
    pub id: String,
    pub display_name: String,
    pub minecraft_accounts: Vec<MinecraftAccount>,
    pub roles: Vec<RoleAssignment>,
    #[serde(default)]
    pub overrides: Vec<RoleOverride>,
    pub rank: i32,
    pub device_count: u32,
    pub version: String,
    // Host-backed servers mark the machine's owners; absent elsewhere.
    pub machine_owner: Option<bool>,
}
dto!(UsersPage { users: Vec<ServerUser>, next_offset: Option<u32> });
dto!(ServerDevice { id: String, name: String, revoked: bool, current: bool,
    user_id: Option<String>, user_name: Option<String>, last_seen_at_ms: Option<i64> });
dto!(InvitationRole {
    id: String,
    name: String,
    rank: i32
});
dto!(Invitation { id: Option<String>, role: InvitationRole, created_at_ms: Option<i64>,
    expires_at_ms: i64, created_by: Option<String> });
dto!(IssuedInvitation { id: Option<String>, code: String, pairing_link: Option<String>, role: String, expires_at_ms: i64 });
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessSources {
    pub anonymous: String,
    pub new_user: String,
    pub whitelist: String,
    pub whitelist_enabled: bool,
    pub sync_whitelist: Option<bool>,
    #[serde(default)]
    pub auto_whitelist_roles: Vec<String>,
    pub password: String,
    pub version: String,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ServerVisibility {
    Private,
    Public,
}
dto!(DefaultAccessRole {
    id: String,
    name: String
});
dto!(DefaultAccess {
    version: String,
    default_role_id: Option<String>,
    visibility: ServerVisibility,
    can_manage_visibility: bool,
    eligible_roles: Vec<DefaultAccessRole>
});
dto!(DefaultAccessSettings {
    default_role_id: Option<String>,
    visibility: ServerVisibility
});
impl DefaultAccessSettings {
    pub fn wire(&self, expected: &str) -> Value {
        json!({
            "expected_version": expected,
            "default_role_id": self.default_role_id,
            "visibility": self.visibility,
        })
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AccessPatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anonymous: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub whitelist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub whitelist_enabled: Option<bool>,
    pub sync_whitelist: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_whitelist_roles: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
}
impl AccessPatch {
    pub fn wire(&self, expected: &str) -> Value {
        let mut value = json!({"expected_version":expected});
        for (key, field) in [
            ("anonymous", &self.anonymous),
            ("new_user", &self.new_user),
            ("whitelist", &self.whitelist),
            ("password", &self.password),
        ] {
            if let Some(text) = field {
                value[key] = json!(text);
            }
        }
        if let Some(enabled) = self.sync_whitelist {
            value["sync_whitelist"] = json!(enabled);
        }
        if let Some(roles) = &self.auto_whitelist_roles {
            value["auto_whitelist_roles"] = json!(roles);
        }
        if let Some(enabled) = self.whitelist_enabled {
            value["whitelist_enabled"] = json!(enabled);
        }
        value
    }
}
dto!(PackOutcome {
    hosted_revision: String,
    minimum_revision: String
});

struct Confirmation {
    token: zeroize::Zeroizing<String>,
    intent: String,
    expires: i64,
    job: Option<BackupJob>,
}
#[derive(Default)]
pub(super) struct State {
    confirmations: Mutex<HashMap<String, Confirmation>>,
    prepares: Mutex<HashSet<String>>,
    names: Mutex<Option<(Instant, HashMap<String, String>)>>,
}

fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    from_wire(value)
}
fn field(value: &Value, key: &str) -> Result<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| Error::new(ErrorCode::Unsupported))
}
pub(crate) fn segment(text: &str) -> Result<&str> {
    if text.is_empty()
        || text.len() > 256
        || !text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return Err(Error::new(ErrorCode::InvalidInput));
    }
    Ok(text)
}
fn query(route: &str, name: &str, value: &str) -> Result<String> {
    if value.len() > 512 || value.chars().any(char::is_control) {
        return Err(Error::new(ErrorCode::InvalidInput));
    }
    Ok(format!(
        "{route}?{}",
        url::form_urlencoded::Serializer::new(String::new())
            .append_pair(name, value)
            .finish()
    ))
}
fn route_missing(e: &Error) -> bool {
    matches!(e.code, ErrorCode::NotFound | ErrorCode::Unsupported)
}
fn unsupported_route(e: Error) -> Error {
    if route_missing(&e) {
        Error::new(ErrorCode::Unsupported)
    } else {
        e
    }
}

impl Client {
    /// No response cache: invitation codes and other issued credentials are returned once.
    pub async fn management_mutate(
        &self,
        method: Method,
        route: &str,
        body: Option<Value>,
        intent: &str,
        capability: &str,
    ) -> Result<Value> {
        let key = self.intent_key(intent)?;
        self.request(
            method,
            &format!("/api/v3/manage/{route}"),
            body,
            Some(&key),
            true,
            capability,
        )
        .await
    }
    pub async fn users(&self, offset: u32) -> Result<UsersPage> {
        if offset > 1_000_000 {
            return Err(Error::new(ErrorCode::InvalidInput));
        }
        let page: UsersPage = if self.native(crate::players_v1::MEMBERS).await {
            self.users_v1(offset).await?
        } else {
            decode(
                self.get(
                    &format!("users?offset={offset}&limit=100"),
                    true,
                    "principals.view",
                )
                .await?,
            )?
        };
        let mut cache = self.management.names.lock().await;
        if offset == 0 && page.next_offset.is_none() {
            *cache = Some((
                Instant::now(),
                page.users
                    .iter()
                    .map(|u| (u.id.clone(), u.display_name.clone()))
                    .collect(),
            ));
        } else {
            // A partial UI page must not masquerade as a complete display-name cache.
            *cache = None;
        }
        Ok(page)
    }
    pub(crate) async fn names(&self) -> HashMap<String, String> {
        // Refresh at most once per minute, including denied lookups. Never expose IDs as names.
        let mut cache = self.management.names.lock().await;
        if let Some((at, names)) = cache.as_ref() {
            if at.elapsed() < Duration::from_secs(60) {
                return names.clone();
            }
        }
        let mut names = HashMap::new();
        let mut offset = 0;
        let native = self.native(crate::players_v1::MEMBERS).await;
        for _ in 0..10 {
            let page = if native {
                self.users_v1(offset).await
            } else {
                self.get(
                    &format!("users?offset={offset}&limit=100"),
                    true,
                    "principals.view",
                )
                .await
                .and_then(decode::<UsersPage>)
            };
            let Ok(page) = page else {
                break;
            };
            for user in page.users {
                names.insert(user.id, user.display_name);
            }
            match page.next_offset {
                Some(next) if next > offset => offset = next,
                _ => break,
            }
        }
        *cache = Some((Instant::now(), names.clone()));
        names
    }
    pub async fn backups(&self, before: Option<&str>) -> Result<BackupOverview> {
        if self.backups_v1() {
            return self.backups_overview_v1(before).await;
        }
        let route = before
            .map(|b| query("backups", "before", b))
            .transpose()?
            .unwrap_or_else(|| "backups".into());
        let mut overview: BackupOverview = decode(self.get(&route, true, "backups.view").await?)?;
        let names = self.names().await;
        for job in &mut overview.jobs {
            job.requested_by = job
                .requested_by
                .as_ref()
                .and_then(|id| names.get(id).cloned());
        }
        Ok(overview)
    }
    pub async fn backup_job(&self, id: &str) -> Result<BackupJob> {
        self.backup_job_with_priority(id, true).await
    }
    pub async fn backup_job_with_priority(&self, id: &str, interactive: bool) -> Result<BackupJob> {
        if self.backups_v1() {
            return self.backup_detail_v1(id, interactive).await;
        }
        let value = self
            .get(
                &format!("backups/jobs/{}", segment(id)?),
                interactive,
                "backups.view",
            )
            .await?;
        let mut job: BackupJob = decode(
            value
                .get("job")
                .cloned()
                .ok_or_else(|| Error::new(ErrorCode::Unsupported))?,
        )?;
        let names = if interactive {
            self.names().await
        } else {
            self.management
                .names
                .lock()
                .await
                .as_ref()
                .map(|(_, n)| n.clone())
                .unwrap_or_default()
        };
        job.requested_by = job
            .requested_by
            .as_ref()
            .and_then(|id| names.get(id).cloned());
        Ok(job)
    }
    pub async fn backup_history(&self) -> Result<BackupHistory> {
        if self.backups_v1() {
            return self.backup_history_v1().await;
        }
        decode(self.get("backups/history", true, "backups.view").await?)
    }
    pub async fn backup_point_update(
        &self,
        id: &str,
        request: BackupPointUpdate,
        intent: &str,
    ) -> Result<BackupPoint> {
        if self.backups_v1() {
            return self.backup_point_update_v1(id, request, intent).await;
        }
        let body =
            serde_json::to_value(request).map_err(|_| Error::new(ErrorCode::InvalidInput))?;
        decode(
            self.management_mutate(
                Method::PATCH,
                &format!("backups/points/{}", segment(id)?),
                Some(body),
                intent,
                "backups.restore",
            )
            .await?,
        )
    }
    pub async fn backup_snapshots(&self, profile: &str) -> Result<Vec<BackupSnapshot>> {
        if self.backups_v1() {
            return self.backup_snapshots_v1(profile).await;
        }
        let mut snapshots = Vec::new();
        let mut pages = 0;
        for (route, safety) in [
            ("backups/snapshots", false),
            ("backups/safety-snapshots", true),
        ] {
            let base = query(route, "profile", profile)?;
            let mut next = None;
            let mut cursors = HashSet::new();
            for page in 0..4 {
                if pages >= 4 {
                    return Err(Error::new(ErrorCode::ServerBusy));
                }
                pages += 1;
                let route = match next.as_deref() {
                    Some(cursor) => format!(
                        "{base}&{}",
                        url::form_urlencoded::Serializer::new(String::new())
                            .append_pair("before", cursor)
                            .finish()
                    ),
                    None => base.clone(),
                };
                let route = format!("{route}&limit=100");
                let value = self.get(&route, true, "backups.view").await?;
                let rows = value["snapshots"]
                    .as_array()
                    .ok_or_else(|| Error::new(ErrorCode::Unsupported))?;
                for row in rows {
                    let time = field(row, "time")?;
                    if snapshot_time(&time).is_none() {
                        return Err(Error::new(ErrorCode::Unsupported));
                    }
                    snapshots.push(BackupSnapshot {
                        id: field(row, "id")?,
                        time,
                        safety,
                    });
                }
                next = value["next_before"].as_str().map(str::to_owned);
                match &next {
                    None => break, // Older agents return the entire listing without a cursor.
                    Some(cursor)
                        if cursor.len() <= 512 && cursors.insert(cursor.clone()) && page < 3 => {}
                    Some(_) => return Err(Error::new(ErrorCode::ServerBusy)),
                }
            }
        }
        // RFC3339 offsets/fractions must be compared as instants, not lexicographically.
        snapshots.sort_by(|a, b| {
            snapshot_time(&b.time)
                .cmp(&snapshot_time(&a.time))
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(snapshots)
    }
    pub async fn backup_snapshot(&self, profile: &str, id: &str) -> Result<BackupSnapshotDetail> {
        if self.backups_v1() {
            return self.backup_snapshot_v1(profile, id).await;
        }
        if id.len() != 32
            || !id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(Error::new(ErrorCode::InvalidInput));
        }
        let route = query(&format!("backups/snapshots/{id}"), "profile", profile)?;
        let value = self.get(&route, true, "backups.view").await?;
        if value.is_null() {
            return Err(Error::new(ErrorCode::NotFound));
        }
        decode(value["snapshot"].clone())
    }
    pub async fn backup_storage(&self) -> Result<BackupStorage> {
        if self.backups_v1() {
            return self.backup_storage_v1().await;
        }
        let mut value = self.get("backups/storage", true, "backups.view").await?;
        value["stopped"] = value["backups_stopped"].clone();
        decode(value)
    }
    pub async fn backup_submit(
        &self,
        action: &str,
        body: Value,
        intent: &str,
    ) -> Result<BackupJob> {
        let capability = match action {
            "run" => "backups.create",
            "verify" => "backups.verify",
            "restore" => "backups.restore",
            _ => return Err(Error::new(ErrorCode::InvalidInput)),
        };
        if let Some(job) = self.backup_submit_v1(action, &body, intent).await? {
            self.names().await;
            return Ok(job);
        }
        let value = self
            .management_mutate(
                Method::POST,
                &format!("backups/{action}"),
                Some(body),
                intent,
                capability,
            )
            .await?;
        let id = field(&value, "job_id")?;
        // Receipt is already accepted; a detail read failure must not suggest resubmission.
        self.names().await;
        self.backup_job(&id)
            .await
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }
    pub async fn backup_restore_prepare(
        &self,
        body: Value,
        intent: &str,
    ) -> Result<RestorePreparation> {
        // Host connections restore in one native request; the token flow is standalone-only.
        if self.backups_v1() {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        let key = self.intent_key(intent)?;
        {
            let mut used = self.management.prepares.lock().await;
            if used.contains(&key) {
                return Err(Error::new(ErrorCode::OutcomeUnknown));
            }
            if used.len() >= 4096 {
                return Err(Error::new(ErrorCode::ServerBusy));
            }
            used.insert(key.clone());
        }
        let mut confirmations = self.management.confirmations.lock().await;
        confirmations.retain(|_, c| c.expires > crate::now_ms());
        if confirmations.len() >= 64 {
            return Err(Error::new(ErrorCode::ServerBusy));
        }
        let token = self.token(None).await?;
        // Deliberately bypass request()'s 401 retry: the agent does not replay prepare.
        let mut value = self
            .transport
            .request(
                Method::POST,
                "/api/v3/manage/backups/restore-in-place",
                Some(&token),
                Some(body.clone()),
                Some(&key),
                true,
            )
            .await?;
        let secret = value
            .as_object_mut()
            .and_then(|v| v.remove("confirmation_token"))
            .and_then(|v| v.as_str().map(str::to_owned))
            .map(zeroize::Zeroizing::new)
            .ok_or_else(|| Error::new(ErrorCode::OutcomeUnknown))?;
        let id = field(&value, "job_id").map_err(|_| Error::new(ErrorCode::OutcomeUnknown))?;
        let expires = value["expires_at_ms"]
            .as_i64()
            .ok_or_else(|| Error::new(ErrorCode::OutcomeUnknown))?;
        // Retain the secret before reading details; a failed read must never cause
        // preparation to be submitted again. All displayed facts come from the agent.
        confirmations.insert(
            id.clone(),
            Confirmation {
                token: secret,
                intent: intent.into(),
                expires,
                job: None,
            },
        );
        drop(confirmations);
        let job = self
            .backup_job(&id)
            .await
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))?;
        if let Some(c) = self.management.confirmations.lock().await.get_mut(&id) {
            c.job = Some(job.clone());
        }
        Ok(RestorePreparation {
            job,
            expires_at_ms: expires,
        })
    }
    pub async fn backup_restore_confirm(&self, id: &str) -> Result<BackupJob> {
        segment(id)?;
        if self.backups_v1() {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        let c = self
            .management
            .confirmations
            .lock()
            .await
            .remove(id)
            .ok_or_else(|| Error::new(ErrorCode::ConfirmationExpired))?;
        if c.expires <= crate::now_ms() {
            return Err(Error::new(ErrorCode::ConfirmationExpired));
        }
        let token = self.token(None).await?;
        let key = self.intent_key(&format!("backup-confirm:{}", intent_key(&c.intent)?))?;
        // A consumed one-time token is never replayed after an ambiguous response.
        self.transport
            .request(
                Method::POST,
                &format!("/api/v3/manage/backups/jobs/{id}/confirm"),
                Some(&token),
                Some(json!({"confirmation_token":c.token.as_str()})),
                Some(&key),
                true,
            )
            .await?;
        let mut job = match c.job {
            Some(job) => job,
            None => self
                .backup_job(id)
                .await
                .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))?,
        };
        job.state = "queued".into();
        Ok(job)
    }
    pub async fn backup_resolve_recovery(&self, id: &str) -> Result<BackupJob> {
        segment(id)?;
        // This IPC has no intentId. A job-scoped key represents its single resolution intent.
        // Native Hosts settle it on the operation: keep the current files, as before.
        if self
            .backup_keep_current_v1(id, &format!("backup-recovery:{id}"))
            .await?
        {
            return self
                .backup_job(id)
                .await
                .map_err(|_| Error::new(ErrorCode::OutcomeUnknown));
        }
        self.management_mutate(
            Method::POST,
            &format!("backups/jobs/{id}/resolve-recovery"),
            Some(json!({})),
            &format!("backup-recovery:{id}"),
            "backups.restore",
        )
        .await?;
        self.backup_job(id)
            .await
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }
    pub async fn roles(&self) -> Result<Vec<RoleSummary>> {
        if self.native(crate::players_v1::MEMBERS).await {
            return Ok(self.roles_view_v1().await?.roles);
        }
        let value = self.get("roles", true, "principals.view").await?;
        decode(value["roles"].clone())
    }
    pub async fn roles_view(&self) -> Result<RolesView> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self.roles_view_v1().await;
        }
        decode(self.get("roles", true, "principals.view").await?)
    }
    pub async fn role_capabilities(&self) -> Result<Vec<RoleCapabilityInfo>> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self.role_capabilities_v1().await;
        }
        let value = self.get("roles/capabilities", true, "").await?;
        decode(value["capabilities"].clone())
    }
    pub async fn role_create(
        &self,
        draft: RoleDraft,
        expected: &str,
        intent: &str,
    ) -> Result<RoleWriteOutcome> {
        if self.native(crate::players_v1::MEMBERS).await {
            let body =
                json!({"name":draft.name,"rank":draft.rank,"capabilities":draft.capabilities});
            return self
                .role_write_v1(Method::POST, "/roles", Some(body), expected, intent)
                .await;
        }
        decode(self.management_mutate(
            Method::POST,
            "roles",
            Some(json!({"expected_version":expected,"name":draft.name,"rank":draft.rank,"capabilities":draft.capabilities})),
            intent,
            "roles.create",
        ).await?)
    }
    pub async fn role_update(
        &self,
        id: &str,
        patch: RolePatch,
        expected: &str,
        intent: &str,
    ) -> Result<RoleWriteOutcome> {
        let mut body = json!({"expected_version":expected});
        if let Some(name) = patch.name {
            body["name"] = json!(name);
        }
        if let Some(rank) = patch.rank {
            body["rank"] = json!(rank);
        }
        if let Some(capabilities) = patch.capabilities {
            body["capabilities"] = json!(capabilities);
        }
        if self.native(crate::players_v1::MEMBERS).await {
            if let Some(fields) = body.as_object_mut() {
                fields.remove("expected_version");
            }
            return self
                .role_write_v1(
                    Method::PATCH,
                    &format!("/roles/{}", segment(id)?),
                    Some(body),
                    expected,
                    intent,
                )
                .await;
        }
        decode(
            self.management_mutate(
                Method::PATCH,
                &format!("roles/{}", segment(id)?),
                Some(body),
                intent,
                "",
            )
            .await?,
        )
    }
    pub async fn role_delete(
        &self,
        id: &str,
        expected: &str,
        intent: &str,
    ) -> Result<RoleDeleteOutcome> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self.role_delete_v1(segment(id)?, expected, intent).await;
        }
        decode(
            self.management_mutate(
                Method::DELETE,
                &format!("roles/{}", segment(id)?),
                Some(json!({"expected_version":expected})),
                intent,
                "",
            )
            .await?,
        )
    }
    /// POST roles/{id}/reset: back to the shipped definition of an editable built-in.
    pub async fn role_reset(
        &self,
        id: &str,
        expected: &str,
        intent: &str,
    ) -> Result<RoleWriteOutcome> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self
                .role_write_v1(
                    Method::POST,
                    &format!("/roles/{}/reset", segment(id)?),
                    None,
                    expected,
                    intent,
                )
                .await;
        }
        decode(
            self.management_mutate(
                Method::POST,
                &format!("roles/{}/reset", segment(id)?),
                Some(json!({"expected_version":expected})),
                intent,
                "",
            )
            .await?,
        )
    }
    /// GET enabled: whether the server is on, and whether this caller may switch it.
    /// On a Host with `server-settings-v1` the version is the settings revision.
    pub async fn server_enabled(&self) -> Result<ServerEnabled> {
        let mut view: ServerEnabled = decode(self.get("enabled", true, "").await?)?;
        if let Some(settings) = self.native_settings().await? {
            view.enabled = settings["enabled"]
                .as_bool()
                .ok_or_else(|| Error::new(ErrorCode::Unsupported))?;
            view.version = field(&settings, "revision")?;
        }
        Ok(view)
    }
    /// Turn the server on or off. Turning off stops a running game; the server keeps everything.
    pub async fn set_server_enabled(
        &self,
        enabled: bool,
        expected: &str,
        intent: &str,
    ) -> Result<ServerEnabledOutcome> {
        if self.native("server-settings-v1").await {
            let settings = self
                .patch_settings(json!({"enabled": enabled}), expected)
                .await?;
            return Ok(ServerEnabledOutcome {
                version: field(&settings, "revision")?,
                enabled: settings["enabled"]
                    .as_bool()
                    .ok_or_else(|| Error::new(ErrorCode::Unsupported))?,
            });
        }
        decode(
            self.management_mutate(
                Method::PATCH,
                "enabled",
                Some(json!({"expected_version":expected,"enabled":enabled})),
                intent,
                "lifecycle.enable",
            )
            .await?,
        )
    }
    pub async fn user_overrides(
        &self,
        id: &str,
        overrides: Vec<RoleOverride>,
        expected: &str,
        intent: &str,
    ) -> Result<ServerUser> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self
                .member_change_v1(
                    segment(id)?,
                    "overrides",
                    json!({"overrides": overrides}),
                    expected,
                    intent,
                )
                .await;
        }
        decode(
            self.management_mutate(
                Method::PUT,
                &format!("users/{}/overrides", segment(id)?),
                Some(json!({"expected_version":expected,"overrides":overrides})),
                intent,
                "",
            )
            .await?,
        )
    }
    pub async fn user_roles(&self, id: &str, body: Value, intent: &str) -> Result<ServerUser> {
        if self.native(crate::players_v1::MEMBERS).await {
            // The revision travels in If-Match; the body names the change.
            let expected = field(&body, "expected_version")
                .map_err(|_| Error::new(ErrorCode::InvalidInput))?;
            let change = json!({
                "add": body.get("add").cloned().unwrap_or_else(|| json!([])),
                "remove": body.get("remove").cloned().unwrap_or_else(|| json!([])),
            });
            let user = self
                .member_change_v1(segment(id)?, "roles", change, &expected, intent)
                .await;
            *self.management.names.lock().await = None;
            return user;
        }
        let value = self
            .management_mutate(
                Method::PUT,
                &format!("users/{}/roles", segment(id)?),
                Some(body),
                intent,
                "principals.manage",
            )
            .await?;
        *self.management.names.lock().await = None;
        decode(value)
    }
    pub async fn devices(&self) -> Result<Vec<ServerDevice>> {
        if self.native(crate::players_v1::MEMBERS).await {
            // Per-server device lists are not offered by Hosts.
            return match self
                .request(
                    Method::GET,
                    &self.native_route("/devices"),
                    None,
                    None,
                    true,
                    "devices.revoke",
                )
                .await
            {
                Err(e) if route_missing(&e) => Err(Error::new(ErrorCode::Unsupported)),
                Err(e) => Err(e),
                Ok(_) => Err(Error::new(ErrorCode::Unsupported)),
            };
        }
        match self.device_pages().await {
            Ok(v) => Ok(v),
            Err(e) if route_missing(&e) => self.legacy_devices().await,
            Err(e) => Err(e),
        }
    }
    async fn device_pages(&self) -> Result<Vec<ServerDevice>> {
        let mut result = Vec::new();
        let mut offset = 0;
        for _ in 0..4 {
            let value = self
                .get(
                    &format!("devices?offset={offset}&limit=100"),
                    true,
                    "devices.revoke",
                )
                .await?;
            let rows = value["devices"]
                .as_array()
                .ok_or_else(|| Error::new(ErrorCode::Unsupported))?;
            for row in rows {
                result.push(device(row, &self.device_id, None)?);
            }
            match next_offset(&value, offset)? {
                Some(next) => offset = next,
                None => return Ok(result),
            }
        }
        Err(Error::new(ErrorCode::ServerBusy))
    }
    async fn legacy_devices(&self) -> Result<Vec<ServerDevice>> {
        let mut result = Vec::new();
        let mut offset = 0;
        let mut count = 0;
        // Bounded compatibility fallback. Never truncate silently.
        for _ in 0..4 {
            let page = self.users(offset).await?;
            for user in page.users {
                count += 1;
                if count > 24 {
                    return Err(Error::new(ErrorCode::ServerBusy).local_pressure());
                }
                let value = match self
                    .get(
                        &format!("users/{}/devices", segment(&user.id)?),
                        true,
                        "", // A rank-scoped refusal is not a global capability refusal.
                    )
                    .await
                {
                    Ok(v) => v,
                    Err(e) if e.code == ErrorCode::Forbidden => continue,
                    Err(e) => return Err(e),
                };
                for row in value["devices"]
                    .as_array()
                    .ok_or_else(|| Error::new(ErrorCode::Unsupported))?
                {
                    if result.len() >= 1000 {
                        return Err(Error::new(ErrorCode::ServerBusy));
                    }
                    result.push(device(row, &self.device_id, Some(&user))?);
                }
            }
            match page.next_offset {
                Some(next) if next > offset => offset = next,
                None => return Ok(result),
                _ => return Err(Error::new(ErrorCode::Unsupported)),
            }
        }
        Err(Error::new(ErrorCode::ServerBusy))
    }
    pub async fn device_revoke(&self, id: &str, intent: &str) -> Result<()> {
        self.management_mutate(
            Method::DELETE,
            &format!("devices/{}", segment(id)?),
            None,
            intent,
            "devices.revoke",
        )
        .await?;
        Ok(())
    }
    pub async fn invitations(&self) -> Result<Vec<Invitation>> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self.invitations_v1().await;
        }
        let mut result = Vec::new();
        let mut offset = 0;
        for _ in 0..4 {
            let value = self
                .get(
                    &format!("invitations?offset={offset}&limit=100"),
                    true,
                    "invitations.create",
                )
                .await
                .map_err(unsupported_route)?;
            for row in value["invitations"]
                .as_array()
                .ok_or_else(|| Error::new(ErrorCode::Unsupported))?
            {
                let mut row = row.clone();
                row["created_by"] = row
                    .pointer("/created_by/display_name")
                    .cloned()
                    .unwrap_or(Value::Null);
                result.push(decode(row)?);
            }
            match next_offset(&value, offset)? {
                Some(next) => offset = next,
                None => return Ok(result),
            }
        }
        Err(Error::new(ErrorCode::ServerBusy))
    }
    pub async fn invitation_create(
        &self,
        role: &str,
        expires_minutes: u16,
        intent: &str,
    ) -> Result<IssuedInvitation> {
        self.invitation_create_bulk(role, expires_minutes, intent, false, None)
            .await
    }
    pub async fn invitation_create_bulk(
        &self,
        role: &str,
        expires_minutes: u16,
        intent: &str,
        multi_use: bool,
        max_uses: Option<u32>,
    ) -> Result<IssuedInvitation> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self
                .invitation_create_v1(role, expires_minutes, intent, multi_use, max_uses)
                .await;
        }
        let mut body = json!({"role":role,"expires_minutes":expires_minutes});
        if multi_use {
            body["multi_use"] = json!(true);
            body["max_uses"] = json!(max_uses);
        }
        let value = self
            .management_mutate(
                Method::POST,
                "invitations",
                Some(body),
                intent,
                "invitations.create",
            )
            .await?;
        // Older agents omit id/pairing_link. Do not invent a public endpoint.
        // The agent's durable receipt intentionally omits the once-issued code.
        if value["issued"] == true && value.get("code").is_none() {
            return Err(Error::new(ErrorCode::OutcomeUnknown));
        }
        decode(value)
    }
    pub async fn invitation_revoke(&self, id: &str, intent: &str) -> Result<()> {
        if self.native(crate::players_v1::MEMBERS).await {
            return self.invitation_revoke_v1(segment(id)?, intent).await;
        }
        self.management_mutate(
            Method::DELETE,
            &format!("invitations/{}", segment(id)?),
            None,
            intent,
            "invitations.create",
        )
        .await?;
        Ok(())
    }
    pub async fn access_sources(&self) -> Result<AccessSources> {
        if self.transport.endpoint.is_host_server() {
            return self.access_sources_v1().await;
        }
        access(
            self.get("access-sources", true, "access-sources.manage")
                .await?,
        )
    }
    /// On a Host with `server-settings-v1` the values and version come from
    /// the settings view; the eligible roles still come from this route.
    pub async fn default_access(&self) -> Result<DefaultAccess> {
        let view: DefaultAccess = decode(
            self.get("default-access", true, "access-sources.manage")
                .await?,
        )?;
        match self.native_settings().await? {
            Some(settings) => with_default_access(view, &settings),
            None => Ok(view),
        }
    }
    pub async fn set_default_access(
        &self,
        settings: &DefaultAccessSettings,
        expected: &str,
        intent: &str,
    ) -> Result<DefaultAccess> {
        if self.native("server-settings-v1").await {
            // Read the roles first: once the write lands, a failed read
            // must not report the saved change as failed.
            let before: DefaultAccess = decode(
                self.get("default-access", true, "access-sources.manage")
                    .await?,
            )?;
            let after = self
                .patch_settings(
                    json!({"defaultAccess": {
                        "defaultRoleId": settings.default_role_id,
                        "visibility": settings.visibility,
                    }}),
                    expected,
                )
                .await?;
            return with_default_access(before, &after);
        }
        decode(
            self.management_mutate(
                Method::PUT,
                "default-access",
                Some(settings.wire(expected)),
                intent,
                "access-sources.manage",
            )
            .await?,
        )
    }
    pub async fn access_sources_update(
        &self,
        patch: &AccessPatch,
        expected: &str,
        intent: &str,
    ) -> Result<AccessSources> {
        if self.transport.endpoint.is_host_server() {
            return self.access_sources_update_v1(patch, expected, intent).await;
        }
        access(
            self.management_mutate(
                Method::PATCH,
                "access-sources",
                Some(patch.wire(expected)),
                intent,
                "access-sources.manage",
            )
            .await?,
        )
    }
    pub async fn pack_publish(&self, expected: &str, intent: &str) -> Result<PackOutcome> {
        decode(
            self.management_mutate(
                Method::POST,
                "pack/publish",
                Some(json!({"expected_revision":expected})),
                intent,
                "pack.publish",
            )
            .await?,
        )
    }
    pub async fn pack_minimum(
        &self,
        expected: &str,
        minimum: &str,
        intent: &str,
    ) -> Result<PackOutcome> {
        if self.native(super::pack::PACK_V1).await {
            return self.pack_minimum_v1(expected, minimum).await;
        }
        decode(
            self.management_mutate(
                Method::POST,
                "pack/minimum",
                Some(json!({"expected_revision":expected,"minimum_revision":minimum})),
                intent,
                "pack.force_update",
            )
            .await?,
        )
    }
}
fn access(value: Value) -> Result<AccessSources> {
    let mut settings = value["settings"].clone();
    settings["version"] = value["version"].clone();
    if settings.get("auto_whitelist_roles").is_none() {
        settings["auto_whitelist_roles"] = if settings["sync_whitelist"].as_bool() == Some(true) {
            json!(["*"])
        } else {
            json!([])
        };
    }
    decode(settings)
}

fn access_document(mut value: Value) -> Result<AccessSources> {
    // Native documents use `revision`; the IPC type keeps `version`.
    if value.get("version").is_none() {
        value["version"] = value["revision"].take();
    }
    if value.get("autoWhitelistRoles").is_none() && value.get("auto_whitelist_roles").is_none() {
        let sync = value["syncWhitelist"]
            .as_bool()
            .or_else(|| value["sync_whitelist"].as_bool())
            == Some(true);
        value["autoWhitelistRoles"] = if sync { json!(["*"]) } else { json!([]) };
    }
    decode(value)
}

impl Client {
    pub(crate) async fn access_sources_v1(&self) -> Result<AccessSources> {
        access_document(
            self.native_get("/access-sources", true, "access-sources.manage")
                .await?,
        )
    }

    pub(crate) async fn access_sources_update_v1(
        &self,
        patch: &AccessPatch,
        expected: &str,
        intent: &str,
    ) -> Result<AccessSources> {
        let mut body = json!({});
        if let Some(value) = &patch.anonymous {
            body["anonymous"] = json!(value);
        }
        if let Some(value) = &patch.new_user {
            body["newUser"] = json!(value);
        }
        if let Some(value) = &patch.whitelist {
            body["whitelist"] = json!(value);
        }
        if let Some(value) = patch.whitelist_enabled {
            body["whitelistEnabled"] = json!(value);
        }
        if let Some(value) = patch.sync_whitelist {
            body["syncWhitelist"] = json!(value);
        }
        if let Some(roles) = &patch.auto_whitelist_roles {
            body["autoWhitelistRoles"] = json!(roles);
        }
        if let Some(value) = &patch.password {
            body["password"] = json!(value);
        }
        if body.as_object().is_some_and(|object| object.is_empty()) {
            return Err(Error::new(ErrorCode::InvalidInput));
        }
        access_document(
            self.native_json(
                Method::PATCH,
                "/access-sources",
                Some(body),
                Some(intent),
                Some(expected),
            )
            .await?
            .ok_or_else(|| Error::new(ErrorCode::Unsupported))?,
        )
    }
}
fn next_offset(value: &Value, current: u32) -> Result<Option<u32>> {
    match value.get("next_offset") {
        Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_u64()
            .filter(|&n| n > u64::from(current) && n <= 1_000_000)
            .map(|n| Some(n as u32))
            .ok_or_else(|| Error::new(ErrorCode::Unsupported)),
        None => Err(Error::new(ErrorCode::Unsupported)),
    }
}
fn device(row: &Value, own: &str, user: Option<&ServerUser>) -> Result<ServerDevice> {
    let id = field(row, "id")?;
    Ok(ServerDevice {
        current: row["current"].as_bool().unwrap_or(id == own),
        id,
        name: field(row, "name")?,
        revoked: row["revoked"]
            .as_bool()
            .ok_or_else(|| Error::new(ErrorCode::Unsupported))?,
        user_id: row
            .pointer("/user/id")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .or_else(|| user.map(|u| u.id.clone())),
        user_name: row
            .pointer("/user/display_name")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .or_else(|| user.map(|u| u.display_name.clone())),
        last_seen_at_ms: row["last_seen_at_ms"].as_i64(),
    })
}
fn snapshot_time(text: &str) -> Option<chrono::DateTime<chrono::FixedOffset>> {
    chrono::DateTime::parse_from_rfc3339(text).ok()
}
#[cfg(test)]
mod access_tests {
    use super::*;

    #[test]
    fn legacy_whitelist_toggle_projects_as_all_roles() {
        let document = |settings| json!({"settings": settings, "version": "1"});
        let mut settings = json!({
            "anonymous":"public", "new_user":"public", "whitelist":"player",
            "whitelist_enabled": true, "password":"player", "sync_whitelist": true
        });
        assert_eq!(
            access(document(settings.clone()))
                .unwrap()
                .auto_whitelist_roles,
            ["*"]
        );
        settings["auto_whitelist_roles"] = json!(["viewer"]);
        assert_eq!(
            access(document(settings)).unwrap().auto_whitelist_roles,
            ["viewer"]
        );
    }
}
#[cfg(test)]
mod backup_history_tests {
    use super::*;
    #[test]
    fn backup_history_dto_round_trip_and_unknown_fields() {
        let value = serde_json::json!({"head":"abc","points":[{"id":"abc","time":"2026-11-11T00:00:00Z","profile":null,"safety":true,"parentId":null,"label":"Branch","kept":true,"future":42}],"future":true});
        let history: BackupHistory = serde_json::from_value(value).unwrap();
        let wire = serde_json::to_value(&history).unwrap();
        assert_eq!(wire["points"][0]["parentId"], Value::Null);
        assert!(wire.get("future").is_none());
        assert!(wire["points"][0].get("future").is_none());
        let again: BackupHistory = serde_json::from_value(wire).unwrap();
        assert_eq!(again.points[0].label.as_deref(), Some("Branch"));
        for (json, expected) in [
            ("{}", None),
            (r#"{"label":null}"#, Some(None)),
            (r#"{"label":"x"}"#, Some(Some("x".into()))),
        ] {
            let request: BackupPointUpdate = serde_json::from_str(json).unwrap();
            assert_eq!(request.label, expected);
            assert_eq!(
                serde_json::to_value(request).unwrap(),
                serde_json::from_str::<Value>(json).unwrap()
            );
        }
        assert!(serde_json::from_str::<BackupPointUpdate>(r#"{"future":true}"#).is_err());
    }
}
/// Put the settings view's default access and revision over a route reply.
fn with_default_access(mut view: DefaultAccess, settings: &Value) -> Result<DefaultAccess> {
    let unsupported = || Error::new(ErrorCode::Unsupported);
    let access = settings
        .get("defaultAccess")
        .filter(|access| access.is_object())
        .ok_or_else(unsupported)?;
    view.default_role_id = match &access["defaultRoleId"] {
        Value::Null => None,
        Value::String(id) => Some(id.clone()),
        _ => return Err(unsupported()),
    };
    view.visibility =
        serde_json::from_value(access["visibility"].clone()).map_err(|_| unsupported())?;
    view.version = field(settings, "revision")?;
    Ok(view)
}
