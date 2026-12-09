use super::host_access_tests::host_session;
use super::*;
use vesta_server_client::pack::{
    FileMutation, FileOperation, PackInstallApply, PackInstallRequest, PackInstallSource,
    UploadBegin, UploadChunk,
};

const SERVER: &str = "22222222-2222-4222-8222-222222222222";

fn native(a: &Agent, method: &str, route: &str, status: u16, value: Value, etag: Option<&str>) {
    a.state.lock().unwrap().native.insert(
        (method.into(), route.into()),
        (status, value, etag.map(str::to_owned)),
    );
}
fn draft(revision: &str) -> Value {
    json!({"revision": revision, "manifest": {
        "name": "Pack", "summary": "", "icon": null, "displayVersion": "1",
        "minecraftVersion": "1.21.4", "loader": "none", "loaderVersion": null,
        "entries": [], "overrideFiles": []
    }})
}
fn upload(received: u64, sha256: &str) -> Value {
    json!({"uploadId": "pack-0123abcd", "purpose": "packDraftFile", "size": 3,
        "received": received, "sha256": sha256, "chunkSize": 524288, "expiresAt": null})
}
async fn pack_client(a: &Agent) -> Arc<Client> {
    let session = host_session(a).await;
    a.set(
        "GET",
        "/v1/host",
        json!({"capabilities": ["server-pack-v1"]}),
    );
    let endpoint = Endpoint::host(&a.address)
        .unwrap()
        .for_server(SERVER)
        .unwrap();
    let transport = Transport::for_host(endpoint, session.clone()).unwrap();
    Client::for_host(transport, SERVER.into(), session)
}

/// A draft file reaches the draft through the shared uploads: the Host names
/// the upload, a chunk the Host already has counts as sent, and the write
/// that attaches the file names the upload once, then its hash.
#[tokio::test]
async fn pack_v1_draft_files_travel_through_the_shared_uploads() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = pack_client(&a).await;
    let base = format!("/v1/servers/{SERVER}");
    let sha = "d".repeat(64);
    let uploads = format!("{base}/uploads");
    let staged = format!("{base}/uploads/pack-0123abcd");
    native(&a, "POST", &uploads, 201, upload(0, &sha), None);
    let begun = client
        .pack_upload_begin(
            UploadBegin {
                upload_id: "local-1".into(),
                total_size: "3".into(),
                sha256: sha.clone(),
                archive: false,
            },
            "begin-intent",
        )
        .await
        .unwrap();
    assert_eq!(
        (begun.upload_id.as_str(), begun.complete),
        ("local-1", false)
    );
    let call = a.calls(&uploads).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"purpose": "packDraftFile", "size": 3, "sha256": sha})
    );
    assert!(call
        .key
        .as_deref()
        .is_some_and(|k| k.starts_with("launcher-")));

    // The reply to the chunk was lost and the retry lands past `received`.
    native(
        &a,
        "PUT",
        &staged,
        409,
        json!({"status": 409, "code": "upload_offset_conflict"}),
        None,
    );
    native(&a, "GET", &staged, 200, upload(3, &sha), None);
    let chunk = client
        .pack_upload_chunk(
            UploadChunk {
                upload_id: "local-1".into(),
                offset: "0".into(),
                content_base64: "e30K".into(),
            },
            "chunk-intent",
        )
        .await
        .unwrap();
    assert_eq!(chunk.size, "3");
    let finished = client
        .pack_upload_finish("local-1".into(), "finish-intent")
        .await
        .unwrap();
    assert_eq!(
        (finished.upload_id.as_str(), finished.complete),
        ("pack-0123abcd", true)
    );

    let file = format!("{base}/pack/draft/files?root=overrides&path=config%2Fwire.json");
    native(&a, "PUT", &file, 200, draft("5"), Some("5"));
    let attach = || FileMutation {
        expected_revision: "4".into(),
        change: FileOperation::Attach {
            root: "overrides".into(),
            path: "config/wire.json".into(),
            sha256: sha.clone(),
        },
    };
    let written = client.pack_file_mutate(attach(), "attach").await.unwrap();
    assert_eq!(written.revision, "5");
    // The upload is used up; the same file again is named by its hash.
    client.pack_file_mutate(attach(), "attach").await.unwrap();
    let calls = a.calls(&file);
    assert_eq!(calls[0].body, json!({"uploadId": "pack-0123abcd"}));
    assert_eq!(calls[1].body, json!({"sha256": sha}));
    assert!(calls.iter().all(|c| c.if_match.as_deref() == Some("\"4\"")));
    // No old pack route was used.
    assert!(a
        .state
        .lock()
        .unwrap()
        .calls
        .iter()
        .all(|c| !c.route.contains("/manage/pack")));
}

/// An install is planned, then applied by the plan's digest. A stale or
/// expired plan fails so the review plans again; nothing to acknowledge
/// reaches the Host.
#[tokio::test]
async fn pack_v1_installs_apply_the_reviewed_plan_by_digest() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let client = pack_client(&a).await;
    let base = format!("/v1/servers/{SERVER}");
    let digest = "e".repeat(64);
    let plans = format!("{base}/pack/plans");
    native(
        &a,
        "POST",
        &plans,
        201,
        json!({
            "planId": "plan-1", "digest": digest, "expiresAt": 4_102_444_800_000_i64,
            "source": {"source": "upload", "uploadId": "pack-0123abcd"},
            "deferred": false, "applicable": true,
            "runtime": {"software": "vanilla", "minecraftVersion": "1.21.4", "loaderVersion": null},
            "changes": {"software": null, "world": "keep", "worldsMovedAside": [],
                "files": [{"path": "config/wire.json", "sha256": "d".repeat(64),
                    "expectedSha256": null, "conflict": null, "operation": "added"}],
                "removed": [], "skipped": []},
            "choicesRequired": [], "warnings": [], "backupRecommended": false
        }),
        Some(&digest),
    );
    let plan = client
        .pack_install_plan(PackInstallRequest {
            analyze: false,
            source: PackInstallSource::UploadedArchive {
                upload_id: "pack-0123abcd".into(),
            },
        })
        .await
        .unwrap();
    assert!(plan.review_confirms && plan.valid && !plan.software_switch_required);
    assert_eq!(
        (plan.plan_id.as_str(), plan.confirmation_token.as_str()),
        ("plan-1", "")
    );
    assert_eq!(plan.world.as_deref(), Some("keep"));
    assert_eq!(
        a.calls(&plans)[0].body,
        json!({"source": "upload", "uploadId": "pack-0123abcd"})
    );

    let apply = |id: &str| PackInstallApply {
        acknowledge_warnings: false,
        acknowledge_software_switch: false,
        plan_id: id.into(),
        confirmation_token: String::new(),
        choices: Vec::new(),
        set_as_modpack: false,
    };
    let route = format!("{base}/pack/plans/plan-1/apply");
    native(
        &a,
        "POST",
        &route,
        412,
        json!({"status": 412, "code": "plan_stale"}),
        None,
    );
    let stale = client
        .pack_install_apply(apply("plan-1"), "install")
        .await
        .unwrap_err();
    assert_eq!(
        (stale.code, stale.reason.as_deref()),
        (ErrorCode::StaleTarget, Some("plan_stale"))
    );
    native(
        &a,
        "POST",
        &route,
        410,
        json!({"status": 410, "code": "plan_expired"}),
        None,
    );
    assert_eq!(
        client
            .pack_install_apply(apply("plan-1"), "install")
            .await
            .unwrap_err()
            .code,
        ErrorCode::ConfirmationExpired
    );
    native(
        &a,
        "POST",
        &route,
        202,
        json!({"operationId": "software-job-9", "kind": "software.apply", "state": "queued"}),
        None,
    );
    let outcome = client
        .pack_install_apply(apply("plan-1"), "install")
        .await
        .unwrap();
    assert_eq!(outcome.software_job_id.as_deref(), Some("job-9"));
    let calls = a.calls(&route);
    assert_eq!(calls.len(), 3);
    let quoted = format!("\"{digest}\"");
    assert!(calls
        .iter()
        .all(|c| c.if_match.as_deref() == Some(quoted.as_str()) && c.body.is_null()));
    // A plan this launcher never reviewed is not applied.
    assert_eq!(
        client
            .pack_install_apply(apply("plan-2"), "install")
            .await
            .unwrap_err()
            .code,
        ErrorCode::ConfirmationExpired
    );
    assert!(a
        .calls(&format!("{base}/pack/plans/plan-2/apply"))
        .is_empty());
}
