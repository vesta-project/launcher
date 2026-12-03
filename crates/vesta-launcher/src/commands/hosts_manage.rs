//! Host management: Host abilities, each person's role on every server, and role presets.
//! Exact camelCase argument and DTO contract in features/servers/native-hosts.ts. The page's
//! intent id is the idempotency key, so a retry after signing in again is the same request.
use super::server_read::cancellable_read;
use crate::servers::ServerManager;
use std::sync::Arc;
use tauri::{ipc::JavaScriptChannelId, AppHandle, State, Webview};
use vesta_server_client::{host_manage::*, management::RoleCapabilityInfo, Result};
type Manager<'a> = State<'a, Arc<ServerManager>>;

#[tauri::command]
pub async fn host_capability_catalog(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    host_id: String,
) -> Result<Vec<RoleCapabilityInfo>> {
    cancellable_read(webview, on_start, |cancel| {
        manager.host_using(&app, &host_id, move |session| {
            let mut cancel = cancel.clone();
            async move { cancel.run(session.host_capability_catalog()).await }
        })
    })
    .await
}
#[tauri::command]
pub async fn host_people(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    host_id: String,
) -> Result<HostPeople> {
    cancellable_read(webview, on_start, |cancel| {
        manager.host_using(&app, &host_id, move |session| {
            let mut cancel = cancel.clone();
            async move { cancel.run(session.host_people()).await }
        })
    })
    .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn host_person_capabilities(
    app: AppHandle,
    manager: Manager<'_>,
    host_id: String,
    account_id: String,
    capabilities: Vec<String>,
    expected_version: String,
    intent_id: String,
) -> Result<HostPersonOutcome> {
    manager
        .host_using(&app, &host_id, |s| {
            let (account, capabilities, expected, key) = (
                account_id.clone(),
                capabilities.clone(),
                expected_version.clone(),
                intent_id.clone(),
            );
            async move {
                s.host_person_capabilities(&account, capabilities, &expected, &key)
                    .await
            }
        })
        .await
}
#[tauri::command]
pub async fn host_person_memberships(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    host_id: String,
    account_id: String,
) -> Result<HostMemberships> {
    cancellable_read(webview, on_start, |cancel| {
        manager.host_using(&app, &host_id, move |session| {
            let mut cancel = cancel.clone();
            let account = account_id.clone();
            async move { cancel.run(session.host_person_memberships(&account)).await }
        })
    })
    .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn host_person_membership(
    app: AppHandle,
    manager: Manager<'_>,
    host_id: String,
    account_id: String,
    server_id: String,
    role_id: Option<String>,
    expected_version: String,
    intent_id: String,
) -> Result<HostMembershipOutcome> {
    manager
        .host_using(&app, &host_id, |s| {
            let (account, server, role, expected, key) = (
                account_id.clone(),
                server_id.clone(),
                role_id.clone(),
                expected_version.clone(),
                intent_id.clone(),
            );
            async move {
                s.host_person_membership(&account, &server, role.as_deref(), &expected, &key)
                    .await
            }
        })
        .await
}
#[tauri::command]
pub async fn host_role_presets(
    app: AppHandle,
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    manager: Manager<'_>,
    host_id: String,
) -> Result<RolePresets> {
    cancellable_read(webview, on_start, |cancel| {
        manager.host_using(&app, &host_id, move |session| {
            let mut cancel = cancel.clone();
            async move { cancel.run(session.role_presets()).await }
        })
    })
    .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn host_role_preset_create(
    app: AppHandle,
    manager: Manager<'_>,
    host_id: String,
    server_id: String,
    role_id: String,
    default_for_new_servers: Option<bool>,
    expected_version: String,
    intent_id: String,
) -> Result<RolePresetOutcome> {
    manager
        .host_using(&app, &host_id, |s| {
            let (server, role, expected, key) = (
                server_id.clone(),
                role_id.clone(),
                expected_version.clone(),
                intent_id.clone(),
            );
            async move {
                s.role_preset_create(&server, &role, default_for_new_servers, &expected, &key)
                    .await
            }
        })
        .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn host_role_preset_update(
    app: AppHandle,
    manager: Manager<'_>,
    host_id: String,
    preset_id: String,
    patch: RolePresetPatch,
    expected_version: String,
    intent_id: String,
) -> Result<RolePresetOutcome> {
    manager
        .host_using(&app, &host_id, |s| {
            let (id, patch, expected, key) = (
                preset_id.clone(),
                patch.clone(),
                expected_version.clone(),
                intent_id.clone(),
            );
            async move { s.role_preset_update(&id, patch, &expected, &key).await }
        })
        .await
}
#[tauri::command]
pub async fn host_role_preset_delete(
    app: AppHandle,
    manager: Manager<'_>,
    host_id: String,
    preset_id: String,
    expected_version: String,
    intent_id: String,
) -> Result<RolePresetDeleted> {
    manager
        .host_using(&app, &host_id, |s| {
            let (id, expected, key) = (
                preset_id.clone(),
                expected_version.clone(),
                intent_id.clone(),
            );
            async move { s.role_preset_delete(&id, &expected, &key).await }
        })
        .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn host_role_preset_apply(
    app: AppHandle,
    manager: Manager<'_>,
    host_id: String,
    preset_id: String,
    server_id: String,
    expected_version: String,
    intent_id: String,
) -> Result<RolePresetApplied> {
    manager
        .host_using(&app, &host_id, |s| {
            let (id, server, expected, key) = (
                preset_id.clone(),
                server_id.clone(),
                expected_version.clone(),
                intent_id.clone(),
            );
            async move { s.role_preset_apply(&id, &server, &expected, &key).await }
        })
        .await
}
