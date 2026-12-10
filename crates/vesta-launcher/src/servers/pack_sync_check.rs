use super::*;
use std::{collections::HashSet, sync::Mutex as StdMutex, time::Duration};

const PACK_POLL: Duration = Duration::from_secs(60);
const COALESCE: Duration = Duration::from_millis(250);
const MAX_PENDING: usize = 256;

/// One bounded refresh queue for all windows. A host key ending in a colon
/// refreshes its linked instances after an SSE reset. Overflow uses a full poll.
#[derive(Default)]
pub(in crate::servers) struct Refresh {
    targets: StdMutex<HashSet<String>>,
    ready: tokio::sync::Notify,
}

impl Refresh {
    pub(in crate::servers) fn on_event(&self, host: &str, kind: &str, data: &serde_json::Value) {
        let target = match kind {
            "resource.changed" if data["resource"] == "packSync" => {
                let Some(server) = data["serverId"].as_str() else {
                    return;
                };
                let Ok(server) = uuid::Uuid::parse_str(server) else {
                    return;
                };
                format!("{host}:{server}")
            }
            "reset" => format!("{host}:"),
            "ready" if data["resumed"] != true => format!("{host}:"),
            _ => return,
        };
        let Ok(mut targets) = self.targets.lock() else {
            return;
        };
        if targets.contains("") || targets.contains(&target) {
            return;
        }
        if targets.len() >= MAX_PENDING {
            targets.clear();
            targets.insert(String::new());
        } else {
            targets.insert(target);
        }
        self.ready.notify_one();
    }

    fn take(&self) -> HashSet<String> {
        self.targets
            .lock()
            .map(|mut targets| std::mem::take(&mut *targets))
            .unwrap_or_default()
    }
}

fn pack_refresh_matches(targets: &HashSet<String>, connection: &str) -> bool {
    targets.contains("")
        || targets.contains(connection)
        || connection
            .split_once(':')
            .is_some_and(|(host, _)| targets.contains(&format!("{host}:")))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub instance_id: i32,
    pub connection_id: String,
    pub installed_revision: Option<String>,
    pub published_revision: String,
    pub minimum_revision: String,
    pub status: Option<SyncStatus>,
    pub availability: String,
    pub can_launch: bool,
    pub checked_at_ms: i64,
    pub error: Option<Error>,
}
impl ServerManager {
    /// Cheap fresh status only: no artifact or provider downloads.
    pub async fn pack_sync_check(
        &self,
        app: &AppHandle,
        instance_id: i32,
    ) -> Result<Option<Check>> {
        let _gate = self.pack_gate.lock().await;
        let Some(link) = self.pack_link(instance_id).await? else {
            return Ok(None);
        };
        let instance = crate::commands::instances::get_instance(instance_id).map_err(io)?;
        let installed =
            read_json::<Receipt>(&game_dir(&instance)?.join(RECEIPT))?.map(|r| r.revision);
        let mut check = Check {
            instance_id,
            connection_id: link.connection_id.clone(),
            installed_revision: installed,
            published_revision: link.highest_revision.clone(),
            minimum_revision: link.highest_minimum.clone(),
            status: None,
            availability: "online".into(),
            can_launch: false,
            checked_at_ms: vesta_server_client::now_ms(),
            error: None,
        };
        match self
            .verified_release(&link.connection_id, Some(&instance))
            .await
        {
            Ok((release, Some(_))) => {
                check.published_revision = release.revision;
                check.minimum_revision = release.minimum_revision;
                check.can_launch = release.status != SyncStatus::UpdateRequired;
                check.status = Some(release.status);
            }
            Ok((_, None)) => {
                check.availability = "verification_failed".into();
                check.error = Some(conflict("pack_receipt_missing"));
            }
            Err(error) => {
                check.availability = if matches!(
                    error.code,
                    ErrorCode::Unreachable
                        | ErrorCode::Timeout
                        | ErrorCode::ServerBusy
                        | ErrorCode::RateLimited
                ) {
                    "server_offline"
                } else {
                    "verification_failed"
                }
                .into();
                check.error = Some(error);
            }
        }
        let _ = app.emit("core://pack-sync-status", &check);
        Ok(Some(check))
    }
    pub async fn pack_sync_enforce_launch(
        &self,
        app: &AppHandle,
        instance_id: i32,
    ) -> std::result::Result<(), String> {
        match self.pack_sync_check(app, instance_id).await {
            Ok(Some(check)) if !check.can_launch => Err(format!(
                "pack_sync:{}",
                serde_json::to_string(&check).map_err(|e| e.to_string())?
            )),
            Ok(None)
                if crate::commands::instances::get_instance(instance_id)?
                    .modpack_platform
                    .as_deref()
                    == Some("server") =>
            {
                Err("pack_server_binding_missing".into())
            }
            Ok(_) => Ok(()),
            Err(error) => Err(format!(
                "pack_sync:{}",
                serde_json::to_string(&error).map_err(|e| e.to_string())?
            )),
        }
    }
    pub fn start_pack_sync_polling(self: &Arc<Self>, app: AppHandle) {
        let weak = Arc::downgrade(self);
        let refresh = self.pack_refresh.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(PACK_POLL);
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                let poll = tokio::select! {
                    _ = interval.tick() => true,
                    _ = refresh.ready.notified() => {
                        tokio::time::sleep(COALESCE).await;
                        false
                    }
                };
                let targets = refresh.take();
                if !poll && targets.is_empty() {
                    continue;
                }
                let Some(manager) = weak.upgrade() else {
                    break;
                };
                // Events invalidate only the linked instances they name. Polls
                // catch up after a disconnect or a refused subscription.
                if let Ok(instances) = crate::commands::instances::list_instances() {
                    for instance in instances {
                        if let Ok(Some(link)) = manager.pack_link(instance.id).await {
                            if !poll && !pack_refresh_matches(&targets, &link.connection_id) {
                                continue;
                            }
                            let _ = manager.pack_sync_check(&app, instance.id).await;
                        }
                    }
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pack_events_refresh_only_linked_servers_and_reset_recovers_the_host() {
        let refresh = Refresh::default();
        let server = uuid::Uuid::new_v4();
        let connection = format!("host:{server}");
        refresh.on_event("host", "resource.changed", &json!({"resource": "pack"}));
        refresh.on_event("host", "ready", &json!({"resumed": true}));
        assert!(refresh.take().is_empty());
        for _ in 0..2 {
            refresh.on_event(
                "host",
                "resource.changed",
                &json!({"resource": "packSync", "serverId": server}),
            );
        }
        let targets = refresh.take();
        assert_eq!(targets.len(), 1);
        assert!(pack_refresh_matches(&targets, &connection));
        assert!(!pack_refresh_matches(&targets, "host:other"));
        refresh.on_event("host", "reset", &json!({}));
        let targets = refresh.take();
        assert!(pack_refresh_matches(&targets, "host:other"));
        assert!(!pack_refresh_matches(&targets, &format!("other:{server}")));
    }
}
