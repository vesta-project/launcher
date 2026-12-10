use super::*;
use vesta_server_client::{
    host::{HostSession, VestaHost},
    host_manage::RolePresetPatch,
    management::{DefaultAccessSettings, RoleCapability, ServerVisibility},
};

pub(super) async fn host_session(a: &Agent) -> Arc<HostSession> {
    let host = VestaHost {
        id: "host-1".into(),
        name: "Host".into(),
        fingerprint: a.fingerprint.clone(),
        endpoints: vec![a.address.clone()],
        device_id: "device-1".into(),
        key_reference: "test".into(),
        account_id: "account-1".into(),
        auth_revision: "1".into(),
    };
    let session = HostSession::new(
        host,
        Arc::new(Ed25519Signer::from_seed([9; 32])),
        Endpoint::host(&a.address).unwrap(),
    );
    session.install(&json!({"hostId":"host-1","deviceId":"device-1","accountId":"account-1","session":"session","expiresAt":"2099-01-01T00:00:00Z"})).await.unwrap();
    session
}

#[tokio::test]
async fn host_metadata_reads_use_native_summary_on_a_cold_client() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let session = host_session(&a).await;
    let server = "11111111-1111-4111-8111-111111111111";
    let endpoint = Endpoint::host(&a.address)
        .unwrap()
        .for_server(server)
        .unwrap();
    let transport = Transport::for_host(endpoint, session.clone()).unwrap();
    let client = Client::for_host(transport, server.into(), session);
    let path = format!("/v1/servers/{server}");
    let retired = [
        format!("{path}/manage/server"),
        format!("{path}/manage/server/status"),
        format!("{path}/manage/session"),
        format!("{path}/status"),
    ];
    for route in &retired {
        a.reply("GET", route, 410, json!({"code":"legacy_endpoint_removed"}));
    }
    a.set(
        "GET",
        &path,
        json!({
            "serverId": server, "name": "Fixture", "role": "viewer", "principalId": "account-1",
            "capabilities": ["public.info"], "lifecycle": "offline", "players": {},
            "gamePort": 25565, "joinAddress": "game.example.test:25565", "backupsConfigured": false
        }),
    );

    let info = client.info().await.unwrap();
    assert_eq!(info.server_id, server);
    assert_eq!(
        info.join_address.as_deref(),
        Some("game.example.test:25565")
    );
    assert_eq!(info.game_port, Some(25565));
    assert_eq!(info.backups_configured, Some(false));
    assert_eq!(client.public_lifecycle().await.unwrap(), "offline");
    assert_eq!(
        client.capabilities(None).await.unwrap().granted,
        ["public.info"]
    );
    assert_eq!(
        client.status(true).await.unwrap_err().code,
        ErrorCode::Forbidden
    );
    assert_eq!(
        client.get("server", true, "").await.unwrap_err().code,
        ErrorCode::Unsupported
    );
    assert!(!a.calls(&path).is_empty());
    for route in &retired {
        assert!(a.calls(route).is_empty(), "{route}");
    }
}

#[tokio::test]
async fn server_default_access_round_trips_and_reports_conflicts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let session = host_session(&a).await;
    // A Host without server-settings-v1 keeps the per-route default-access reads.
    a.set("GET", "/v1/host", json!({"capabilities":[]}));
    let server_id = "11111111-1111-4111-8111-111111111111";
    let endpoint = Endpoint::host(&a.address)
        .unwrap()
        .for_server(server_id)
        .unwrap();
    let transport = Transport::for_host(endpoint, session.clone()).unwrap();
    let client = Client::for_host(transport, server_id.into(), session);
    let path = format!("/v1/servers/{server_id}/manage/default-access");
    let version = "9007199254740993";
    let mut projection = json!({
        "version":version,"default_role_id":"pack-user","visibility":"public",
        "can_manage_visibility":true,"eligible_roles":[{"id":"pack-user","name":"Pack User"}]
    });
    a.set("GET", &path, projection.clone());
    let current = client.default_access().await.unwrap();
    assert_eq!(current.version, version);
    assert_eq!(current.visibility, ServerVisibility::Public);
    assert_eq!(current.default_role_id.as_deref(), Some("pack-user"));
    assert!(current.can_manage_visibility);
    assert_eq!(current.eligible_roles[0].id, "pack-user");
    assert_eq!(current.eligible_roles[0].name, "Pack User");
    assert!(a.calls(&path)[0].body.is_null());

    let settings = DefaultAccessSettings {
        default_role_id: None,
        visibility: ServerVisibility::Private,
    };
    a.reply("PUT", &path, 412, json!({"code":"precondition_failed"}));
    let stale = client
        .set_default_access(&settings, version, "stale")
        .await
        .unwrap_err();
    assert_eq!(
        (stale.code, stale.reason.as_deref()),
        (ErrorCode::StaleTarget, Some("precondition_failed"))
    );

    let fresh = "9007199254740994";
    projection["version"] = json!(fresh);
    a.set("GET", &path, projection.clone());
    let current = client.default_access().await.unwrap();
    assert_eq!(current.version, fresh);
    projection["version"] = json!("9007199254740995");
    projection["default_role_id"] = Value::Null;
    projection["visibility"] = json!("private");
    a.set("PUT", &path, projection);
    let saved = client
        .set_default_access(&settings, &current.version, "clear")
        .await
        .unwrap();
    assert_eq!(saved.default_role_id, None);
    assert_eq!(saved.visibility, ServerVisibility::Private);
    let call = a.calls(&path).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"expected_version":fresh,"default_role_id":null,"visibility":"private"})
    );
    assert!(call.key.is_some());

    a.reply("PUT", &path, 403, json!({"code":"management_forbidden"}));
    let unsafe_settings = DefaultAccessSettings {
        default_role_id: Some("owner".into()),
        visibility: ServerVisibility::Private,
    };
    let denied = client
        .set_default_access(&unsafe_settings, &saved.version, "unsafe")
        .await
        .unwrap_err();
    assert_eq!(
        (denied.code, denied.reason.as_deref()),
        (ErrorCode::Forbidden, Some("management_forbidden"))
    );
}

/// A native `/v1/host/*` reply: bare JSON or a problem.
fn native(a: &Agent, method: &str, route: &str, status: u16, value: Value) {
    a.state
        .lock()
        .unwrap()
        .native
        .insert((method.into(), route.into()), (status, value, None));
}

fn forbidden() -> Value {
    json!({"type":"urn:vesta:problem:management_forbidden","title":"Forbidden","status":403,"code":"management_forbidden","requestId":"r"})
}

#[tokio::test]
async fn host_people_and_memberships_keep_decimal_revisions_in_if_match() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let session = host_session(&a).await;
    let catalog = "/v1/host/roles/capabilities";
    native(
        &a,
        "GET",
        catalog,
        200,
        json!({"items":[
        {"id":"host.view","label":"See the Host","description":"d","group":"Host","layer":"host","delegable":true},
        {"id":"files.read","label":"Read files","description":"d","group":"Files","layer":"server","delegable":true}],"next":null}),
    );
    let entries = session.host_capability_catalog().await.unwrap();
    assert_eq!(entries[0].layer.as_deref(), Some("host"));
    assert_eq!(entries[1].layer.as_deref(), Some("server"));
    assert!(a.calls(catalog)[0].body.is_null());

    let people = "/v1/host/people";
    native(
        &a,
        "GET",
        people,
        200,
        json!({"items":[
        {"accountId":"acc-owner","name":"PlayerOne","role":"primary_owner","capabilities":[]},
        {"accountId":"acc-rae","name":null,"role":null,"capabilities":["host.view"]}],"next":null,"revision":"9007199254740993"}),
    );
    let listed = session.host_people().await.unwrap();
    assert_eq!(listed.version, "9007199254740993");
    assert_eq!(listed.people[0].role.as_deref(), Some("primary_owner"));
    assert_eq!(listed.people[1].name, None);

    let grants = "/v1/host/people/acc-rae/capabilities";
    native(
        &a,
        "PUT",
        grants,
        200,
        json!({"person":{"accountId":"acc-rae","name":null,"role":null,"capabilities":[]},"revision":"9007199254740994"}),
    );
    let saved = session
        .host_person_capabilities("acc-rae", vec![], &listed.version, "grant-1")
        .await
        .unwrap();
    assert!(saved.person.capabilities.is_empty());
    assert_eq!(saved.version, "9007199254740994");
    let call = a.calls(grants).pop().unwrap();
    // The revision rides in If-Match, not in the body.
    assert_eq!(call.body, json!({"capabilities":[]}));
    assert_eq!(call.if_match.as_deref(), Some("\"9007199254740993\""));
    assert_eq!(call.key.as_deref(), Some("grant-1"));

    let memberships = "/v1/host/people/acc-rae/memberships";
    native(
        &a,
        "GET",
        memberships,
        200,
        json!({"items":[
        {"serverId":"srv-1","name":"Lobby","roleId":"moderator","inherited":false},
        {"serverId":"srv-2","name":"Creative","roleId":null,"inherited":false}],"next":null,"revision":"9007199254740994"}),
    );
    let rows = session.host_person_memberships("acc-rae").await.unwrap();
    assert_eq!(rows.version, "9007199254740994");
    assert_eq!(rows.memberships[0].role_id.as_deref(), Some("moderator"));
    assert_eq!(rows.memberships[1].role_id, None);

    let one = "/v1/host/people/acc-rae/memberships/srv-1";
    native(
        &a,
        "PUT",
        one,
        200,
        json!({"serverId":"srv-1","roleId":null,"revision":"9007199254740995"}),
    );
    let cleared = session
        .host_person_membership("acc-rae", "srv-1", None, "9007199254740994", "clear")
        .await
        .unwrap();
    assert_eq!(cleared.role_id, None);
    assert_eq!(cleared.version, "9007199254740995");
    // An explicit null clears the grant; it must not be dropped from the body.
    let call = a.calls(one).pop().unwrap();
    assert_eq!(call.body, json!({"roleId":null}));
    assert_eq!(call.if_match.as_deref(), Some("\"9007199254740994\""));
    session
        .host_person_membership(
            "acc-rae",
            "srv-1",
            Some("viewer"),
            "9007199254740995",
            "set",
        )
        .await
        .unwrap();
    assert_eq!(a.calls(one).pop().unwrap().body["roleId"], "viewer");

    native(&a, "PUT", one, 403, forbidden());
    let error = session
        .host_person_membership("acc-rae", "srv-1", Some("administrator"), "9", "too-high")
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.reason.as_deref()),
        (ErrorCode::Forbidden, Some("management_forbidden"))
    );
    native(
        &a,
        "PUT",
        grants,
        412,
        json!({"type":"urn:vesta:problem:precondition_failed","title":"Precondition Failed","status":412,"code":"precondition_failed","requestId":"r"}),
    );
    let error = session
        .host_person_capabilities("acc-rae", vec!["host.view".into()], "1", "stale")
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::StaleTarget);
    // Ids and revisions are checked before anything is sent.
    assert!(session.host_person_memberships("../x").await.is_err());
    assert!(session
        .host_person_capabilities("acc", vec![], "v1", "k")
        .await
        .is_err());
    // The old management routes are never used.
    assert!(a.calls("/v1/host/manage/people").is_empty());
    assert!(a.calls("/v1/host/manage/capabilities").is_empty());
}

#[tokio::test]
async fn role_presets_round_trip_and_apply_to_a_server() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let session = host_session(&a).await;
    let presets = "/v1/host/roles";
    let preset = json!({"id":"helpers","name":"Helpers","rank":30,"capabilities":[{"capability":"files.read","scope":"*"}],"defaultForNewServers":false,"applicable":true});
    native(
        &a,
        "GET",
        presets,
        200,
        json!({"items":[preset, {"id":"boss","name":"Boss","rank":95,"capabilities":[],"defaultForNewServers":false,"applicable":false}],"next":null,"revision":"20"}),
    );
    let listed = session.role_presets().await.unwrap();
    assert_eq!(listed.version, "20");
    assert!(listed.presets[0].applicable && !listed.presets[1].applicable);

    native(
        &a,
        "POST",
        presets,
        201,
        json!({"role":preset,"revision":"21"}),
    );
    session
        .role_preset_create("srv-1", "helpers", None, "20", "save")
        .await
        .unwrap();
    let call = a.calls(presets).pop().unwrap();
    assert_eq!(call.body, json!({"serverId":"srv-1","roleId":"helpers"}));
    assert_eq!(call.if_match.as_deref(), Some("\"20\""));
    session
        .role_preset_create("srv-1", "helpers", Some(true), "20", "save-default")
        .await
        .unwrap();
    assert_eq!(
        a.calls(presets).pop().unwrap().body["defaultForNewServers"],
        true
    );

    let path = "/v1/host/roles/helpers";
    let mut renamed = preset.clone();
    renamed["name"] = json!("Crew");
    native(
        &a,
        "PATCH",
        path,
        200,
        json!({"role":renamed,"revision":"22"}),
    );
    let patch = RolePresetPatch {
        name: Some("Crew".into()),
        capabilities: Some(vec![RoleCapability {
            capability: "files.read".into(),
            scope: "*".into(),
        }]),
        ..Default::default()
    };
    assert_eq!(
        session
            .role_preset_update("helpers", patch, "21", "rename")
            .await
            .unwrap()
            .preset
            .name,
        "Crew"
    );
    let call = a.calls(path).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"name":"Crew","capabilities":[{"capability":"files.read","scope":"*"}]})
    );
    assert_eq!(call.if_match.as_deref(), Some("\"21\""));
    assert_eq!(
        session
            .role_preset_update("helpers", RolePresetPatch::default(), "21", "empty")
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );

    let apply = "/v1/host/roles/helpers/apply";
    native(
        &a,
        "POST",
        apply,
        200,
        json!({"serverId":"srv-2","serverRole":{"id":"helpers","name":"Crew","rank":30,"builtin":false,"editable":true,"modified":false,"capabilities":[]},"revision":"23"}),
    );
    let applied = session
        .role_preset_apply("helpers", "srv-2", "22", "apply")
        .await
        .unwrap();
    assert_eq!(
        (applied.role.id.as_str(), applied.role.editable),
        ("helpers", Some(true))
    );
    let call = a.calls(apply).pop().unwrap();
    assert_eq!(call.body, json!({"serverId":"srv-2"}));
    assert_eq!(call.if_match.as_deref(), Some("\"22\""));
    native(&a, "POST", apply, 403, forbidden());
    assert_eq!(
        session
            .role_preset_apply("helpers", "srv-2", "23", "nope")
            .await
            .unwrap_err()
            .reason
            .as_deref(),
        Some("management_forbidden")
    );

    native(
        &a,
        "DELETE",
        path,
        200,
        json!({"id":"helpers","revision":"24"}),
    );
    assert_eq!(
        session
            .role_preset_delete("helpers", "23", "delete")
            .await
            .unwrap()
            .id,
        "helpers"
    );
    let call = a.calls(path).pop().unwrap();
    assert_eq!(call.body, Value::Null);
    assert_eq!(call.if_match.as_deref(), Some("\"23\""));
    assert!(a.calls("/v1/host/manage/role-presets").is_empty());
}

#[tokio::test]
async fn server_roles_reset_and_on_off_follow_the_contract() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let roles = "/api/v3/manage/roles";
    a.set("GET", roles, json!({"version":"5","roles":[
        {"id":"moderator","name":"Mods","rank":40,"builtin":true,"editable":true,"modified":true,"capabilities":[]},
        {"id":"owner","name":"Owner","rank":100,"builtin":true,"editable":false,"modified":false,"capabilities":[]}]}));
    let view = a.client.roles_view().await.unwrap();
    assert_eq!(
        (view.roles[0].editable, view.roles[0].modified),
        (Some(true), Some(true))
    );
    assert_eq!(view.roles[1].editable, Some(false));

    let reset = "/api/v3/manage/roles/moderator/reset";
    a.set("POST", reset, json!({"version":"6","role":{"id":"moderator","name":"Moderator","rank":40,"builtin":true,"editable":true,"modified":false,"capabilities":[]}}));
    let outcome = a
        .client
        .role_reset("moderator", "5", "reset")
        .await
        .unwrap();
    assert_eq!(
        (outcome.role.name.as_str(), outcome.role.modified),
        ("Moderator", Some(false))
    );
    assert_eq!(a.calls(reset)[0].body, json!({"expected_version":"5"}));
    a.reply(
        "POST",
        "/api/v3/manage/roles/owner/reset",
        403,
        json!({"code":"management_forbidden"}),
    );
    assert_eq!(
        a.client
            .role_reset("owner", "6", "locked")
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );

    let enabled = "/api/v3/manage/enabled";
    a.set(
        "GET",
        enabled,
        json!({"version":"6","enabled":true,"can_manage":true}),
    );
    let state = a.client.server_enabled().await.unwrap();
    assert!(state.enabled && state.can_manage);
    a.set("PATCH", enabled, json!({"version":"7","enabled":false}));
    let off = a
        .client
        .set_server_enabled(false, "6", "off")
        .await
        .unwrap();
    assert_eq!((off.version.as_str(), off.enabled), ("7", false));
    assert_eq!(
        a.calls(enabled).pop().unwrap().body,
        json!({"expected_version":"6","enabled":false})
    );
    for (status, code, expected) in [
        (409, "backup_job_active", ErrorCode::Conflict),
        (409, "server_disable_pending", ErrorCode::Conflict),
        (503, "worker_unavailable", ErrorCode::ServerBusy),
    ] {
        a.reply("PATCH", enabled, status, json!({"code":code}));
        let error = a
            .client
            .set_server_enabled(false, "7", code)
            .await
            .unwrap_err();
        assert_eq!(
            (error.code, error.reason.as_deref()),
            (expected, Some(code))
        );
    }

    // Older servers leave the new fields out; they read as unknown.
    a.set("GET", roles, json!({"version":"8","roles":[{"id":"viewer","name":"Viewer","rank":20,"builtin":true,"capabilities":[]}]}));
    let old = a.client.roles_view().await.unwrap();
    assert_eq!((old.roles[0].editable, old.roles[0].modified), (None, None));
    a.set("GET", "/api/v3/manage/roles/capabilities", json!({"capabilities":[{"id":"files.read","label":"Read","description":"d","group":"Files","delegable":true}]}));
    assert_eq!(a.client.role_capabilities().await.unwrap()[0].layer, None);
}
