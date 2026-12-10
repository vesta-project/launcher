use super::host_access_tests::host_session;
use super::*;
use vesta_server_client::{
    management::RolePatch,
    metrics::MetricsHistoryRequest,
    model::{ModerationAction, ModerationResult, OperatorEntry, PlayersView},
};

const SERVER: &str = "55555555-5555-4555-8555-555555555555";
const GENERATION: &str = "0123456789abcdef0123456789abcdef";
const MEMBER: &str = "66666666-6666-4666-8666-666666666666";
const CHANGE: &str = "77777777-7777-4777-8777-777777777777";
const SHA: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

fn native(a: &Agent, method: &str, route: &str, status: u16, value: Value) {
    a.state
        .lock()
        .unwrap()
        .native
        .insert((method.into(), route.into()), (status, value, None));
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
fn accepted(id: &str, kind: &str) -> Value {
    json!({"operationId": id, "kind": kind, "state": "queued", "progressPercent": null,
        "cancelRequested": false, "createdAtMs": 1, "updatedAtMs": 1, "finishedAtMs": null,
        "links": {"self": format!("{}/operations/{id}", base())}})
}
/// No call went to the old routes this slice moves.
fn none_legacy(a: &Agent) {
    let calls = a.state.lock().unwrap().calls.clone();
    assert!(
        calls.iter().all(|c| ![
            "/manage/players",
            "/manage/console",
            "/manage/metrics",
            "/manage/users",
            "/manage/roles",
            "/manage/invitations",
            "/manage/devices",
        ]
        .iter()
        .any(|old| c.route.contains(old))),
        "{calls:?}"
    );
}
fn role(id: &str) -> Value {
    json!({"id": id, "name": "Viewer", "rank": 20, "builtin": true, "editable": true,
        "modified": false, "capabilities": [{"capability": "players.view", "scope": "*"}]})
}
fn member_row() -> Value {
    json!({"id": MEMBER, "displayName": "Alex", "minecraftAccounts": [{"uuid": MEMBER, "name": "Alex"}],
        "roles": [{"role": role("viewer"), "expiresAtMs": null}], "overrides": [], "rank": 20,
        "deviceCount": 1, "machineOwner": false})
}

/// Players and the three lists read native routes; every moderation change
/// is one request on its list or player, and an operator grant needs no
/// confirmation step.
#[tokio::test]
async fn players_and_moderation_use_native_routes_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-players-v1"])).await;
    let base = base();
    native(
        &a,
        "GET",
        &format!("{base}/players"),
        200,
        json!({"known": true, "generation": GENERATION, "revision": "3", "playerCount": 1,
            "items": [{"name": "Steve"}], "next": null}),
    );
    match client.players().await.unwrap() {
        PlayersView::Known {
            player_count,
            names,
            revision,
            ..
        } => assert_eq!(
            (player_count, names, revision.as_deref()),
            (1, vec!["Steve".to_owned()], Some("3"))
        ),
        other => panic!("{other:?}"),
    }
    native(
        &a,
        "GET",
        &format!("{base}/ops"),
        200,
        json!({"items": [{"name": "Steve", "uuid": MEMBER, "level": 4, "bypassesPlayerLimit": false}], "next": null}),
    );
    let ops: Vec<OperatorEntry> = client.player_list("ops").await.unwrap();
    assert_eq!((ops[0].name.as_str(), ops[0].level), ("Steve", 4));

    // Operator grant: one PUT, an operation straight away.
    let op = format!("{base}/ops/Steve");
    native(&a, "PUT", &op, 202, accepted("op-1", "players.moderate"));
    let result = client
        .moderate(
            ModerationAction::Op {
                player: "Steve".into(),
            },
            GENERATION,
            "op-steve",
        )
        .await
        .unwrap();
    assert!(matches!(result, ModerationResult::Operation { .. }));
    let call = a.calls(&op).pop().unwrap();
    assert_eq!(
        (call.method.as_str(), &call.body),
        ("PUT", &json!({"expectedGeneration": GENERATION}))
    );
    assert!(call.key.is_some());

    // Kick names its reason; a pardon is DELETE on the ban.
    let kick = format!("{base}/players/Steve/kick");
    native(&a, "POST", &kick, 202, accepted("op-2", "players.moderate"));
    client
        .moderate(
            ModerationAction::Kick {
                player: "Steve".into(),
                reason: Some("Back soon".into()),
            },
            GENERATION,
            "kick-steve",
        )
        .await
        .unwrap();
    assert_eq!(
        a.calls(&kick).pop().unwrap().body,
        json!({"expectedGeneration": GENERATION, "reason": "Back soon"})
    );
    let ban = format!("{base}/bans/Griefer");
    native(&a, "PUT", &ban, 202, accepted("op-3", "players.moderate"));
    client
        .moderate(
            ModerationAction::Ban {
                player: "Griefer".into(),
                reason: None,
                duration_seconds: Some(3600),
            },
            GENERATION,
            "ban-griefer",
        )
        .await
        .unwrap();
    assert_eq!(
        a.calls(&ban).pop().unwrap().body,
        json!({"expectedGeneration": GENERATION, "durationSeconds": 3600})
    );
    native(
        &a,
        "DELETE",
        &ban,
        202,
        accepted("op-4", "players.moderate"),
    );
    client
        .moderate(
            ModerationAction::Pardon {
                player: "Griefer".into(),
            },
            GENERATION,
            "pardon-griefer",
        )
        .await
        .unwrap();
    assert_eq!(a.calls(&ban).pop().unwrap().method, "DELETE");
    // A run that has ended is a stale target.
    native(
        &a,
        "POST",
        &format!("{base}/players/Steve/kill"),
        412,
        json!({"status": 412, "code": "precondition_failed"}),
    );
    assert_eq!(
        client
            .moderate(
                ModerationAction::Kill {
                    player: "Steve".into()
                },
                GENERATION,
                "kill-steve",
            )
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );
    // Whitelist changes go through their own routes, never as a command.
    let before = a.state.lock().unwrap().calls.len();
    assert_eq!(
        client
            .moderate(
                ModerationAction::WhitelistAdd {
                    player: "Steve".into()
                },
                GENERATION,
                "whitelist-steve",
            )
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(a.state.lock().unwrap().calls.len(), before);
    none_legacy(&a);
}

/// The whitelist's precondition picks the game state: `If-Match` on the
/// file while stopped, the run's generation while it runs.
#[tokio::test]
async fn whitelist_changes_name_their_precondition_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-players-v1"])).await;
    let base = base();
    let whitelist = format!("{base}/whitelist");
    native(
        &a,
        "GET",
        &whitelist,
        200,
        json!({"items": [], "next": null, "revision": "absent", "enforced": false, "settingsRevision": SHA}),
    );
    let snapshot = client.offline_whitelist().await.unwrap();
    assert!(snapshot.items.is_empty() && snapshot.sha256.is_none());
    let steve = format!("{whitelist}/Steve");
    native(
        &a,
        "PUT",
        &steve,
        200,
        json!({"items": [{"name": "Steve", "uuid": MEMBER}], "next": null, "revision": SHA,
            "enforced": false, "settingsRevision": SHA}),
    );
    let revision = client
        .offline_whitelist_update("Steve", true, None, "allow-steve")
        .await
        .unwrap();
    assert_eq!(revision, SHA);
    let call = a.calls(&steve).pop().unwrap();
    assert_eq!(
        (call.if_match.as_deref(), &call.body),
        (Some("\"absent\""), &Value::Null)
    );
    native(
        &a,
        "DELETE",
        &steve,
        412,
        json!({"status": 412, "code": "precondition_failed", "currentRevision": SHA}),
    );
    assert_eq!(
        client
            .offline_whitelist_update("Steve", false, Some(SHA), "remove-steve")
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );
    assert_eq!(
        a.calls(&steve).pop().unwrap().if_match.as_deref(),
        Some(format!("\"{SHA}\"").as_str())
    );

    // While the game runs: kept for the run, followed by its change id.
    let alex = format!("{whitelist}/Alex");
    native(
        &a,
        "PUT",
        &alex,
        202,
        json!({"changeId": CHANGE, "status": "queued", "player": "Alex",
            "links": {"self": format!("{whitelist}/changes?ids={CHANGE}")}}),
    );
    let change = client
        .startup_whitelist_update("Alex", true, GENERATION, "allow-alex")
        .await
        .unwrap();
    assert_eq!(change, CHANGE);
    let call = a.calls(&alex).pop().unwrap();
    assert_eq!(call.body, json!({"expectedGeneration": GENERATION}));
    assert!(call.key.is_some() && call.if_match.is_none());
    native(
        &a,
        "GET",
        &format!("{whitelist}/changes?ids={CHANGE}"),
        200,
        json!({"items": [{"id": CHANGE, "status": "applied", "player": "Alex"}], "next": null}),
    );
    let receipts = client
        .startup_whitelist_receipts(&[CHANGE.to_owned()])
        .await
        .unwrap();
    assert_eq!(receipts[0].status, "applied");

    // Someone who may not edit the file gets no revision to edit it with.
    native(
        &a,
        "GET",
        &whitelist,
        200,
        json!({"items": [], "next": null, "revision": null, "enforced": null, "settingsRevision": null}),
    );
    assert_eq!(
        client.offline_whitelist().await.unwrap_err().code,
        ErrorCode::Forbidden
    );
    none_legacy(&a);
}

/// Console pages map their cursors; a command is one native request.
/// Metrics history asks by step, and the current sample comes from the
/// server summary.
#[tokio::test]
async fn console_and_metrics_use_native_routes_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-console-v1", "server-metrics-v1"])).await;
    let base = base();
    native(
        &a,
        "GET",
        &format!("{base}/console?limit=50"),
        200,
        json!({"items": [], "next": "c.older", "forwardCursor": "c.newer", "latestCursor": "c.latest"}),
    );
    let page = client.console_page(None, 50).await.unwrap();
    assert_eq!(
        (
            page.previous_cursor.as_deref(),
            page.next_cursor.as_deref(),
            page.latest_cursor.as_str()
        ),
        (Some("c.older"), Some("c.newer"), "c.latest")
    );
    native(
        &a,
        "GET",
        &format!("{base}/console?limit=20&before=c.older"),
        200,
        json!({"items": [], "next": null, "forwardCursor": null, "latestCursor": "c.latest"}),
    );
    let older = client.console_history("c.older", 20).await.unwrap();
    assert!(older.previous_cursor.is_none());
    let console = format!("{base}/console");
    native(
        &a,
        "POST",
        &console,
        202,
        accepted("op-9", "console.command"),
    );
    client
        .console_send("say hello", GENERATION, "say-hello")
        .await
        .unwrap();
    let call = a.calls(&console).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"command": "say hello", "expectedGeneration": GENERATION})
    );
    assert!(call.key.is_some());

    // 15 minutes of raw samples, about 91 points: a 10-second step.
    native(
        &a,
        "GET",
        &format!("{base}/metrics?series=tps&from=0&to=900000&step=10000"),
        200,
        json!({"timestamps": [10000], "series": {"tps": {"avg": [20.0], "min": [20.0], "max": [20.0],
            "knownCount": [1], "unknownCount": [0]}}, "gaps": [false], "tickSource": [null],
            "resolution": "raw", "bucketMillis": 10000, "cursor": "7", "retentionGap": false}),
    );
    let history = client
        .metrics_history(MetricsHistoryRequest {
            series: vec!["tps".into()],
            from: 0,
            to: 900_000,
            resolution: "raw".into(),
            max_points: 91,
            after: None,
        })
        .await
        .unwrap();
    assert_eq!(
        (history.cursor.as_str(), history.timestamps.len()),
        ("7", 1)
    );
    native(
        &a,
        "GET",
        &base,
        200,
        json!({"metrics": {"sample": {"sampledAtMs": 42, "generation": GENERATION, "phase": "running",
            "readiness": "ready", "values": {"tps": 19.5}, "unknown": [], "tickSource": null},
            "revision": "7", "lastAtMs": 42}}),
    );
    let now = client.metrics_now().await.unwrap();
    assert_eq!(now["timestamps"], json!([42]));
    assert_eq!(now["series"]["tps"]["avg"], json!([19.5]));
    none_legacy(&a);
}

/// Members, roles and invitations move paths; every change sends the Host
/// revision in `If-Match` instead of `expected_version`.
#[tokio::test]
async fn members_roles_and_invitations_use_native_routes_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-members-v1"])).await;
    let base = base();
    native(
        &a,
        "GET",
        &format!("{base}/members?limit=100&cursor=m0"),
        200,
        json!({"items": [member_row()], "next": null, "revision": "12"}),
    );
    let page = client.users(0).await.unwrap();
    assert_eq!(
        (page.users[0].version.as_str(), page.next_offset),
        ("12", None)
    );
    let grant = format!("{base}/members/{MEMBER}/roles");
    let mut row = member_row();
    row["revision"] = json!("13");
    native(&a, "PUT", &grant, 200, row);
    let user = client
        .user_roles(
            MEMBER,
            json!({"add": ["viewer"], "remove": [], "expected_version": "12"}),
            "grant-viewer",
        )
        .await
        .unwrap();
    assert_eq!(user.version, "13");
    let call = a.calls(&grant).pop().unwrap();
    assert_eq!(
        (call.if_match.as_deref(), &call.body),
        (Some("\"12\""), &json!({"add": ["viewer"], "remove": []}))
    );
    native(
        &a,
        "PUT",
        &grant,
        412,
        json!({"status": 412, "code": "precondition_failed", "currentRevision": "14"}),
    );
    assert_eq!(
        client
            .user_roles(
                MEMBER,
                json!({"add": [], "remove": ["viewer"], "expected_version": "13"}),
                "take-viewer",
            )
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );

    native(
        &a,
        "GET",
        &format!("{base}/roles"),
        200,
        json!({"items": [role("viewer")], "next": null, "revision": "14"}),
    );
    let roles = client.roles_view().await.unwrap();
    assert_eq!((roles.version.as_str(), roles.roles.len()), ("14", 1));
    let viewer = format!("{base}/roles/viewer");
    native(
        &a,
        "PATCH",
        &viewer,
        200,
        json!({"role": role("viewer"), "revision": "15"}),
    );
    let outcome = client
        .role_update(
            "viewer",
            RolePatch {
                name: Some("Watcher".into()),
                rank: None,
                capabilities: None,
            },
            "14",
            "rename-viewer",
        )
        .await
        .unwrap();
    assert_eq!(outcome.version, "15");
    let call = a.calls(&viewer).pop().unwrap();
    assert_eq!(
        (call.if_match.as_deref(), &call.body),
        (Some("\"14\""), &json!({"name": "Watcher"}))
    );
    let custom = format!("{base}/roles/{MEMBER}");
    native(
        &a,
        "DELETE",
        &custom,
        200,
        json!({"id": MEMBER, "revision": "16"}),
    );
    let deleted = client
        .role_delete(MEMBER, "15", "delete-role")
        .await
        .unwrap();
    assert_eq!(
        (deleted.version.as_str(), deleted.id.as_str()),
        ("16", MEMBER)
    );
    // A revision that isn't one never leaves the launcher.
    let before = a.calls(&custom).len();
    assert_eq!(
        client
            .role_delete(MEMBER, "x", "delete-role-2")
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(a.calls(&custom).len(), before);

    let invitations = format!("{base}/invitations");
    native(
        &a,
        "GET",
        &invitations,
        200,
        json!({"items": [{"id": CHANGE, "role": {"id": "viewer", "name": "Viewer", "rank": 20},
            "createdAtMs": 1, "expiresAtMs": 2, "createdBy": {"displayName": "Owner"}}], "next": null}),
    );
    let listed = client.invitations().await.unwrap();
    assert_eq!(listed[0].created_by.as_deref(), Some("Owner"));
    native(
        &a,
        "POST",
        &invitations,
        201,
        json!({"id": CHANGE, "inviteId": CHANGE, "code": "vesta-invite", "invite": "vesta-invite",
            "pairingLink": "vesta-invite", "role": "viewer", "expiresAtMs": 2}),
    );
    let issued = client
        .invitation_create("viewer", 60, "invite-viewer")
        .await
        .unwrap();
    assert_eq!(issued.code, "vesta-invite");
    assert_eq!(
        a.calls(&invitations).pop().unwrap().body,
        json!({"role": "viewer", "expiresMinutes": 60})
    );
    let revoke = format!("{invitations}/{CHANGE}");
    native(&a, "DELETE", &revoke, 204, Value::Null);
    client
        .invitation_revoke(CHANGE, "revoke-invite")
        .await
        .unwrap();
    native(
        &a,
        "GET",
        &format!("{base}/devices"),
        404,
        json!({"status": 404, "code": "not_supported"}),
    );
    assert_eq!(
        client.devices().await.unwrap_err().code,
        ErrorCode::Unsupported
    );
    none_legacy(&a);
}
