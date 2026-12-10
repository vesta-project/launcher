//! Exact camelCase argument and DTO contract in servers/native-manage.ts.
use super::server_read::cancellable_read;
use crate::servers::ServerManager;
use serde_json::json;
use std::sync::Arc;
use tauri::{ipc::JavaScriptChannelId, AppHandle, State, Webview};
use vesta_server_client::{management::*, Result};
type Manager<'a> = State<'a, Arc<ServerManager>>;

#[tauri::command]
pub async fn server_roles_view(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<RolesView> {
    cancellable_read(webview, on_start, |mut cancel| {
        manager.management_read(&app, &connection_id, |client| async move {
            cancel.run(client.roles_view()).await
        })
    })
    .await
}

#[tauri::command]
pub async fn server_role_capabilities(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<Vec<RoleCapabilityInfo>> {
    cancellable_read(webview, on_start, |mut cancel| {
        manager.management_read(&app, &connection_id, |client| async move {
            cancel.run(client.role_capabilities()).await
        })
    })
    .await
}

#[tauri::command]
pub async fn server_role_create(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    draft: RoleDraft,
    expected_version: String,
    intent_id: String,
) -> Result<RoleWriteOutcome> {
    let payload = json!({"draft":draft,"expected_version":expected_version});
    let intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &intent,
            "roles/create",
            payload,
            false,
            |client| async move {
                client
                    .role_create(draft, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_role_update(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    role_id: String,
    patch: RolePatch,
    expected_version: String,
    intent_id: String,
) -> Result<RoleWriteOutcome> {
    let payload = json!({"role_id":role_id,"patch":patch,"expected_version":expected_version});
    let intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &intent,
            "roles/update",
            payload,
            false,
            |client| async move {
                client
                    .role_update(&role_id, patch, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_role_delete(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    role_id: String,
    expected_version: String,
    intent_id: String,
) -> Result<RoleDeleteOutcome> {
    let payload = json!({"role_id":role_id,"expected_version":expected_version});
    let intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &intent,
            "roles/delete",
            payload,
            false,
            |client| async move {
                client
                    .role_delete(&role_id, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_role_reset(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    role_id: String,
    expected_version: String,
    intent_id: String,
) -> Result<RoleWriteOutcome> {
    let payload = json!({"role_id":role_id,"expected_version":expected_version});
    let intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &intent,
            "roles/reset",
            payload,
            false,
            |client| async move {
                client
                    .role_reset(&role_id, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_enabled(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<ServerEnabled> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.server_enabled().await
        })
        .await
}

/// Turning a server off stops a running game; it keeps its files, backups and people.
#[tauri::command]
pub async fn server_set_enabled(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    enabled: bool,
    expected_version: String,
    intent_id: String,
) -> Result<ServerEnabledOutcome> {
    let payload = json!({"enabled":enabled,"expected_version":expected_version});
    let intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &intent,
            "enabled",
            payload,
            false,
            |client| async move {
                client
                    .set_server_enabled(enabled, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_user_overrides(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    user_id: String,
    overrides: Vec<RoleOverride>,
    expected_version: String,
    intent_id: String,
) -> Result<ServerUser> {
    let payload =
        json!({"user_id":user_id,"overrides":overrides,"expected_version":expected_version});
    let intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &intent,
            "users/overrides",
            payload,
            false,
            |client| async move {
                client
                    .user_overrides(&user_id, overrides, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_backups(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    before: Option<String>,
) -> Result<BackupOverview> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.backups(before.as_deref()).await
        })
        .await
}

#[tauri::command]
pub async fn server_backup_snapshots(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    profile: String,
) -> Result<Vec<BackupSnapshot>> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.backup_snapshots(&profile).await
        })
        .await
}

#[tauri::command]
pub async fn server_backup_storage(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    refresh: Option<bool>,
) -> Result<BackupStorage> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            if refresh.unwrap_or(false) {
                client.transport.invalidate_reads();
            }
            client.backup_storage().await
        })
        .await
}

#[tauri::command]
pub async fn server_users(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    connection_id: String,
    offset: u32,
) -> Result<UsersPage> {
    cancellable_read(webview, on_start, |mut cancel| {
        manager.management_read(&app, &connection_id, |client| async move {
            cancel.run(client.users(offset)).await
        })
    })
    .await
}

#[tauri::command]
pub async fn server_roles(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<Vec<RoleSummary>> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.roles().await
        })
        .await
}

#[tauri::command]
pub async fn server_devices(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<Vec<ServerDevice>> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.devices().await
        })
        .await
}

#[tauri::command]
pub async fn server_invitations(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<Vec<Invitation>> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.invitations().await
        })
        .await
}

#[tauri::command]
pub async fn server_access_sources(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<AccessSources> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.access_sources().await
        })
        .await
}

#[tauri::command]
pub async fn server_backup_run(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    profile: String,
    intent_id: String,
) -> Result<BackupJob> {
    let payload = json!({"profile":profile});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/run",
            payload.clone(),
            false,
            |client| async move { client.backup_submit("run", payload, &intent_id).await },
        )
        .await
}

#[tauri::command]
pub async fn server_backup_verify(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    profile: String,
    intent_id: String,
) -> Result<BackupJob> {
    let payload = json!({"profile":profile});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/verify",
            payload.clone(),
            false,
            |client| async move { client.backup_submit("verify", payload, &intent_id).await },
        )
        .await
}

#[tauri::command]
pub async fn server_backup_restore_copy(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    profile: String,
    snapshot: String,
    paths: Vec<String>,
    intent_id: String,
) -> Result<BackupJob> {
    let payload = json!({"profile":profile,"snapshot":snapshot,"paths":paths});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/restore",
            payload.clone(),
            false,
            |client| async move { client.backup_submit("restore", payload, &intent_id).await },
        )
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn server_backup_restore_prepare(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    profile: String,
    snapshot: String,
    paths: Vec<String>,
    skip_safety_snapshot: bool,
    intent_id: String,
) -> Result<RestorePreparation> {
    let payload = json!({"profile":profile,"snapshot":snapshot,"paths":paths,"skip_safety_snapshot":skip_safety_snapshot});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/restore-in-place",
            payload.clone(),
            true,
            |client| async move { client.backup_restore_prepare(payload, &intent_id).await },
        )
        .await
}

#[tauri::command]
pub async fn server_backup_restore_confirm(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    job_id: String,
) -> Result<BackupJob> {
    let intent_id = format!("backup-confirm:{job_id}");
    let payload = json!({"job_id":job_id});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/confirm",
            payload.clone(),
            true,
            |client| async move { client.backup_restore_confirm(&job_id).await },
        )
        .await
}

/// Restore in place in one request on `server-backups-v1` Hosts. The Host takes a
/// safety snapshot first; the finished job names it for Undo.
#[tauri::command]
pub async fn server_backup_restore_now(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    snapshot: String,
    paths: Vec<String>,
    intent_id: String,
) -> Result<BackupJob> {
    let payload = json!({"snapshot":snapshot,"paths":paths});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/restore-now",
            payload,
            false,
            |client| async move {
                client
                    .backup_restore_in_place(&snapshot, paths, &intent_id)
                    .await
            },
        )
        .await
}

/// Remove a backup point for good. `server-backups-v1` Hosts only.
#[tauri::command]
pub async fn server_backup_delete(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    snapshot: String,
    intent_id: String,
) -> Result<()> {
    let payload = json!({"snapshot":snapshot});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/delete",
            payload,
            false,
            |client| async move { client.backup_delete(&snapshot, &intent_id).await },
        )
        .await
}

#[tauri::command]
pub async fn server_backup_resolve_recovery(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    job_id: String,
) -> Result<BackupJob> {
    let intent_id = format!("backup-recovery:{job_id}");
    let payload = json!({"job_id":job_id});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/resolve-recovery",
            payload.clone(),
            false,
            |client| async move { client.backup_resolve_recovery(&job_id).await },
        )
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn server_user_roles(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    user_id: String,
    add: Vec<String>,
    remove: Vec<String>,
    expected_version: String,
    intent_id: String,
) -> Result<ServerUser> {
    let payload =
        json!({"user_id":user_id,"add":add,"remove":remove,"expected_version":expected_version});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "users/roles",
            payload.clone(),
            false,
            |client| async move {
                client
                    .user_roles(
                        &user_id,
                        json!({"add":add,"remove":remove,"expected_version":expected_version}),
                        &intent_id,
                    )
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_device_revoke(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    device_id: String,
    intent_id: String,
) -> Result<()> {
    let payload = json!({"device_id":device_id});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "devices/revoke",
            payload.clone(),
            false,
            |client| async move { client.device_revoke(&device_id, &intent_id).await },
        )
        .await
}

#[tauri::command]
pub async fn server_invitation_create(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    role_id: String,
    expires_minutes: u16,
    multi_use: Option<bool>,
    max_uses: Option<u32>,
    intent_id: String,
) -> Result<IssuedInvitation> {
    let payload = json!({"role":role_id,"expires_minutes":expires_minutes,"multi_use":multi_use,"max_uses":max_uses});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "invitations/create",
            payload.clone(),
            false,
            |client| async move {
                client
                    .invitation_create_bulk(
                        &role_id,
                        expires_minutes,
                        &intent_id,
                        multi_use.unwrap_or(false),
                        max_uses,
                    )
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_invitation_revoke(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    invitation_id: String,
    intent_id: String,
) -> Result<()> {
    let payload = json!({"invitation_id":invitation_id});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "invitations/revoke",
            payload.clone(),
            false,
            |client| async move { client.invitation_revoke(&invitation_id, &intent_id).await },
        )
        .await
}

#[tauri::command]
pub async fn server_default_access(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<DefaultAccess> {
    cancellable_read(webview, on_start, |mut cancel| {
        manager.management_read(&app, &connection_id, |client| async move {
            cancel.run(client.default_access()).await
        })
    })
    .await
}

#[tauri::command]
pub async fn server_set_default_access(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    settings: DefaultAccessSettings,
    expected_version: String,
    intent_id: String,
) -> Result<DefaultAccess> {
    let payload = settings.wire(&expected_version);
    let intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &intent,
            "default-access",
            payload,
            false,
            |client| async move {
                client
                    .set_default_access(&settings, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_access_sources_update(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    patch: AccessPatch,
    expected_version: String,
    intent_id: String,
) -> Result<AccessSources> {
    let payload = patch.wire(&expected_version);
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "access-sources",
            payload.clone(),
            false,
            |client| async move {
                client
                    .access_sources_update(&patch, &expected_version, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_auto_whitelist_roles_update(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    roles: Vec<String>,
    expected_version: String,
    intent_id: String,
) -> Result<AccessSources> {
    server_access_sources_update(
        app,
        manager,
        connection_id,
        AccessPatch {
            auto_whitelist_roles: Some(roles),
            ..AccessPatch::default()
        },
        expected_version,
        intent_id,
    )
    .await
}

#[tauri::command]
pub async fn server_pack_publish(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    expected_revision: String,
    intent_id: String,
) -> Result<PackOutcome> {
    let payload = json!({"expected_revision":expected_revision});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "pack/publish",
            payload.clone(),
            false,
            |client| async move { client.pack_publish(&expected_revision, &intent_id).await },
        )
        .await
}

#[tauri::command]
pub async fn server_pack_minimum(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    expected_revision: String,
    minimum_revision: String,
    intent_id: String,
) -> Result<PackOutcome> {
    let payload =
        json!({"expected_revision":expected_revision,"minimum_revision":minimum_revision});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "pack/minimum",
            payload.clone(),
            false,
            |client| async move {
                client
                    .pack_minimum(&expected_revision, &minimum_revision, &intent_id)
                    .await
            },
        )
        .await
}

#[tauri::command]
pub async fn server_backup_history(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
) -> Result<BackupHistory> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.backup_history().await
        })
        .await
}
#[tauri::command]
pub async fn server_backup_point_metadata(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    id: String,
) -> Result<BackupPointMetadata> {
    manager
        .management_read(&app, &connection_id, |client| async move {
            client.backup_point_metadata(&id).await
        })
        .await
}

#[tauri::command]
pub async fn server_backup_point_update(
    app: AppHandle,
    manager: Manager<'_>,
    connection_id: String,
    id: String,
    request: BackupPointUpdate,
    expected_revision: String,
    intent_id: String,
) -> Result<BackupPoint> {
    let payload = json!({"id": id, "request": request, "expectedRevision": expected_revision});
    let journal_intent = intent_id.clone();
    manager
        .inner()
        .management_write(
            &app,
            &connection_id,
            &journal_intent,
            "backups/points/update",
            payload,
            false,
            |client| async move {
                client
                    .backup_point_update(&id, request, &expected_revision, &intent_id)
                    .await
            },
        )
        .await
}
