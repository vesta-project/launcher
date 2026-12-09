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

#[tokio::test]
async fn host_people_and_memberships_use_the_envelope_and_decimal_versions() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let session = host_session(&a).await;
    a.set("GET", "/v1/host", json!({"capabilities":[]}));
    let catalog = "/v1/host/manage/capabilities";
    a.set("GET", catalog, json!({"capabilities":[
        {"id":"host.view","label":"See the Host","description":"d","group":"Host","layer":"host","delegable":true},
        {"id":"files.read","label":"Read files","description":"d","group":"Files","layer":"server","delegable":true}]}));
    let entries = session.host_capability_catalog().await.unwrap();
    assert_eq!(entries[0].layer.as_deref(), Some("host"));
    assert_eq!(entries[1].layer.as_deref(), Some("server"));
    assert!(a.calls(catalog)[0].body.is_null());

    let people = "/v1/host/manage/people";
    a.set(
        "GET",
        people,
        json!({"version":"9007199254740993","people":[
        {"account_id":"acc-owner","name":"PlayerOne","role":"primary_owner","capabilities":[]},
        {"account_id":"acc-rae","name":null,"role":null,"capabilities":["host.view"]}]}),
    );
    let listed = session.host_people().await.unwrap();
    assert_eq!(listed.version, "9007199254740993");
    assert_eq!(listed.people[0].role.as_deref(), Some("primary_owner"));
    assert_eq!(listed.people[1].name, None);

    let grants = "/v1/host/manage/people/acc-rae/capabilities";
    a.set("PUT", grants, json!({"version":"9007199254740994","person":{"account_id":"acc-rae","name":null,"role":null,"capabilities":[]}}));
    let saved = session
        .host_person_capabilities("acc-rae", vec![], &listed.version, "grant-1")
        .await
        .unwrap();
    assert!(saved.person.capabilities.is_empty());
    let call = a.calls(grants).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"expected_version":"9007199254740993","capabilities":[]})
    );
    assert_eq!(call.key.as_deref(), Some("grant-1"));

    let memberships = "/v1/host/manage/people/acc-rae/memberships";
    a.set(
        "GET",
        memberships,
        json!({"version":"9007199254740994","memberships":[
        {"server_id":"srv-1","name":"Lobby","role_id":"moderator","inherited":false},
        {"server_id":"srv-2","name":"Creative","role_id":null,"inherited":false}]}),
    );
    let rows = session.host_person_memberships("acc-rae").await.unwrap();
    assert_eq!(rows.memberships[0].role_id.as_deref(), Some("moderator"));
    assert_eq!(rows.memberships[1].role_id, None);

    let one = "/v1/host/manage/people/acc-rae/memberships/srv-1";
    a.set(
        "PUT",
        one,
        json!({"version":"9007199254740995","server_id":"srv-1","role_id":null}),
    );
    let cleared = session
        .host_person_membership("acc-rae", "srv-1", None, "9007199254740994", "clear")
        .await
        .unwrap();
    assert_eq!(cleared.role_id, None);
    // An explicit null clears the grant; it must not be dropped from the body.
    assert_eq!(
        a.calls(one).pop().unwrap().body,
        json!({"expected_version":"9007199254740994","role_id":null})
    );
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
    assert_eq!(a.calls(one).pop().unwrap().body["role_id"], "viewer");

    a.reply("PUT", one, 403, json!({"code":"management_forbidden"}));
    let error = session
        .host_person_membership("acc-rae", "srv-1", Some("administrator"), "9", "too-high")
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.reason.as_deref()),
        (ErrorCode::Forbidden, Some("management_forbidden"))
    );
    a.reply("PUT", grants, 412, json!({"code":"precondition_failed"}));
    let error = session
        .host_person_capabilities("acc-rae", vec!["host.view".into()], "1", "stale")
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::StaleTarget);
    // Ids and versions are checked before anything is sent.
    assert!(session.host_person_memberships("../x").await.is_err());
    assert!(session
        .host_person_capabilities("acc", vec![], "v1", "k")
        .await
        .is_err());
}

#[tokio::test]
async fn role_presets_round_trip_and_apply_to_a_server() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let session = host_session(&a).await;
    a.set("GET", "/v1/host", json!({"capabilities":[]}));
    let presets = "/v1/host/manage/role-presets";
    let preset = json!({"id":"helpers","name":"Helpers","rank":30,"capabilities":[{"capability":"files.read","scope":"*"}],"default_for_new_servers":false,"applicable":true});
    a.set("GET", presets, json!({"version":"20","presets":[preset, {"id":"boss","name":"Boss","rank":95,"capabilities":[],"default_for_new_servers":false,"applicable":false}]}));
    let listed = session.role_presets().await.unwrap();
    assert!(listed.presets[0].applicable && !listed.presets[1].applicable);

    a.set("POST", presets, json!({"version":"21","preset":preset}));
    session
        .role_preset_create("srv-1", "helpers", None, "20", "save")
        .await
        .unwrap();
    assert_eq!(
        a.calls(presets).pop().unwrap().body,
        json!({"expected_version":"20","server_id":"srv-1","role_id":"helpers"})
    );
    session
        .role_preset_create("srv-1", "helpers", Some(true), "20", "save-default")
        .await
        .unwrap();
    assert_eq!(
        a.calls(presets).pop().unwrap().body["default_for_new_servers"],
        true
    );

    let path = "/v1/host/manage/role-presets/helpers";
    let mut renamed = preset.clone();
    renamed["name"] = json!("Crew");
    a.set("PATCH", path, json!({"version":"22","preset":renamed}));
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
    assert_eq!(
        a.calls(path).pop().unwrap().body,
        json!({"expected_version":"21","name":"Crew","capabilities":[{"capability":"files.read","scope":"*"}]})
    );
    assert_eq!(
        session
            .role_preset_update("helpers", RolePresetPatch::default(), "21", "empty")
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );

    let apply = "/v1/host/manage/role-presets/helpers/apply";
    a.set("POST", apply, json!({"version":"23","role":{"id":"helpers","name":"Crew","rank":30,"builtin":false,"editable":true,"modified":false,"capabilities":[]}}));
    let applied = session
        .role_preset_apply("helpers", "srv-2", "22", "apply")
        .await
        .unwrap();
    assert_eq!(
        (applied.role.id.as_str(), applied.role.editable),
        ("helpers", Some(true))
    );
    assert_eq!(
        a.calls(apply).pop().unwrap().body,
        json!({"expected_version":"22","server_id":"srv-2"})
    );
    a.reply("POST", apply, 403, json!({"code":"management_forbidden"}));
    assert_eq!(
        session
            .role_preset_apply("helpers", "srv-2", "23", "nope")
            .await
            .unwrap_err()
            .reason
            .as_deref(),
        Some("management_forbidden")
    );

    a.set("DELETE", path, json!({"version":"24","id":"helpers"}));
    assert_eq!(
        session
            .role_preset_delete("helpers", "23", "delete")
            .await
            .unwrap()
            .id,
        "helpers"
    );
    assert_eq!(
        a.calls(path).pop().unwrap().body,
        json!({"expected_version":"23"})
    );
}

/// `host-people-v1`: the same calls on `/v1/host/people` and `/v1/host/roles`, bare
/// replies, and the revision in `If-Match` rather than the body.
#[tokio::test]
async fn host_people_and_roles_use_the_v1_paths_and_if_match_when_advertised() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let session = host_session(&a).await;
    a.set(
        "GET",
        "/v1/host",
        json!({"capabilities":["host-people-v1"]}),
    );
    let native = |method: &str, route: &str, status: u16, value: Value| {
        a.state
            .lock()
            .unwrap()
            .native
            .insert((method.into(), route.into()), (status, value, None));
    };
    native(
        "GET",
        "/v1/host/roles/capabilities",
        200,
        json!({"items":[
        {"id":"host.view","label":"See the Host","description":"d","group":"Host","layer":"host","delegable":true}],"next":null}),
    );
    let catalog = session.host_capability_catalog().await.unwrap();
    assert_eq!(catalog[0].layer.as_deref(), Some("host"));
    native(
        "GET",
        "/v1/host/people",
        200,
        json!({"items":[
        {"accountId":"acc-rae","name":null,"role":null,"capabilities":["host.view"]}],"next":null,"revision":"41"}),
    );
    let people = session.host_people().await.unwrap();
    assert_eq!(
        (
            people.version.as_str(),
            people.people[0].account_id.as_str()
        ),
        ("41", "acc-rae")
    );

    let grants = "/v1/host/people/acc-rae/capabilities";
    native(
        "PUT",
        grants,
        200,
        json!({"person":{"accountId":"acc-rae","name":null,"role":null,"capabilities":[]},"revision":"42"}),
    );
    let saved = session
        .host_person_capabilities("acc-rae", vec![], "41", "grant-1")
        .await
        .unwrap();
    assert_eq!(saved.version, "42");
    let call = a.calls(grants).pop().unwrap();
    assert_eq!(call.body, json!({"capabilities":[]}));
    assert_eq!(
        (call.if_match.as_deref(), call.key.as_deref()),
        (Some("\"41\""), Some("grant-1"))
    );

    native(
        "GET",
        "/v1/host/people/acc-rae/memberships",
        200,
        json!({"items":[
        {"serverId":"srv-1","name":"Lobby","roleId":null,"inherited":false}],"next":null,"revision":"42"}),
    );
    let rows = session.host_person_memberships("acc-rae").await.unwrap();
    assert_eq!(
        (
            rows.version.as_str(),
            rows.memberships[0].role_id.as_deref()
        ),
        ("42", None)
    );
    let one = "/v1/host/people/acc-rae/memberships/srv-1";
    native(
        "PUT",
        one,
        200,
        json!({"serverId":"srv-1","roleId":null,"revision":"43"}),
    );
    let cleared = session
        .host_person_membership("acc-rae", "srv-1", None, "42", "clear")
        .await
        .unwrap();
    assert_eq!((cleared.version.as_str(), cleared.role_id), ("43", None));
    // An explicit null clears the grant.
    assert_eq!(a.calls(one).pop().unwrap().body, json!({"roleId":null}));

    let preset = json!({"id":"helpers","name":"Helpers","rank":30,"capabilities":[],"defaultForNewServers":false,"applicable":true});
    native(
        "GET",
        "/v1/host/roles",
        200,
        json!({"items":[preset],"next":null,"revision":"43"}),
    );
    assert_eq!(
        session.role_presets().await.unwrap().presets[0].id,
        "helpers"
    );
    native(
        "POST",
        "/v1/host/roles",
        201,
        json!({"role":preset,"revision":"44"}),
    );
    let made = session
        .role_preset_create("srv-1", "helpers", Some(true), "43", "save")
        .await
        .unwrap();
    assert_eq!(
        (made.version.as_str(), made.preset.id.as_str()),
        ("44", "helpers")
    );
    let call = a.calls("/v1/host/roles").pop().unwrap();
    assert_eq!(
        call.body,
        json!({"serverId":"srv-1","roleId":"helpers","defaultForNewServers":true})
    );
    assert_eq!(call.if_match.as_deref(), Some("\"43\""));
    let path = "/v1/host/roles/helpers";
    native("PATCH", path, 200, json!({"role":preset,"revision":"45"}));
    let patch = RolePresetPatch {
        name: Some("Crew".into()),
        ..Default::default()
    };
    session
        .role_preset_update("helpers", patch, "44", "rename")
        .await
        .unwrap();
    assert_eq!(a.calls(path).pop().unwrap().body, json!({"name":"Crew"}));
    native(
        "POST",
        "/v1/host/roles/helpers/apply",
        200,
        json!({"serverId":"srv-2","serverRole":{"id":"helpers","name":"Crew","rank":30,"builtin":false,"editable":true,"modified":false,"capabilities":[]},"revision":"46"}),
    );
    let applied = session
        .role_preset_apply("helpers", "srv-2", "45", "apply")
        .await
        .unwrap();
    assert_eq!(
        (applied.version.as_str(), applied.role.id.as_str()),
        ("46", "helpers")
    );
    native("DELETE", path, 200, json!({"id":"helpers","revision":"47"}));
    let deleted = session
        .role_preset_delete("helpers", "46", "delete")
        .await
        .unwrap();
    assert_eq!(
        (deleted.version.as_str(), deleted.id.as_str()),
        ("47", "helpers")
    );
    let call = a.calls(path).pop().unwrap();
    assert_eq!(
        (call.method.as_str(), call.body.clone()),
        ("DELETE", Value::Null)
    );
    assert_eq!(call.if_match.as_deref(), Some("\"46\""));
    // A stale revision is a problem the pages already handle.
    native(
        "PUT",
        grants,
        412,
        json!({"type":"urn:vesta:problem:precondition_failed","title":"Precondition Failed","status":412,"code":"precondition_failed","requestId":"r","currentRevision":"47"}),
    );
    let error = session
        .host_person_capabilities("acc-rae", vec![], "41", "stale")
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.reason.as_deref()),
        (ErrorCode::StaleTarget, Some("precondition_failed"))
    );
    // The old management routes are not used.
    assert!(a.calls("/v1/host/manage/people").is_empty());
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
