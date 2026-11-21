use super::*;
use vesta_server_client::{
    backups_config::{BackupPolicyDraft, BackupProfileConfig},
    files::FileDeleteItem,
    management::{OverrideEffect, RoleCapability, RoleDraft, RoleOverride, RolePatch},
    presence::{OnAgentStart, StartupOutcome, StartupPatch},
};

#[tokio::test]
async fn custom_role_routes_keep_decimal_versions_and_wire_reasons() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let roles = "/api/v3/manage/roles";
    let role_path = "/api/v3/manage/roles/018f1030-77d8-7040-a250-4e8013ea8350";
    let catalog = "/api/v3/manage/roles/capabilities";
    let role_id = role_path.rsplit('/').next().unwrap();
    let version = "9007199254740993";
    let grants = json!([{"capability":"files.read","scope":"*"}]);
    let role =
        json!({"id":role_id,"name":"Support","rank":42,"builtin":false,"capabilities":grants});
    a.set("GET", roles, json!({"version":version,"roles":[role]}));
    let view = a.client.roles_view().await.unwrap();
    assert_eq!(view.version, version);
    assert_eq!(a.client.roles().await.unwrap()[0].id, role_id);
    assert!(!view.roles[0].builtin);
    assert!(a.calls(roles)[0].body.is_null());
    a.set("GET", catalog, json!({"capabilities":[{"id":"files.read","label":"Read files","description":"View or download files.","group":"Files","delegable":true}]}));
    let entry = a.client.role_capabilities().await.unwrap().remove(0);
    assert_eq!(
        (&*entry.id, &*entry.group, entry.delegable),
        ("files.read", "Files", true)
    );
    assert!(a.calls(catalog)[0].body.is_null());
    let draft = RoleDraft {
        name: "Support".into(),
        rank: 42,
        capabilities: vec![RoleCapability {
            capability: "files.read".into(),
            scope: "*".into(),
        }],
    };
    a.set(
        "POST",
        roles,
        json!({"version":"9007199254740994","role":role}),
    );
    let created = a
        .client
        .role_create(draft.clone(), version, "role-create")
        .await
        .unwrap();
    assert_eq!(created.role.id, role_id);
    assert_eq!(created.version, "9007199254740994");
    let call = a.calls(roles).pop().unwrap();
    assert_eq!(
        call.body,
        json!({"name":"Support","rank":42,"capabilities":grants,"expected_version":version})
    );
    assert_eq!(
        call.key,
        Some(device_intent_key("server-1", "device-1", "role-create").unwrap())
    );

    let patch = RolePatch {
        name: Some("Helpers".into()),
        rank: None,
        capabilities: Some(vec![]),
    };
    let mut changed = role;
    changed["name"] = json!("Helpers");
    changed["capabilities"] = json!([]);
    a.set(
        "PATCH",
        role_path,
        json!({"version":"9007199254740995","role":changed}),
    );
    let updated = a
        .client
        .role_update(role_id, patch.clone(), &created.version, "role-edit")
        .await
        .unwrap();
    assert_eq!(updated.role.name, "Helpers");
    assert_eq!(
        a.calls(role_path)[0].body,
        json!({"expected_version":created.version,"name":"Helpers","capabilities":[]})
    );

    a.reply(
        "PATCH",
        role_path,
        412,
        json!({"code":"precondition_failed"}),
    );
    let error = a
        .client
        .role_update(role_id, patch, version, "stale")
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.reason.as_deref()),
        (ErrorCode::StaleTarget, Some("precondition_failed"))
    );
    a.reply("POST", roles, 403, json!({"code":"management_forbidden"}));
    let error = a
        .client
        .role_create(draft, version, "forbidden")
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.reason.as_deref()),
        (ErrorCode::Forbidden, Some("management_forbidden"))
    );
    a.reply("DELETE", role_path, 409, json!({"code":"role_in_use"}));
    let error = a
        .client
        .role_delete(role_id, &updated.version, "role-in-use")
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.reason.as_deref()),
        (ErrorCode::Conflict, Some("role_in_use"))
    );
    a.set(
        "DELETE",
        role_path,
        json!({"version":"9007199254740996","id":role_id}),
    );
    let deleted = a
        .client
        .role_delete(role_id, &updated.version, "role-delete")
        .await
        .unwrap();
    assert_eq!(deleted.id, role_id);
    assert_eq!(
        a.calls(role_path).pop().unwrap().body,
        json!({"expected_version":updated.version})
    );
}

#[tokio::test]
async fn user_roles_and_overrides_use_the_same_host_revision() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let id = "018f1030-77d8-7040-a250-4e8013ea8350";
    let role_id = "018f1030-77d8-7040-a250-4e8013ea8351";
    let role_path = format!("/api/v3/manage/users/{id}/roles");
    let override_path = format!("/api/v3/manage/users/{id}/overrides");
    let role = json!({"id":role_id,"name":"Helpers","rank":20,"builtin":false,"capabilities":[]});
    let mut row = json!({"id":id,"display_name":"Helper","minecraft_accounts":[],"roles":[{"role":role,"expires_at_ms":null}],"rank":20,"device_count":0,"version":"8"});
    let change = json!({"expected_version":"7","add":[role_id],"remove":["pack-user"]});
    a.set("PUT", &role_path, row.clone());
    let user = a
        .client
        .user_roles(id, change.clone(), "role-grant")
        .await
        .unwrap();
    assert_eq!(user.roles[0].role.id, role_id);
    assert!(user.overrides.is_empty());
    assert_eq!(a.calls(&role_path)[0].body, change);
    let wire = json!([{"capability":"files.delete","effect":"deny"},{"capability":"files.read","effect":"allow"}]);
    row["overrides"] = wire.clone();
    row["version"] = json!("9");
    a.set("PUT", &override_path, row);
    let overrides = vec![
        RoleOverride {
            capability: "files.delete".into(),
            effect: OverrideEffect::Deny,
        },
        RoleOverride {
            capability: "files.read".into(),
            effect: OverrideEffect::Allow,
        },
    ];
    let updated = a
        .client
        .user_overrides(id, overrides.clone(), &user.version, "override")
        .await
        .unwrap();
    assert!(matches!(updated.overrides[0].effect, OverrideEffect::Deny));
    assert_eq!(updated.version, "9");
    assert_eq!(
        a.calls(&override_path)[0].body,
        json!({"expected_version":"8","overrides":wire})
    );
    a.reply(
        "PUT",
        &override_path,
        403,
        json!({"code":"management_forbidden"}),
    );
    assert_eq!(
        a.client
            .user_overrides(id, overrides, "9", "override-forbidden")
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
}

#[tokio::test]
async fn startup_read_and_partial_patch_project_the_last_attempt() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let route = "/api/v3/manage/startup";
    a.set("GET", route, json!({"version":"11","on_agent_start":"restore_previous","start_delay_seconds":0,"last_startup":null}));
    let current = a.client.startup().await.unwrap();
    assert!(matches!(
        current.on_agent_start,
        OnAgentStart::RestorePrevious
    ));
    assert!(current.last_startup.is_none());
    assert!(a.calls(route)[0].body.is_null());
    a.set("PATCH", route, json!({"version":"12","on_agent_start":"restore_previous","start_delay_seconds":45,"last_startup":{"at_ms":135,"applied_action":"start","outcome":"failed","error_code":"start_failed"}}));
    let patch = StartupPatch {
        on_agent_start: None,
        start_delay_seconds: Some(45),
    };
    let settings = a
        .client
        .update_startup(patch.clone(), &current.version, "startup-delay")
        .await
        .unwrap();
    assert_eq!(settings.start_delay_seconds, 45);
    let report = settings.last_startup.unwrap();
    assert!(matches!(report.outcome, StartupOutcome::Failed));
    assert_eq!(report.error_code.as_deref(), Some("start_failed"));
    assert_eq!(
        a.calls(route).pop().unwrap().body,
        json!({"expected_version":"11","start_delay_seconds":45})
    );
    a.reply("PATCH", route, 412, json!({"code":"precondition_failed"}));
    assert_eq!(
        a.client
            .update_startup(patch, "11", "startup-stale")
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );
}

#[tokio::test]
async fn host_settings_use_camel_case_for_the_startup_default() {
    use vesta_server_client::host::{HostSession, VestaHost};
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let route = "/v1/host";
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
    a.set(
        "GET",
        route,
        json!({"defaultOnAgentStart":"restore_previous","revision":"1"}),
    );
    assert_eq!(
        session.call("GET", route, None, None, None).await.unwrap()["defaultOnAgentStart"],
        "restore_previous"
    );
    let patch = json!({"defaultOnAgentStart":OnAgentStart::Sleep});
    a.set(
        "PATCH",
        route,
        json!({"defaultOnAgentStart":"sleep","revision":"2"}),
    );
    assert_eq!(
        session
            .call(
                "PATCH",
                route,
                Some(patch.clone()),
                None,
                Some("host-startup")
            )
            .await
            .unwrap()["defaultOnAgentStart"],
        "sleep"
    );
    let calls = a.calls(route);
    assert!(calls[0].body.is_null());
    assert_eq!(calls[1].body, patch);
    assert_eq!(calls[1].key.as_deref(), Some("host-startup"));
    a.reply("PATCH", route, 403, json!({"code":"management_forbidden"}));
    assert_eq!(
        session
            .call("PATCH", route, Some(patch), None, None)
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
}

#[tokio::test]
async fn backup_policy_config_and_storage_preserve_per_profile_limits() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let route = "/api/v3/manage/backups/policy";
    let profile = json!({"name":"daily","mode":"stopped","keep_total":0,"keep_hourly":0,"keep_last":7,"keep_daily":0,"keep_weekly":0,"keep_monthly":0,"on_mutation":"fail-world","warn_seconds":60,"max_snapshots":null,"include":[],"exclude":[],"max_snapshot_bytes":1024,"max_collection_bytes":8192});
    let limits = json!({"max_snapshots":null,"max_repository_bytes":null,"min_free_bytes":0});
    let view = json!({"source":"host_config","revision":null,"profiles":[profile],"limits":limits});
    a.set("GET", route, view.clone());
    let current = a.client.backup_policy().await.unwrap();
    assert_eq!(current.revision, None);
    assert_eq!(current.profiles[0].max_snapshot_bytes, Some(1024));
    assert!(a.calls(route)[0].body.is_null());
    let mut config = view;
    config["repository"] = json!({"kind":"local","location":null,"initialized":true});
    config["backups_configured"] = json!(true);
    config["schedule_owner"] = json!("automation");
    a.set("GET", "/api/v3/manage/backups/config", config);
    assert_eq!(
        a.client.backup_configuration().await.unwrap().profiles[0].max_collection_bytes,
        Some(8192)
    );

    let storage = "/api/v3/manage/backups/storage";
    a.set("GET", storage, json!({"repository_bytes":3900,"restore_points":2,"safety_snapshots":0,"free_bytes":8192,"limits":limits,"backups_stopped":null,"profiles":[{"name":"daily","collection_bytes":2800,"max_snapshot_bytes":1024,"max_collection_bytes":8192}]}));
    let usage = a.client.backup_storage().await.unwrap().profiles.remove(0);
    assert_eq!(
        (usage.collection_bytes, usage.max_collection_bytes),
        (2800, Some(8192))
    );
    a.client.transport.invalidate_reads();
    a.set("GET", storage, json!({"repository_bytes":3900,"restore_points":2,"safety_snapshots":0,"free_bytes":8192,"limits":limits,"backups_stopped":null}));
    assert!(a.client.backup_storage().await.unwrap().profiles.is_empty());
    for code in [
        "backup_snapshot_size_limit_reached",
        "backup_collection_limit_reached",
    ] {
        let mut failed = job("backup", "failed");
        failed["error_code"] = json!(code);
        let job_path = "/api/v3/manage/backups/jobs/job-1";
        a.client.transport.invalidate_reads();
        a.set("GET", job_path, json!({"job":failed}));
        let result = a
            .client
            .backup_job_with_priority("job-1", false)
            .await
            .unwrap();
        assert_eq!(result.error_code.as_deref(), Some(code));
    }

    let draft = BackupPolicyDraft {
        profiles: current.profiles,
        limits: None,
    };
    a.set("PUT", route, json!({"source":"stored","revision":1}));
    let written = a
        .client
        .backup_policy_update(draft.clone(), None, "backup-limits")
        .await
        .unwrap();
    assert_eq!((written.source.as_str(), written.revision), ("stored", 1));
    let call = a.calls(route).pop().unwrap();
    assert_eq!(call.body["expected_revision"], Value::Null);
    assert_eq!(call.body["profiles"][0]["max_collection_bytes"], 8192);
    assert!(call.body.get("limits").is_none());
    assert!(call.body.get("initialize_repository").is_none());
    a.reply(
        "PUT",
        route,
        409,
        json!({"code":"backup_policy_revision_conflict"}),
    );
    assert_eq!(
        a.client
            .backup_policy_update(draft.clone(), None, "backup-stale")
            .await
            .unwrap_err()
            .code,
        ErrorCode::StaleTarget
    );
    let invalid = BackupPolicyDraft {
        profiles: vec![BackupProfileConfig {
            max_collection_bytes: Some(0),
            ..draft.profiles[0].clone()
        }],
        limits: None,
    };
    assert_eq!(
        a.client
            .backup_policy_update(invalid, None, "invalid-limit")
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
}

#[tokio::test]
async fn bulk_delete_decodes_partial_success_and_replays_the_same_wire_request() {
    let _owner = OWNER.lock().await;
    let a = Agent::start().await;
    let route = "/api/v3/manage/files/delete";
    let hash = a.client.file_sha256("readme.txt").await.unwrap();
    assert_eq!(hash, leaf_fingerprint(b"abc"));
    let items = vec![
        FileDeleteItem {
            path: "readme.txt".into(),
            expected_sha256: Some(hash.clone()),
            recursive: false,
        },
        FileDeleteItem {
            path: "config/mod".into(),
            expected_sha256: None,
            recursive: true,
        },
    ];
    let receipt = json!({"batch_id":"batch-1","results":[{"path":"readme.txt","trash_id":null,"error_code":"file_conflict"},{"path":"config/mod","trash_id":"id-2","error_code":null}]});
    a.set("POST", route, receipt.clone());
    for _ in 0..2 {
        let result = a
            .client
            .file_delete_batch(items.clone(), "delete-batch")
            .await
            .unwrap();
        assert_eq!(result.batch_id, "batch-1");
        assert_eq!(
            result.results[0].error_code.as_deref(),
            Some("file_conflict")
        );
        assert_eq!(result.results[1].trash_id.as_deref(), Some("id-2"));
    }
    let calls = a.calls(route);
    assert_eq!(calls[0].key, calls[1].key);
    assert!(calls[0].key.is_some());
    assert_eq!(calls[0].body, calls[1].body);
    assert_eq!(
        calls[0].body,
        json!({"items":[{"path":"readme.txt","expected_sha256":hash},{"path":"config/mod","recursive":true}]})
    );
    let trash = "/api/v3/manage/trash";
    let mut entry = json!({"id":"id-2","path":"config/mod","sha256":hash,"size":"120","trashed_at_ms":135,"expires_at_ms":185});
    a.set("GET", trash, json!({"items":[entry],"next_cursor":null}));
    assert!(!a.client.trash_list(None).await.unwrap().items[0].directory);
    entry["directory"] = json!(true);
    entry["batch_id"] = json!("batch-1");
    a.set("GET", trash, json!({"items":[entry],"next_cursor":null}));
    let entry = a.client.trash_list(None).await.unwrap().items.remove(0);
    assert!(entry.directory);
    assert_eq!(entry.batch_id.as_deref(), Some("batch-1"));
    let restore = "/api/v3/manage/trash/id-2/restore";
    a.set(
        "POST",
        restore,
        json!({"sha256":hash,"size":"120","trash_id":null}),
    );
    assert_eq!(
        a.client
            .trash_restore("id-2", "restore-directory")
            .await
            .unwrap()
            .sha256,
        hash
    );
    assert_eq!(a.calls(restore)[0].body, json!({}));
    for (status, reason, code) in [
        (404, "not_supported", ErrorCode::NotFound),
        (403, "management_forbidden", ErrorCode::Forbidden),
        (409, "idempotency_conflict", ErrorCode::Conflict),
        (409, "recovery_required", ErrorCode::OutcomeUnknown),
    ] {
        a.reply("POST", route, status, json!({"code":reason}));
        let error = a
            .client
            .file_delete_batch(items.clone(), "delete-batch")
            .await
            .unwrap_err();
        assert_eq!((error.code, error.reason.as_deref()), (code, Some(reason)));
    }
    a.set("POST", route, json!({"batch_id":"batch-1","results":[]}));
    assert_eq!(
        a.client
            .file_delete_batch(items, "delete-batch")
            .await
            .unwrap_err()
            .code,
        ErrorCode::OutcomeUnknown
    );
}
