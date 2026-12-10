use super::host_access_tests::host_session;
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::collections::BTreeMap;
use vesta_server_client::{
    branding::BrandingPatch,
    files::PropertiesUpdateResult,
    presence::{SleepPolicy, STATES},
};

const SERVER: &str = "44444444-4444-4444-8444-444444444444";

fn native(a: &Agent, method: &str, route: &str, status: u16, value: Value, etag: Option<&str>) {
    a.state.lock().unwrap().native.insert(
        (method.into(), route.into()),
        (status, value, etag.map(str::to_owned)),
    );
}
async fn client_with(a: &Agent, capabilities: Value) -> Arc<Client> {
    let session = host_session(a).await;
    a.set("GET", "/v1/host", json!({ "capabilities": capabilities }));
    let endpoint = Endpoint::host(&a.address)
        .unwrap()
        .for_server(SERVER)
        .unwrap();
    let transport = Transport::for_host(endpoint, session.clone()).unwrap();
    Client::for_host(transport, SERVER.into(), session)
}
fn base() -> String {
    format!("/v1/servers/{SERVER}")
}
/// Every call this client made went to a native settings route.
fn only_native(a: &Agent) {
    let calls = a.state.lock().unwrap().calls.clone();
    assert!(
        calls.iter().all(|c| !c.route.contains("/manage/")),
        "{calls:?}"
    );
}
fn motd(revision: &str, login: &str) -> Value {
    let states: serde_json::Map<String, Value> = STATES
        .iter()
        .map(|s| {
            (
                (*s).to_owned(),
                json!({"template": "Hello", "versionName": "Vesta", "maximumPlayers": 20, "iconPng": null}),
            )
        })
        .collect();
    json!({"revision": revision, "states": states, "normalIconPng": null,
        "loginMessage": login, "placeholders": ["server_name"]})
}
fn sleep(revision: &str, idle: u32) -> Value {
    json!({"revision": revision, "enabled": true, "offlineStatus": true, "wakeOnJoin": true,
        "idleSeconds": idle, "warningSeconds": 30, "startCooldownSeconds": 60,
        "gamePortKnown": true, "blocker": {"reason": "players_online"}})
}

/// Appearance, MOTD and sleep are separate documents, each written with
/// `If-Match` on its own revision and nothing else.
#[tokio::test]
async fn settings_documents_use_their_own_revisions_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(
        &a,
        json!(["server-appearance-v1", "server-motd-v1", "server-sleep-v1"]),
    )
    .await;
    let base = base();

    let appearance = format!("{base}/appearance");
    native(
        &a,
        "GET",
        &appearance,
        200,
        json!({"revision": "3", "name": "Survival", "description": null, "iconSource": "launcher", "iconRevision": null}),
        Some("3"),
    );
    let branding = client.branding().await.unwrap();
    assert_eq!(
        (branding.name.as_str(), branding.revision.as_str()),
        ("Survival", "3")
    );
    native(
        &a,
        "PATCH",
        &appearance,
        200,
        json!({"revision": "4", "name": "Creative", "description": null, "iconSource": "launcher", "iconRevision": null}),
        Some("4"),
    );
    let patch = BrandingPatch {
        name: Some("Creative".into()),
        ..BrandingPatch::default()
    };
    let renamed = client
        .branding_update(patch.clone(), "3", "rename")
        .await
        .unwrap();
    assert_eq!(
        (renamed.name.as_str(), renamed.revision.as_str()),
        ("Creative", "4")
    );
    let call = a.calls(&appearance).pop().unwrap();
    assert_eq!(
        (call.body, call.if_match.as_deref()),
        (json!({"name": "Creative"}), Some("\"3\""))
    );
    native(
        &a,
        "PATCH",
        &appearance,
        412,
        json!({"status": 412, "code": "precondition_failed", "currentRevision": "5"}),
        None,
    );
    assert_eq!(
        client
            .branding_update(patch.clone(), "4", "rename-again")
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );
    // A revision that isn't one never leaves the launcher.
    let before = a.calls(&appearance).len();
    assert_eq!(
        client
            .branding_update(patch, "x", "bad")
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(a.calls(&appearance).len(), before);

    // MOTD: "0" is never saved, sent back as the revision to create over.
    let motd_route = format!("{base}/motd");
    native(
        &a,
        "GET",
        &motd_route,
        200,
        motd("0", "Reconnect"),
        Some("0"),
    );
    let view = client.motd_policy().await.unwrap();
    assert_eq!(view.revision, None);
    assert!(view.document.states.contains_key("crash_loop"));
    native(
        &a,
        "PATCH",
        &motd_route,
        200,
        motd("1", "Back soon"),
        Some("1"),
    );
    let mut document = view.document.clone();
    document.login_message = "Back soon".into();
    let saved = client
        .motd_policy_update(document.clone(), None, "motd")
        .await
        .unwrap();
    assert_eq!(saved.revision.as_deref(), Some("1"));
    assert_eq!(saved.document.login_message, "Back soon");
    let call = a.calls(&motd_route).pop().unwrap();
    assert_eq!(call.if_match.as_deref(), Some("\"0\""));
    assert_eq!(call.body["loginMessage"], "Back soon");
    assert_eq!(call.body["states"]["crash_loop"]["versionName"], "Vesta");
    assert!(call.body.get("expected_revision").is_none());
    // The preview renders the unsaved document; nothing is written.
    let preview_route = format!("{base}/motd/preview");
    native(
        &a,
        "POST",
        &preview_route,
        200,
        json!({"preview": {"description": {"text": "", "extra": [{"text": "Hello", "color": "aqua"}]},
            "plainLines": ["Hello"], "faviconDataUri": "data:image/png;base64,aWNvbg==", "state": "sleeping"},
            "placeholders": ["server_name"]}),
        None,
    );
    let preview = client.motd_preview("sleeping", document).await.unwrap();
    assert_eq!(preview.lines[0], "Hello");
    assert_eq!(preview.segments[0].color.as_deref(), Some("#55FFFF"));
    assert_eq!(preview.placeholders, ["server_name"]);
    let call = a.calls(&preview_route).pop().unwrap();
    assert_eq!(call.body["state"], "sleeping");
    assert_eq!(call.body["document"]["loginMessage"], "Back soon");
    assert!(call.if_match.is_none() && call.key.is_none());

    // Sleep.
    let sleep_route = format!("{base}/sleep");
    native(&a, "GET", &sleep_route, 200, sleep("7", 600), Some("7"));
    let view = client.sleep_policy().await.unwrap();
    assert_eq!((view.revision, view.policy.idle_seconds), (7, 600));
    assert!(view.policy.on_agent_start.is_none());
    native(&a, "PATCH", &sleep_route, 200, sleep("8", 900), Some("8"));
    let policy = SleepPolicy {
        idle_seconds: 900,
        ..view.policy
    };
    let saved = client
        .sleep_policy_update(policy.clone(), 7, "sleep")
        .await
        .unwrap();
    assert_eq!((saved.revision, saved.policy.idle_seconds), (8, 900));
    let call = a.calls(&sleep_route).pop().unwrap();
    assert_eq!(call.if_match.as_deref(), Some("\"7\""));
    assert_eq!(call.body["idleSeconds"], 900);
    assert!(call.body.get("onAgentStart").is_none());
    native(
        &a,
        "PATCH",
        &sleep_route,
        412,
        json!({"status": 412, "code": "precondition_failed", "currentRevision": "9"}),
        None,
    );
    assert_eq!(
        client
            .sleep_policy_update(policy, 8, "sleep-again")
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );
    only_native(&a);
}

/// The launcher icon is a direct PNG body with its own validator; clearing
/// a manual game icon sends that icon's validator.
#[tokio::test]
async fn icons_are_a_direct_body_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-appearance-v1"])).await;
    let icon = format!("{}/appearance/icon", base());
    assert!(client.icon().await.unwrap().is_none());
    let png = STANDARD.encode(b"\x89PNG\r\n\x1a\nfirst");
    client.icon_set(&png, "icon-create").await.unwrap();
    assert_eq!(client.icon().await.unwrap(), Some(png));
    let png = STANDARD.encode(b"\x89PNG\r\n\x1a\nsecond");
    client.icon_set(&png, "icon-replace").await.unwrap();
    assert_eq!(client.icon().await.unwrap(), Some(png));
    client.icon_clear("icon-clear").await.unwrap();
    client.icon_clear("icon-empty").await.unwrap();
    assert!(client.icon().await.unwrap().is_none());
    let calls = a.calls(&icon);
    assert_eq!(calls.iter().filter(|c| c.method == "PUT").count(), 2);
    assert_eq!(calls.iter().filter(|c| c.method == "DELETE").count(), 1);
    a.state.lock().unwrap().icon_conflict = true;
    let png = STANDARD.encode(b"\x89PNG\r\n\x1a\nconflicted");
    assert_eq!(
        client.icon_set(&png, "icon-race").await.unwrap_err().code,
        ErrorCode::StaleTarget
    );

    let manual = b"\x89PNG\r\n\x1a\nmanual";
    a.state.lock().unwrap().icon = None;
    a.state.lock().unwrap().game_icon = Some(manual.to_vec());
    assert_eq!(
        client.display_icon().await.unwrap(),
        Some(STANDARD.encode(manual))
    );
    client.icon_clear("clear-manual-icon").await.unwrap();
    assert!(client.display_icon().await.unwrap().is_none());
    only_native(&a);
}

/// The EULA records exactly the answer given (this test only declines; it
/// never agrees to the Minecraft EULA). Properties apply in one request with
/// no confirmation step, and storage reads the Host's measurement.
#[tokio::test]
async fn eula_properties_and_storage_use_native_documents() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(
        &a,
        json!([
            "server-eula-v1",
            "server-properties-v1",
            "server-storage-v1"
        ]),
    )
    .await;
    let base = base();

    let eula = format!("{base}/eula");
    native(
        &a,
        "GET",
        &eula,
        200,
        json!({"accepted": false, "revision": "absent"}),
        Some("absent"),
    );
    assert!(!client.eula().await.unwrap().accepted);
    native(
        &a,
        "PUT",
        &eula,
        200,
        json!({"accepted": false, "revision": "e".repeat(64)}),
        None,
    );
    assert!(!client.set_eula(false, "decline").await.unwrap().accepted);
    let call = a.calls(&eula).pop().unwrap();
    assert_eq!(
        (call.method.as_str(), call.body, call.if_match.as_deref()),
        ("PUT", json!({"accepted": false}), Some("\"absent\""))
    );

    let properties = format!("{base}/properties");
    let read = "a".repeat(64);
    native(
        &a,
        "GET",
        &properties,
        200,
        json!({"values": {"online-mode": true, "motd": "Hi"}, "revision": read}),
        Some(&read),
    );
    let view = client.properties_get().await.unwrap();
    assert_eq!(
        (view.sha256.as_str(), &view.values["online-mode"]),
        (read.as_str(), &json!(true))
    );
    let written = "b".repeat(64);
    native(
        &a,
        "PATCH",
        &properties,
        200,
        json!({"values": {"online-mode": false, "motd": "Hi"}, "revision": written, "restartNeeded": true}),
        None,
    );
    let changes = BTreeMap::from([("online-mode".to_owned(), json!(false))]);
    match client
        .properties_update(changes, &read, None, "weaken")
        .await
        .unwrap()
    {
        PropertiesUpdateResult::Applied {
            sha256,
            restart_needed,
        } => {
            assert_eq!(sha256, written);
            assert!(restart_needed);
        }
        other => panic!("one request applies: {other:?}"),
    }
    let call = a.calls(&properties).pop().unwrap();
    assert_eq!(call.body, json!({"values": {"online-mode": false}}));
    assert_eq!(call.if_match, Some(format!("\"{read}\"")));
    native(
        &a,
        "PATCH",
        &properties,
        412,
        json!({"status": 412, "code": "precondition_failed", "currentRevision": written}),
        None,
    );
    assert_eq!(
        client
            .properties_update(
                BTreeMap::from([("motd".to_owned(), json!("x"))]),
                &read,
                None,
                "stale"
            )
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );

    let storage = format!("{base}/storage");
    native(
        &a,
        "GET",
        &storage,
        200,
        json!({"bytes": 10, "parts": {"worlds": 10}, "largest": [], "measuredAt": null,
            "volume": {"freeBytes": null, "label": null, "totalBytes": null}}),
        None,
    );
    assert_eq!(client.server_storage().await.unwrap()["bytes"], 10);
    only_native(&a);
}

/// A selection goes over the software revision just read and comes back as
/// the software job. A download alone uses `POST java/download` and does not
/// change the selected runtime.
#[tokio::test]
async fn java_selection_is_a_software_operation_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-java-v1"])).await;
    let java = format!("{}/java", base());
    let runtime = json!({"id": "rt-21", "path": "C:/java/21/bin/java.exe", "version": "21.0.4",
        "major": 21, "vendor": "Eclipse Adoptium", "arch": "x64", "managed": true});
    native(
        &a,
        "GET",
        &java,
        200,
        json!({"runtimes": [runtime], "selected": null, "customPathsAllowed": false,
            "managedMajors": [21], "revision": "7"}),
        None,
    );
    let inventory = client.java_inventory().await.unwrap();
    assert_eq!(inventory.runtimes[0].id, "rt-21");
    native(
        &a,
        "PUT",
        &java,
        202,
        json!({"operationId": "software-job-1", "kind": "software.javaSelect", "state": "queued",
            "createdAtMs": 1, "updatedAtMs": 1, "summary": {"warnings": []}, "outcome": null}),
        None,
    );
    let job = client
        .java_select(Some("rt-21".into()), None, "select")
        .await
        .unwrap();
    assert_eq!(
        (job.id.as_str(), job.kind.as_str(), job.state.as_str()),
        ("job-1", "java_select", "queued")
    );
    let call = a
        .calls(&java)
        .into_iter()
        .find(|c| c.method == "PUT")
        .unwrap();
    assert_eq!(
        (call.body, call.if_match.as_deref()),
        (json!({"runtime": {"id": "rt-21"}}), Some("\"7\""))
    );
    native(
        &a,
        "PUT",
        &java,
        412,
        json!({"status": 412, "code": "precondition_failed", "currentRevision": "8"}),
        None,
    );
    assert_eq!(
        client
            .java_select(None, Some("C:/jdk/bin/java.exe".into()), "custom")
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );
    let download = format!("{}/java/download", base());
    native(
        &a,
        "POST",
        &download,
        202,
        json!({"operationId": "software-job-2", "kind": "software.javaDownload", "state": "queued",
            "createdAtMs": 1, "updatedAtMs": 1, "summary": {"warnings": []}, "outcome": null}),
        None,
    );
    assert_eq!(
        client.java_download(17, "download").await.unwrap().kind,
        "java_download"
    );
    let call = a.calls(&download).pop().unwrap();
    assert_eq!(call.body, json!({"major": 17}));
    assert!(call.key.is_some());
    only_native(&a);
}

/// The workspace summary is the one read every Host answers. When it fails the failure
/// stands: it is reported as is, and no old route is read instead.
#[tokio::test]
async fn a_host_that_cannot_answer_the_summary_is_an_error_not_a_fallback() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!([])).await;
    native(
        &a,
        "GET",
        &base(),
        404,
        json!({"status": 404, "code": "server_not_found"}),
        None,
    );
    assert_eq!(
        client.workspace_summary(true).await.unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(a.calls(&base()).len(), 1);
    only_native(&a);
}

/// A Host missing the feature cannot fall back to a retired worker route.
#[tokio::test]
async fn unadvertised_host_settings_refuse_the_retired_manage_route() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!([])).await;
    let old = format!("{}/manage/eula", base());
    a.reply("GET", &old, 410, json!({"code": "legacy_endpoint_removed"}));
    assert_eq!(
        client.eula().await.unwrap_err().code,
        ErrorCode::Unsupported
    );
    assert!(a.calls(&old).is_empty());
    assert!(a.calls(&format!("{}/eula", base())).is_empty());
}

#[tokio::test]
async fn backup_rename_keeps_the_editor_revision_when_another_editor_saves() {
    use vesta_server_client::management::BackupPointUpdate;

    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-backups-v1"])).await;
    let id = "a".repeat(32);
    let route = format!("{}/backups/{id}/metadata", base());
    let first_tag = "1".repeat(64);
    let second_tag = "2".repeat(64);
    let point = |label: &str| json!({"id": id, "time": "2026-01-01T00:00:00Z", "safety": false, "label": label, "kept": false});
    native(&a, "GET", &route, 200, point("Original"), Some(&first_tag));
    let editor_a = client.backup_point_metadata(&id).await.unwrap();
    let editor_b = client.backup_point_metadata(&id).await.unwrap();
    assert_eq!(editor_a.label.as_deref(), Some("Original"));
    assert_eq!(editor_a.revision, editor_b.revision);

    let rename = |label: &str| BackupPointUpdate {
        label: Some(Some(label.into())),
        kept: None,
    };
    native(
        &a,
        "PATCH",
        &route,
        200,
        point("Editor B"),
        Some(&second_tag),
    );
    client
        .backup_point_update(&id, rename("Editor B"), &editor_b.revision, "edit-b")
        .await
        .unwrap();
    native(&a, "GET", &route, 200, point("Editor B"), Some(&second_tag));
    native(
        &a,
        "PATCH",
        &route,
        412,
        json!({"status": 412, "code": "precondition_failed"}),
        None,
    );
    let error = client
        .backup_point_update(&id, rename("Editor A"), &editor_a.revision, "edit-a")
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::StaleTarget);
    let calls = a.calls(&route);
    assert_eq!(calls.iter().filter(|call| call.method == "GET").count(), 2);
    assert_eq!(
        calls.last().unwrap().if_match.as_deref(),
        Some(format!("{first_tag:?}").as_str())
    );
    assert_eq!(
        client
            .backup_point_metadata(&id)
            .await
            .unwrap()
            .label
            .as_deref(),
        Some("Editor B")
    );
}
