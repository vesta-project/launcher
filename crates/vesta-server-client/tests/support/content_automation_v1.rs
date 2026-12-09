use super::host_access_tests::host_session;
use super::*;
use vesta_server_client::{
    automation::{WorkflowDraft, WorkflowTrigger},
    content::{ContentInstall, ContentKind, ContentMutation},
};

const SERVER: &str = "55555555-5555-4555-8555-555555555555";
const CHANGE: &str = "77777777-7777-4777-8777-777777777777";
const PLAN: &str = "0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f";
const SHA: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const DIGEST: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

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
/// No call went to the old routes this slice moves.
fn none_legacy(a: &Agent) {
    let calls = a.state.lock().unwrap().calls.clone();
    assert!(
        calls.iter().all(|c| ![
            "/manage/content",
            "/manage/automation",
            "/manage/notifications",
        ]
        .iter()
        .any(|old| c.route.contains(old))),
        "{calls:?}"
    );
}
fn item(path: &str, pending: Option<&str>) -> Value {
    json!({"itemId": path.replace('/', "%2F"), "kind": "mod", "path": path,
        "filename": path.rsplit('/').next(), "size": "12", "enabled": true, "sha256": SHA,
        "provider": null, "displayProvider": null, "declared": null, "modpackOwned": false,
        "pending": pending, "pendingOperationId": pending.map(|_| format!("content-{CHANGE}")),
        "pendingError": null})
}
fn content_op(kind: &str, state: &str, result: Value) -> Value {
    json!({"operationId": format!("content-{CHANGE}"), "kind": kind, "state": state,
        "progressPercent": null, "cancelRequested": false, "cancellable": state == "queued",
        "createdAtMs": null, "updatedAtMs": null, "finishedAtMs": null,
        "actor": {"principalId": "owner"},
        "summary": {"itemId": "mods%2Fa.jar", "path": "mods/a.jar", "contentKind": "mod", "provider": null},
        "outcome": null, "result": result,
        "links": {"self": format!("{}/operations/content-{CHANGE}", base())}})
}
fn capabilities() -> Value {
    json!({"list": true, "install": true, "update": true, "remove": true, "toggle": true,
        "cancel": true, "datapackToggleOffline": true, "datapackToggleRunning": false,
        "modsSupported": true, "pluginsSupported": false})
}

/// Content reads every native page; changes send the item's hash in
/// `If-Match`; an update is planned and applied with its digest in one
/// call; a removal answers the trash entry its Undo restores.
#[tokio::test]
async fn content_uses_native_routes_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-content-v1"])).await;
    let base = base();
    let first = format!("{base}/content?view=full&limit=500");
    native(
        &a,
        "GET",
        &first,
        200,
        json!({"items": [item("mods/a.jar", None)], "next": "s.v1-content.1.ab",
            "minecraftVersion": "1.21.4", "software": "fabric", "deferredWrites": 0,
            "needsRestart": false, "truncated": false, "capabilities": capabilities()}),
    );
    native(
        &a,
        "GET",
        &format!("{first}&cursor=s.v1-content.1.ab"),
        200,
        json!({"items": [item("mods/b.jar", Some("remove"))], "next": null,
            "minecraftVersion": "1.21.4", "software": "fabric", "deferredWrites": 1,
            "needsRestart": true, "truncated": false, "capabilities": capabilities()}),
    );
    let inventory = client.content_inventory().await.unwrap();
    assert_eq!(inventory.items.len(), 2);
    assert_eq!(inventory.items[1].pending_id.as_deref(), Some(CHANGE));
    assert_eq!(inventory.items[0].size, "12");
    assert!(inventory.needs_restart);

    // Disable: one PATCH on the item, its hash in If-Match.
    let item_route = format!("{base}/content/mods%2Fa.jar");
    native(
        &a,
        "PATCH",
        &item_route,
        200,
        content_op(
            "content.disable",
            "succeeded",
            json!({"itemId": "mods%2Fa.jar.disabled"}),
        ),
    );
    let disabled = client
        .content_mutate(
            ContentMutation {
                action: "disable".into(),
                kind: ContentKind::Mod,
                path: "mods/a.jar".into(),
                expected_sha256: SHA.into(),
            },
            "content-disable-a",
        )
        .await
        .unwrap();
    assert_eq!(
        (disabled.state.as_str(), disabled.id.as_str()),
        ("applied", CHANGE)
    );
    let call = a.calls(&item_route).pop().unwrap();
    assert_eq!(call.body, json!({"enabled": false}));
    assert_eq!(
        call.if_match.as_deref(),
        Some(format!("\"{SHA}\"").as_str())
    );
    assert!(call.key.is_some());

    // Remove: the trash entry is the Undo.
    native(
        &a,
        "DELETE",
        &item_route,
        200,
        content_op(
            "content.remove",
            "succeeded",
            json!({"itemId": "mods%2Fa.jar", "trashId": "t1", "trashPath": null}),
        ),
    );
    let removed = client
        .content_mutate(
            ContentMutation {
                action: "remove".into(),
                kind: ContentKind::Mod,
                path: "mods/a.jar".into(),
                expected_sha256: SHA.into(),
            },
            "content-remove-a",
        )
        .await
        .unwrap();
    assert_eq!(removed.trash_id.as_deref(), Some("t1"));
    let call = a.calls(&item_route).pop().unwrap();
    assert_eq!(call.method, "DELETE");
    assert!(call.key.is_some() && call.if_match.is_some());

    // Update: planned, then applied with the plan's digest.
    let plans = format!("{base}/content/plans");
    let apply = format!("{plans}/{PLAN}/apply");
    native(
        &a,
        "POST",
        &plans,
        201,
        json!({"planId": PLAN, "digest": DIGEST, "expiresAt": 1, "changes": []}),
    );
    native(
        &a,
        "POST",
        &apply,
        202,
        json!({"planId": PLAN, "operations": [content_op("content.update", "queued", Value::Null)]}),
    );
    let updated = client
        .content_install(
            ContentInstall {
                kind: ContentKind::Mod,
                provider: "modrinth".into(),
                project_id: "p".into(),
                version_id: "v2".into(),
                path: Some("mods/a.jar".into()),
                expected_sha256: Some(SHA.into()),
            },
            "content-update-a",
        )
        .await
        .unwrap();
    assert_eq!(
        (updated.state.as_str(), updated.pending.as_deref()),
        ("pending", Some("update"))
    );
    assert_eq!(
        a.calls(&plans)[0].body,
        json!({"updates": [{"itemId": "mods%2Fa.jar", "sha256": SHA, "provider": "modrinth",
            "projectId": "p", "versionId": "v2"}]})
    );
    assert_eq!(
        a.calls(&apply)[0].if_match.as_deref(),
        Some(format!("\"{DIGEST}\"").as_str())
    );

    // Install, cancel and identify.
    let content = format!("{base}/content");
    native(
        &a,
        "POST",
        &content,
        202,
        content_op("content.install", "queued", Value::Null),
    );
    let installed = client
        .content_install(
            ContentInstall {
                kind: ContentKind::Mod,
                provider: "modrinth".into(),
                project_id: "p".into(),
                version_id: "v1".into(),
                path: None,
                expected_sha256: None,
            },
            "content-install-p",
        )
        .await
        .unwrap();
    assert_eq!(installed.pending.as_deref(), Some("install"));
    let call = a.calls(&content).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"kind": "mod", "provider": "modrinth", "projectId": "p", "versionId": "v1"})
    );
    assert!(call.key.is_some());
    let cancel = format!("{base}/operations/content-{CHANGE}/cancel");
    native(
        &a,
        "POST",
        &cancel,
        200,
        content_op("content.install", "cancelled", Value::Null),
    );
    let cancelled = client
        .content_cancel(CHANGE.into(), "content-cancel")
        .await
        .unwrap();
    assert_eq!(cancelled.state, "cancelled");
    let identify = format!("{item_route}/identify");
    native(
        &a,
        "POST",
        &identify,
        200,
        json!({"itemId": "mods%2Fa.jar", "provider": {"provider": "modrinth", "projectId": "p", "versionId": "v1"}}),
    );
    let found = client
        .content_identify("mods/a.jar".into(), "content-identify")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.project_id, "p");
    none_legacy(&a);
}

fn definition() -> Value {
    json!({"trigger": {"kind": "manual"}, "missedPolicy": {"kind": "skip_and_notify"},
        "steps": [{"id": "one", "action": {"kind": "script_preset", "preset": "safe", "params": {"some_key": "literal"}},
            "timeoutSecs": 60, "retries": {"maxRetries": 0, "backoffSecs": 0},
            "onSuccess": {"kind": "end"}, "onFailure": {"kind": "fail"}}]})
}
fn automation(id: &str, revision: u64) -> Value {
    json!({"automationId": id, "name": "Greeter", "enabled": true,
        "executionPrincipalId": "owner", "trigger": {"kind": "manual"},
        "createdAtMs": 1, "updatedAtMs": 2, "revision": revision,
        "definition": definition(),
        "links": {"self": format!("{}/automations/{id}", base())}})
}
fn run_op(state: &str) -> Value {
    json!({"operationId": "automation-r1", "kind": "automation", "state": state,
        "progressPercent": null, "cancelRequested": false, "cancellable": false,
        "createdAtMs": 10, "updatedAtMs": 10, "finishedAtMs": null,
        "actor": {"principalId": "owner"},
        "summary": {"automationId": "w1", "automationRevision": 3,
            "trigger": {"kind": "schedule", "occurrence": 1791115200000_i64},
            "currentStep": 0, "attempt": 0, "nextWakeAtMs": null},
        "outcome": null,
        "recovery": if state == "recovery_required" { json!({"choices": ["discard"]}) } else { Value::Null },
        "details": {"definition": definition()},
        "links": {"self": format!("{}/operations/automation-r1", base())}})
}

/// Automations, their runs and the inbox use native routes: revisions in
/// `If-Match`, runs from the operations collection (a suspended run is
/// `recovery_required` and discarded through `resolve`).
#[tokio::test]
async fn automations_and_notifications_use_native_routes_on_v1_hosts() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(
        &a,
        json!(["server-automation-v1", "server-notifications-v1"]),
    )
    .await;
    let base = base();
    native(
        &a,
        "GET",
        &format!("{base}/automations?limit=100"),
        200,
        json!({"items": [automation("w1", 3)], "next": "s.v1-automations.w1"}),
    );
    let page = client.automation_workflows(None).await.unwrap();
    assert_eq!(
        (page.items[0].id.as_str(), page.next_after.as_deref()),
        ("w1", Some("s.v1-automations.w1"))
    );
    let one = format!("{base}/automations/w1");
    native(&a, "GET", &one, 200, automation("w1", 3));
    let detail = client.automation_workflow("w1").await.unwrap();
    assert_eq!(detail.definition.steps[0].timeout_secs, 60);

    // Create sends the definition's own camelCase names.
    let draft = WorkflowDraft {
        name: "Greeter".into(),
        execution_principal_id: "owner".into(),
        definition: serde_json::from_value(definition()).unwrap(),
    };
    let all = format!("{base}/automations");
    native(&a, "POST", &all, 201, automation("w1", 1));
    let made = client
        .automation_workflow_create(draft.clone(), true, "automation-create")
        .await
        .unwrap();
    assert_eq!((made.workflow_id.as_str(), made.revision), ("w1", 1));
    let call = a.calls(&all).pop().unwrap();
    assert_eq!(call.body["definition"], definition());
    assert_eq!(call.body["enabled"], true);
    assert!(call.key.is_some());

    // Edits name the revision they are made against.
    native(&a, "PATCH", &one, 200, automation("w1", 4));
    let mut changed = draft.clone();
    changed.definition.trigger = WorkflowTrigger::Manual;
    client
        .automation_workflow_update("w1", 3, changed, "automation-update")
        .await
        .unwrap();
    let call = a.calls(&one).pop().unwrap();
    assert_eq!(call.if_match.as_deref(), Some("\"3\""));
    assert_eq!(call.body["executionPrincipalId"], "owner");
    client
        .automation_workflow_enabled("w1", 4, false, "automation-pause")
        .await
        .unwrap();
    assert_eq!(a.calls(&one).pop().unwrap().body, json!({"enabled": false}));
    native(&a, "DELETE", &one, 204, Value::Null);
    client
        .automation_workflow_delete("w1", 4, "automation-delete")
        .await
        .unwrap();
    assert_eq!(
        a.calls(&one).pop().unwrap().if_match.as_deref(),
        Some("\"4\"")
    );

    // Run now: an operation; skipped while a run is going.
    native(&a, "POST", &format!("{one}/run"), 202, run_op("queued"));
    let started = client
        .automation_workflow_run("w1", "automation-run")
        .await
        .unwrap();
    assert_eq!(
        (started.run_id.as_deref(), started.skipped),
        (Some("r1"), false)
    );
    native(
        &a,
        "POST",
        &format!("{base}/automations/w2/run"),
        409,
        json!({"status": 409, "code": "automation_run_skipped"}),
    );
    let skipped = client
        .automation_workflow_run("w2", "automation-run-2")
        .await
        .unwrap();
    assert_eq!((skipped.run_id, skipped.skipped), (None, true));

    // Runs come from the operations collection.
    native(
        &a,
        "GET",
        &format!("{base}/operations?kind=automation&limit=100&workflow=w1&order=newest"),
        200,
        json!({"items": [run_op("recovery_required")], "next": null}),
    );
    let runs = client
        .automation_runs_newest(Some("w1"), None)
        .await
        .unwrap();
    assert_eq!(runs.items[0].state, "suspended");
    native(
        &a,
        "GET",
        &format!("{base}/operations/automation-r1"),
        200,
        run_op("running"),
    );
    let detail = client.automation_run("r1").await.unwrap();
    assert_eq!(
        (detail.summary.state.as_str(), detail.definition.steps.len()),
        ("running", 1)
    );
    native(
        &a,
        "GET",
        &format!("{base}/operations/automation-r1/steps?limit=100"),
        200,
        json!({"items": [{"index": 0, "attempt": 1, "state": "running", "operationReference": null,
            "output": null, "errorCode": null, "startedAtMs": 11, "finishedAtMs": null}], "next": null}),
    );
    let steps = client.automation_run_steps("r1", None).await.unwrap();
    assert_eq!(steps.items[0].cursor, "1");
    let resolve = format!("{base}/operations/automation-r1/resolve");
    native(&a, "POST", &resolve, 200, run_op("cancelled"));
    client
        .automation_run_discard("r1", "automation-discard")
        .await
        .unwrap();
    assert_eq!(
        a.calls(&resolve).pop().unwrap().body,
        json!({"choice": "discard"})
    );

    // The inbox.
    native(
        &a,
        "GET",
        &format!("{base}/notifications?unread=true&limit=100"),
        200,
        json!({"items": [{"id": "n1", "cursor": 7, "createdAtMs": 1, "severity": "info",
            "title": "Hello", "body": "World", "source": "automation", "read": false,
            "acknowledged": false}], "next": null, "resume": "s.v1-notifications.7",
            "unreadCount": 1, "oldestCursor": 1}),
    );
    let inbox = client.notifications(true, None).await.unwrap();
    assert_eq!((inbox.items[0].cursor, inbox.unread_count), (7, 1));
    let read = format!("{base}/notifications/read");
    native(&a, "POST", &read, 200, json!({"upTo": 7, "unreadCount": 0}));
    assert_eq!(client.notifications_read(7).await.unwrap(), 0);
    assert_eq!(a.calls(&read).pop().unwrap().body, json!({"upTo": 7}));
    native(
        &a,
        "GET",
        &format!("{base}/notifications/settings"),
        200,
        json!({"configurable": false, "delivery": []}),
    );
    assert!(!client.notification_settings().await.unwrap().configurable);
    none_legacy(&a);
}

/// Without the capabilities the notification calls say so instead of
/// reaching for a route the Host does not have.
#[tokio::test]
async fn notifications_need_the_native_capability() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!([])).await;
    let error = client.notifications(false, None).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Unsupported);
    none_legacy(&a);
}
