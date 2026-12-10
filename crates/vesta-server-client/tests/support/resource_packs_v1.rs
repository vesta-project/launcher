use super::host_access_tests::host_session;
use super::*;

const SERVER: &str = "33333333-3333-4333-8333-333333333333";
const RELEASE: &str = "0123456789abcdef0123456789abcdef";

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
fn release() -> Value {
    json!({"releaseId": RELEASE, "draftRevision": "3", "packId": "pack-1",
        "url": format!("https://packs.example.invalid/v1/servers/{SERVER}/resource-packs/{}.zip", "a".repeat(64)),
        "sha256": "a".repeat(64), "sha1": "b".repeat(40), "size": 1234,
        "settings": {"publicOrigin": "https://packs.example.invalid", "layers": []}})
}
fn build(state: &str) -> Value {
    json!({"operationId": format!("resource-pack-build-{RELEASE}"), "kind": "resourcePack.build",
        "state": state, "progressPercent": null, "cancelRequested": false, "cancellable": false,
        "outcome": null, "recovery": null,
        "result": (state == "succeeded").then(|| json!({"release": release()}))})
}
fn draft(revision: &str) -> Value {
    json!({"revision": revision, "packId": "pack-1", "settings": {"publicOrigin": "https://packs.example.invalid",
        "minecraftVersion": "1.21.4", "format": "java", "description": "", "required": false,
        "prompt": "", "layers": []}})
}

/// The draft is edited by revision, a pack archive reaches it through the
/// shared uploads, and a build is an operation followed by id. Every call
/// goes to the native routes.
#[tokio::test]
async fn resource_packs_v1_draft_uploads_and_builds_use_the_native_routes() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-resource-packs-v1"])).await;
    let base = format!("/v1/servers/{SERVER}");
    native(
        &a,
        "GET",
        &format!("{base}/resource-packs"),
        200,
        json!({"draftRevision": "3", "packId": "pack-1", "configured": true, "active": null,
            "latestBuild": build("running"), "recoveryRequired": false, "activationOperationId": null}),
        Some("s1"),
    );
    let summary = client.resource_pack_summary().await.unwrap();
    assert_eq!(summary.draft_revision, "3");
    let latest = summary.latest_build.unwrap();
    assert_eq!(
        (latest.kind.as_str(), latest.state.as_str()),
        ("resourcePack.build", "running")
    );

    // The archive is staged; a lost chunk reply followed by a retry the Host
    // already has counts as sent.
    let sha = "d".repeat(64);
    let uploads = format!("{base}/uploads");
    let staged = format!("{base}/uploads/rp-0123abcd");
    let view = |received: u64| {
        json!({"uploadId": "rp-0123abcd", "purpose": "resourcePack", "size": 3,
            "received": received, "sha256": sha, "chunkSize": 262144, "expiresAt": null})
    };
    native(&a, "POST", &uploads, 201, view(0), None);
    let begun = client
        .resource_pack_upload_begin(3, &sha, "begin-intent")
        .await
        .unwrap();
    assert_eq!(
        (begun.upload_id.as_str(), begun.received),
        ("rp-0123abcd", 0)
    );
    let call = a.calls(&uploads).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"purpose": "resourcePack", "size": 3, "sha256": sha})
    );
    assert!(call
        .key
        .as_deref()
        .is_some_and(|k| k.starts_with("launcher-")));
    native(
        &a,
        "PUT",
        &staged,
        409,
        json!({"status": 409, "code": "upload_offset_conflict"}),
        None,
    );
    native(&a, "GET", &staged, 200, view(3), None);
    let chunk = client
        .resource_pack_upload_chunk("rp-0123abcd", 3, 0, b"abc".to_vec(), "chunk-intent")
        .await
        .unwrap();
    assert_eq!(chunk.received, 3);
    // A chunk past the end never leaves the launcher.
    let past = client
        .resource_pack_upload_chunk("rp-0123abcd", 3, 2, b"ab".to_vec(), "chunk-intent")
        .await
        .unwrap_err();
    assert_eq!(past.code, ErrorCode::InvalidInput);
    assert_eq!(
        a.calls(&staged)
            .iter()
            .filter(|c| c.method == "PUT")
            .count(),
        1
    );

    // The draft names the upload; the edit carries the revision it read.
    let route = format!("{base}/resource-packs/draft");
    native(&a, "PATCH", &route, 200, draft("4"), Some("4"));
    let layers = json!({"layers": [{"id": "base", "source": {"type": "upload", "uploadId": "rp-0123abcd"}}]});
    let edited = client
        .resource_pack_draft_update("3", layers.clone())
        .await
        .unwrap();
    assert_eq!(edited.revision, "4");
    let call = a.calls(&route).pop().unwrap();
    assert_eq!(
        (call.body, call.if_match.as_deref()),
        (layers, Some("\"3\""))
    );
    // A revision that is not one is refused here.
    assert_eq!(
        client
            .resource_pack_draft_update("\"3\"", json!({}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
    native(
        &a,
        "PATCH",
        &route,
        412,
        json!({"status": 412, "code": "precondition_failed"}),
        None,
    );
    let stale = client
        .resource_pack_draft_update("3", json!({"prompt": "Hi"}))
        .await
        .unwrap_err();
    assert_eq!(stale.code, ErrorCode::StaleTarget);

    // A build names the draft revision and an intent key; it is followed by id.
    let builds = format!("{base}/resource-packs/builds");
    native(&a, "POST", &builds, 202, build("running"), None);
    let accepted = client
        .resource_pack_build("4", "build-intent")
        .await
        .unwrap();
    let call = a.calls(&builds).pop().unwrap();
    assert_eq!(call.if_match.as_deref(), Some("\"4\""));
    assert!(call
        .key
        .as_deref()
        .is_some_and(|k| k.starts_with("launcher-")));
    let op = format!("{base}/operations/{}", accepted.operation_id);
    native(&a, "GET", &op, 200, build("succeeded"), None);
    let done = client
        .resource_pack_operation(&accepted.operation_id)
        .await
        .unwrap();
    assert_eq!(done.state, "succeeded");
    assert_eq!(done.release.unwrap().release_id, RELEASE);

    // No old resource pack route was used.
    assert!(a
        .state
        .lock()
        .unwrap()
        .calls
        .iter()
        .all(|c| !c.route.contains("/manage/") && !c.route.starts_with("/api/")));
}

/// Activating a release is planned, then applied by the plan's digest. A
/// plan the Host moved past or forgot fails so the review plans again; a plan
/// this launcher never reviewed never reaches the Host.
#[tokio::test]
async fn resource_packs_v1_activation_applies_the_reviewed_plan_by_digest() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-resource-packs-v1"])).await;
    let base = format!("/v1/servers/{SERVER}");
    let digest = "e".repeat(64);
    let plans = format!("{base}/resource-packs/plans");
    let planned = |id: &str| {
        json!({"planId": id, "digest": digest, "expiresAt": 4_102_444_800_000_i64,
            "release": release(),
            "changes": {"properties": {"resource-pack": "https://packs.example.invalid/x.zip",
                "require-resource-pack": "false"},
                "previousPackUrl": "https://elsewhere.example.invalid/pack.zip",
                "takesOverExternalPack": true},
            "restartNeeded": true})
    };
    let plan_id = "11111111111111111111111111111111";
    native(&a, "POST", &plans, 201, planned(plan_id), Some(&digest));
    let plan = client.resource_pack_plan(RELEASE).await.unwrap();
    assert!(plan.takes_over_external_pack && plan.restart_needed);
    assert_eq!(
        plan.previous_pack_url.as_deref(),
        Some("https://elsewhere.example.invalid/pack.zip")
    );
    assert_eq!(plan.properties["require-resource-pack"], "false");
    let call = a.calls(&plans).pop().unwrap();
    assert_eq!(call.body, json!({"releaseId": RELEASE}));
    assert!(call.if_match.is_none());

    let apply = format!("{plans}/{plan_id}/apply");
    let quoted = format!("\"{digest}\"");
    native(
        &a,
        "POST",
        &apply,
        412,
        json!({"status": 412, "code": "plan_stale"}),
        None,
    );
    let stale = client.resource_pack_apply(plan_id).await.unwrap_err();
    assert_eq!(
        (stale.code, stale.reason.as_deref()),
        (ErrorCode::StaleTarget, Some("plan_stale"))
    );
    // The stale plan is forgotten: applying it again needs a new review.
    assert_eq!(
        client.resource_pack_apply(plan_id).await.unwrap_err().code,
        ErrorCode::ConfirmationExpired
    );
    assert_eq!(a.calls(&apply).len(), 1);

    client.resource_pack_plan(RELEASE).await.unwrap();
    native(
        &a,
        "POST",
        &apply,
        410,
        json!({"status": 410, "code": "plan_expired"}),
        None,
    );
    assert_eq!(
        client.resource_pack_apply(plan_id).await.unwrap_err().code,
        ErrorCode::ConfirmationExpired
    );
    client.resource_pack_plan(RELEASE).await.unwrap();
    native(
        &a,
        "POST",
        &apply,
        404,
        json!({"status": 404, "code": "plan_not_found"}),
        None,
    );
    assert_eq!(
        client.resource_pack_apply(plan_id).await.unwrap_err().code,
        ErrorCode::ConfirmationExpired
    );

    client.resource_pack_plan(RELEASE).await.unwrap();
    native(
        &a,
        "POST",
        &apply,
        200,
        json!({"release": release(), "restartNeeded": true}),
        None,
    );
    let applied = client.resource_pack_apply(plan_id).await.unwrap();
    assert_eq!(applied.release.release_id, RELEASE);
    let calls = a.calls(&apply);
    assert_eq!(calls.len(), 4);
    assert!(calls
        .iter()
        .all(|c| c.if_match.as_deref() == Some(quoted.as_str()) && c.body.is_null()));

    // A plan this launcher never reviewed is not applied.
    let other = "22222222222222222222222222222222";
    assert_eq!(
        client.resource_pack_apply(other).await.unwrap_err().code,
        ErrorCode::ConfirmationExpired
    );
    assert!(a.calls(&format!("{plans}/{other}/apply")).is_empty());
}

/// An interrupted activation is settled by keeping the current
/// `server.properties`, confirmed by the hash the operation showed.
#[tokio::test]
async fn resource_packs_v1_interrupted_activation_keeps_current() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-resource-packs-v1"])).await;
    let base = format!("/v1/servers/{SERVER}");
    let id = "resource-pack-activation-0123456789abcdef0123456789abcdef";
    let sha = "c".repeat(64);
    native(
        &a,
        "GET",
        &format!("{base}/operations/{id}"),
        200,
        json!({"operationId": id, "kind": "resourcePack.activate", "state": "recovery_required",
            "outcome": null, "result": null,
            "recovery": {"choices": ["keepCurrent"], "propertiesSha256": sha}}),
        None,
    );
    let op = client.resource_pack_operation(id).await.unwrap();
    assert_eq!(op.properties_sha256.as_deref(), Some(sha.as_str()));

    let resolve = format!("{base}/operations/{id}/resolve");
    native(
        &a,
        "POST",
        &resolve,
        200,
        json!({"operationId": id, "kind": "resourcePack.activate", "state": "failed",
            "outcome": {"code": "resource_pack_activation_kept_current"}, "result": null, "recovery": null}),
        None,
    );
    let settled = client
        .resource_pack_keep_current(id, &sha, "keep-intent")
        .await
        .unwrap();
    assert_eq!(
        settled.outcome_code.as_deref(),
        Some("resource_pack_activation_kept_current")
    );
    assert_eq!(
        a.calls(&resolve).pop().unwrap().body,
        json!({"choice": "keepCurrent", "propertiesSha256": sha})
    );
    // Builds are never resolved; a bad hash never leaves the launcher.
    for (op, hash) in [
        ("resource-pack-build-0123", sha.as_str()),
        (id, "not-a-hash"),
    ] {
        assert_eq!(
            client
                .resource_pack_keep_current(op, hash, "keep-intent")
                .await
                .unwrap_err()
                .code,
            ErrorCode::InvalidInput
        );
    }
    assert_eq!(a.calls(&resolve).len(), 1);
}

/// A Host without the capability is not sent anything on these routes.
#[tokio::test]
async fn resource_packs_v1_needs_the_capability() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = client_with(&a, json!(["server-pack-v1"])).await;
    assert!(!client.resource_packs_v1().await);
    assert_eq!(
        client.resource_pack_summary().await.unwrap_err().code,
        ErrorCode::Unsupported
    );
    assert_eq!(
        client.resource_pack_plan(RELEASE).await.unwrap_err().code,
        ErrorCode::Unsupported
    );
    assert!(a
        .state
        .lock()
        .unwrap()
        .calls
        .iter()
        .all(|c| !c.route.contains("resource-packs")));
}
