//! `server-software-v1`: a software change is planned, reviewed, then applied
//! natively. `POST software/plans` answers the plan and its digest, and
//! `POST software/plans/{planId}/apply` with `If-Match: "<digest>"` runs
//! exactly that plan. The review screen is the confirmation, so there are no
//! confirmation tokens or acknowledgements here. Older Hosts keep the
//! `manage/software/*` flows in `hosting.rs`.
use super::{
    CustomJar, CustomJarPlan, JavaRequirement, JavaSwitch, ServerJavaInventory, SoftwareJob,
    SoftwarePlan, SoftwarePlanRequest,
};
use crate::{
    model::{from_wire, Error, ErrorCode, Result},
    Client,
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

pub(crate) const SOFTWARE: &str = "server-software-v1";
/// `GET java` and `PUT java {runtime}` with `If-Match` on the software
/// revision; a selection is a software job.
pub(crate) const JAVA: &str = "server-java-v1";
/// Software jobs carry this prefix in the operations collection.
const OPERATION_PREFIX: &str = "software-";
/// Reviewed plans kept for applying. The Host keeps a few per caller anyway.
const KEPT: usize = 32;

/// A reviewed plan's id and validator, kept until it expires or is replaced.
pub(super) struct Kept {
    plan_id: String,
    digest: String,
    expires: i64,
}

fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
/// A plan id: a UUID.
fn plan_id(id: &str) -> Result<&str> {
    (id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
        .then_some(id)
        .ok_or_else(invalid)
}
/// A plan digest: 64 lowercase hex characters.
fn digest(value: &str) -> Result<&str> {
    (value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
    .then_some(value)
    .ok_or_else(unsupported)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    plan_id: String,
    digest: String,
    expires_at: i64,
    revision: String,
    changes: Changes,
    #[serde(default)]
    warnings: Vec<String>,
    #[serde(default)]
    risks: Vec<String>,
    #[serde(default)]
    details: Details,
}
#[derive(Deserialize)]
struct Changes {
    to: Option<Installation>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Installation {
    software: Option<String>,
    version: Option<String>,
    build: Option<u32>,
    loader_version: Option<String>,
    custom_jar: Option<CustomJar>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Details {
    java: Option<JavaRequirement>,
    java_compatible: Option<bool>,
    selected_java_major: Option<u32>,
    managed_download_major: Option<u32>,
    java_switch: Option<JavaSwitch>,
    #[serde(default)]
    legacy_checksum: bool,
    main_class: Option<String>,
}

/// An install plan as the review screen shows it.
fn software_plan(plan: Plan) -> Result<SoftwarePlan> {
    let to = plan.changes.to.ok_or_else(unsupported)?;
    let mut warnings = plan.warnings;
    // The old flow listed this as a warning; the review still shows it.
    if plan.details.legacy_checksum && !warnings.iter().any(|w| w == "legacy_checksum") {
        warnings.push("legacy_checksum".into());
    }
    Ok(SoftwarePlan {
        loader_version: to.loader_version,
        plan_id: plan.plan_id,
        expires_at_ms: plan.expires_at,
        expected_revision: plan.revision,
        software: to.software.ok_or_else(unsupported)?,
        version: to.version.ok_or_else(unsupported)?,
        build: to.build,
        java: plan.details.java.ok_or_else(unsupported)?,
        java_compatible: plan.details.java_compatible,
        selected_java_major: plan.details.selected_java_major,
        managed_download_major: plan.details.managed_download_major,
        java_switch: plan.details.java_switch,
        warnings,
        risks: plan.risks,
        review_confirms: true,
    })
}

/// A custom jar (or managed software again) plan as its dialog shows it.
fn custom_jar_plan(plan: Plan) -> CustomJarPlan {
    CustomJarPlan {
        plan_id: plan.plan_id,
        expires_at_ms: plan.expires_at,
        expected_revision: plan.revision,
        custom_jar: plan.changes.to.and_then(|to| to.custom_jar),
        main_class: plan.details.main_class,
        risks: plan.risks,
        review_confirms: true,
    }
}

/// The software job inside an operation (`software-<jobId>`), in the shape
/// the job list already uses.
fn job(operation: &Value) -> Result<SoftwareJob> {
    let id = operation["operationId"]
        .as_str()
        .and_then(|id| id.strip_prefix(OPERATION_PREFIX))
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
        .ok_or_else(unsupported)?;
    let kind = match operation["kind"].as_str() {
        Some("software.apply") => "apply",
        Some("software.rollback") => "rollback",
        Some("software.customJar") => "custom_jar",
        Some("software.restoreManaged") => "restore_managed",
        Some("software.javaSelect") => "java_select",
        Some("software.javaDownload") => "java_download",
        _ => return Err(unsupported()),
    };
    let state = match operation["state"].as_str() {
        Some("queued") => "queued",
        Some("running") => "staging",
        Some("succeeded") => "succeeded",
        Some("failed") => "failed",
        Some("recovery_required") => "recovery_required",
        _ => return Err(unsupported()),
    };
    let warnings = match &operation["summary"]["warnings"] {
        Value::Null => Vec::new(),
        value => serde_json::from_value(value.clone()).map_err(|_| unsupported())?,
    };
    Ok(SoftwareJob {
        error_context: None,
        id: id.to_owned(),
        kind: kind.into(),
        state: state.into(),
        created_at_ms: operation["createdAtMs"].as_i64().ok_or_else(unsupported)?,
        updated_at_ms: operation["updatedAtMs"].as_i64().ok_or_else(unsupported)?,
        error: operation["outcome"]["code"].as_str().map(str::to_owned),
        warnings,
    })
}

impl Client {
    pub(super) async fn software_v1(&self) -> bool {
        self.native(SOFTWARE).await
    }
    pub(super) async fn java_v1(&self) -> bool {
        self.native(JAVA).await
    }
    /// `GET java`: the inventory and the software revision a selection is
    /// made against.
    pub(super) async fn java_inventory_v1(&self) -> Result<(ServerJavaInventory, String)> {
        let value = self
            .native_json(Method::GET, "/java", None, None, None)
            .await?
            .ok_or_else(unsupported)?;
        let revision = value["revision"]
            .as_str()
            .filter(|r| r.parse::<u64>().is_ok_and(|n| n.to_string() == *r))
            .map(str::to_owned)
            .ok_or_else(unsupported)?;
        Ok((from_wire(value)?, revision))
    }
    /// `PUT java {runtime: {id} | {path}}` over the software revision just
    /// read. The Host answers with the selection's operation.
    pub(super) async fn java_select_v1(
        &self,
        runtime_id: Option<String>,
        custom_path: Option<String>,
    ) -> Result<SoftwareJob> {
        let runtime = match (runtime_id, custom_path) {
            (Some(id), None) => json!({"id": id}),
            (None, Some(path)) => json!({"path": path}),
            _ => return Err(invalid()),
        };
        let (_, revision) = self.java_inventory_v1().await?;
        let value = self
            .native_json(
                Method::PUT,
                "/java",
                Some(json!({"runtime": runtime})),
                None,
                Some(&revision),
            )
            .await?;
        // Accepted already; an odd reply must not suggest selecting again.
        value
            .as_ref()
            .ok_or_else(unsupported)
            .and_then(job)
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }
    /// `POST software/plans`, keeping the plan's digest for applying it.
    /// `memo` names the kept plan instead of its id.
    async fn plan_v1(&self, change: Value, memo: Option<&str>) -> Result<Plan> {
        let value = self
            .native_json(Method::POST, "/software/plans", Some(change), None, None)
            .await?
            .ok_or_else(unsupported)?;
        let plan: Plan = serde_json::from_value(value).map_err(|_| unsupported())?;
        plan_id(&plan.plan_id).map_err(|_| unsupported())?;
        digest(&plan.digest)?;
        let mut kept = self.hosting.v1_plans.lock().await;
        let now = crate::now_ms();
        kept.retain(|_, k| k.expires > now);
        while kept.len() >= KEPT {
            let Some(oldest) = kept
                .iter()
                .min_by_key(|(_, k)| k.expires)
                .map(|(name, _)| name.clone())
            else {
                break;
            };
            kept.remove(&oldest);
        }
        kept.insert(
            memo.map_or_else(|| plan.plan_id.clone(), str::to_owned),
            Kept {
                plan_id: plan.plan_id.clone(),
                digest: plan.digest.clone(),
                expires: plan.expires_at,
            },
        );
        Ok(plan)
    }
    /// `POST software/plans/{planId}/apply` with the kept digest. A plan the
    /// Host no longer has, or one that changed, fails as out of date and the
    /// review makes a new one.
    async fn apply_v1(&self, name: &str, intent: &str) -> Result<SoftwareJob> {
        let (id, digest) = self
            .hosting
            .v1_plans
            .lock()
            .await
            .get(name)
            .map(|k| (k.plan_id.clone(), k.digest.clone()))
            .ok_or_else(|| Error::new(ErrorCode::ConfirmationExpired))?;
        let value = self
            .native_json(
                Method::POST,
                &format!("/software/plans/{id}/apply"),
                None,
                Some(intent),
                Some(&digest),
            )
            .await?;
        // Accepted already; an odd reply must not suggest applying again.
        value
            .as_ref()
            .ok_or_else(unsupported)
            .and_then(job)
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }
    pub(super) async fn software_plan_v1(
        &self,
        request: SoftwarePlanRequest,
    ) -> Result<SoftwarePlan> {
        let mut body = json!({
            "change": "install",
            "software": request.software,
            "version": request.version,
        });
        if let Some(build) = request.build {
            body["build"] = json!(build);
        }
        if let Some(loader) = request.loader_version {
            body["loaderVersion"] = json!(loader);
        }
        software_plan(self.plan_v1(body, None).await?)
    }
    pub(super) async fn software_apply_v1(&self, id: &str, intent: &str) -> Result<SoftwareJob> {
        plan_id(id)?;
        self.apply_v1(id, intent).await
    }
    /// A custom jar already in the server files, or (`None`) managed software again.
    pub(super) async fn custom_jar_plan_v1(
        &self,
        path: Option<String>,
        expected: &str,
    ) -> Result<CustomJarPlan> {
        let change = match path {
            Some(path) => json!({"change": "customJar", "path": path}),
            None => json!({"change": "restoreManaged"}),
        };
        let plan = self.plan_v1(change, None).await?;
        if plan.revision != expected {
            return Err(Error::new(ErrorCode::StaleTarget));
        }
        Ok(custom_jar_plan(plan))
    }
    /// `POST java/download {major}`: queue the managed runtime without selecting it.
    pub(super) async fn java_download_v1(&self, major: u32, intent: &str) -> Result<SoftwareJob> {
        let value = self
            .native_json(
                Method::POST,
                "/java/download",
                Some(json!({"major": major})),
                Some(intent),
                None,
            )
            .await?;
        value
            .as_ref()
            .ok_or_else(unsupported)
            .and_then(job)
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }

    /// `GET software` as the hosting screen already shows it.
    pub(super) async fn software_state_v1(&self) -> Result<super::SoftwareState> {
        let mut value = self
            .native_json(Method::GET, "/software", None, None, None)
            .await?
            .ok_or_else(unsupported)?;
        value["previousRestorable"] = value["rollbackAvailable"].take();
        if let Some(catalog) = value.get_mut("catalog").and_then(Value::as_array_mut) {
            for entry in catalog {
                if entry.get("automaticBackend").is_none() {
                    entry["automaticBackend"] = entry["automatic"].take();
                }
            }
        }
        for key in ["current", "previous"] {
            if let Some(Value::Object(install)) = value.get_mut(key) {
                install.entry("installationId").or_insert_with(|| json!(""));
            }
        }
        if value.get("unavailableReason").is_none() {
            value["unavailableReason"] = Value::Null;
        }
        serde_json::from_value(value).map_err(|_| unsupported())
    }

    pub(super) async fn software_versions_v1(&self, id: &str) -> Result<super::SoftwareVersions> {
        let page: crate::backups_v1::NativePage<Value> = serde_json::from_value(
            self.native_get(
                &format!("/software/releases?kind={id}&limit=200"),
                true,
                "content.install",
            )
            .await?,
        )
        .map_err(|_| unsupported())?;
        let mut versions = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for item in page.items {
            let version = item["version"].as_str().ok_or_else(unsupported)?.to_owned();
            if seen.insert(version.clone()) {
                versions.push(version);
            }
        }
        // Continue pages when the Host pages the versions list.
        let mut next = page.next;
        let mut cursors = std::collections::HashSet::new();
        while let Some(cursor) = next {
            if !crate::backups_v1::valid_cursor(&cursor) || !cursors.insert(cursor.clone()) {
                return Err(Error::new(ErrorCode::ServerBusy));
            }
            let page: crate::backups_v1::NativePage<Value> = serde_json::from_value(
                self.native_get(
                    &format!("/software/releases?kind={id}&limit=200&cursor={cursor}"),
                    true,
                    "content.install",
                )
                .await?,
            )
            .map_err(|_| unsupported())?;
            for item in page.items {
                let version = item["version"].as_str().ok_or_else(unsupported)?.to_owned();
                if seen.insert(version.clone()) {
                    versions.push(version);
                }
            }
            next = page.next;
        }
        Ok(super::SoftwareVersions {
            software: id.to_owned(),
            versions,
        })
    }

    pub(super) async fn software_releases_v1(
        &self,
        id: &str,
        version: &str,
    ) -> Result<super::SoftwareReleases> {
        let mut items = Vec::new();
        let mut path = format!("/software/releases?kind={id}&version={version}&limit=200");
        let mut cursors = std::collections::HashSet::new();
        for _ in 0..64 {
            let page: crate::backups_v1::NativePage<Value> =
                serde_json::from_value(self.native_get(&path, true, "content.install").await?)
                    .map_err(|_| unsupported())?;
            for item in page.items {
                items.push(super::SoftwareRelease {
                    id: item["id"].as_str().ok_or_else(unsupported)?.into(),
                    build: item["build"].as_u64().map(|n| n as u32),
                    loader_version: item["loaderVersion"].as_str().map(str::to_owned),
                });
            }
            match page.next {
                None => {
                    return Ok(super::SoftwareReleases {
                        software: id.to_owned(),
                        version: version.to_owned(),
                        releases: items,
                    });
                }
                Some(cursor)
                    if crate::backups_v1::valid_cursor(&cursor)
                        && cursors.insert(cursor.clone()) =>
                {
                    path = format!(
                        "/software/releases?kind={id}&version={version}&limit=200&cursor={cursor}"
                    );
                }
                _ => return Err(Error::new(ErrorCode::ServerBusy)),
            }
        }
        Err(Error::new(ErrorCode::ServerBusy))
    }

    pub(super) async fn software_jobs_v1(&self, interactive: bool) -> Result<Vec<SoftwareJob>> {
        let page: crate::backups_v1::NativePage<Value> = serde_json::from_value(
            self.native_get(
                "/operations?kind=software&order=newest&limit=100",
                interactive,
                "content.install",
            )
            .await?,
        )
        .map_err(|_| unsupported())?;
        page.items.iter().map(job).collect()
    }

    /// Going back. Its dialog is the confirmation, so the plan is made and
    /// applied together; a retry of the same intent applies the same plan.
    pub(super) async fn software_rollback_v1(
        &self,
        expected: &str,
        intent: &str,
    ) -> Result<SoftwareJob> {
        let memo = format!("rollback:{intent}");
        let planned = self.hosting.v1_plans.lock().await.contains_key(&memo);
        if !planned {
            let plan = self
                .plan_v1(json!({"change": "rollback"}), Some(&memo))
                .await?;
            if plan.revision != expected {
                self.hosting.v1_plans.lock().await.remove(&memo);
                return Err(Error::new(ErrorCode::StaleTarget));
            }
        }
        self.apply_v1(&memo, intent).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(value: Value) -> Plan {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn install_plans_read_as_the_review_screen_shows_them() {
        let value = plan(json!({
            "planId": "0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f",
            "digest": "a".repeat(64),
            "expiresAt": 1_000,
            "change": "install",
            "revision": "3",
            "changes": {
                "from": {"software": "vanilla", "version": "1.21.4", "build": null, "loaderVersion": null, "customJar": null, "managed": true},
                "to": {"software": "paper", "version": "1.21.4", "build": 130, "loaderVersion": null, "customJar": null, "managed": true},
                "replace": ["launch"], "download": [], "write": [], "keep": ["world", "configuration", "content"]
            },
            "warnings": ["unsigned_artifact"],
            "risks": ["cross_family_switch"],
            "applicable": true,
            "details": {
                "java": {"major": 21, "evidence": "mojang"},
                "javaCompatible": true, "selectedJavaMajor": 21, "managedDownloadMajor": null,
                "javaSwitch": null, "legacyChecksum": true
            }
        }));
        let review = software_plan(value).unwrap();
        assert_eq!(review.expected_revision, "3");
        assert_eq!(review.expires_at_ms, 1_000);
        assert_eq!(
            (review.software.as_str(), review.build),
            ("paper", Some(130))
        );
        assert_eq!(review.java.major, 21);
        assert_eq!(review.warnings, ["unsigned_artifact", "legacy_checksum"]);
        assert!(review.review_confirms);
        // Nothing token-like crosses IPC.
        let ipc = serde_json::to_value(&review).unwrap();
        assert!(ipc.get("digest").is_none() && ipc.get("confirmationToken").is_none());
    }

    #[test]
    fn custom_jar_plans_carry_the_jar_and_main_class() {
        let value = plan(json!({
            "planId": "0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f",
            "digest": "b".repeat(64),
            "expiresAt": 5,
            "revision": "7",
            "changes": {"to": {"software": null, "version": "1.21.4", "build": null, "loaderVersion": null, "customJar": {"path": "custom.jar"}, "managed": false}},
            "risks": ["executes_owner_selected_server_jar"],
            "details": {"mainClass": "net.example.Main"}
        }));
        let review = custom_jar_plan(value);
        assert_eq!(review.custom_jar.unwrap().path, "custom.jar");
        assert_eq!(review.main_class.as_deref(), Some("net.example.Main"));
        assert_eq!(review.expected_revision, "7");
        assert!(review.review_confirms);
    }

    #[test]
    fn operations_read_back_as_software_jobs() {
        let job = job(&json!({
            "operationId": "software-0b7c4c1e-6f0e",
            "kind": "software.customJar",
            "state": "running",
            "createdAtMs": 1, "updatedAtMs": 2,
            "summary": {"warnings": []},
            "outcome": null
        }))
        .unwrap();
        assert_eq!(
            (job.id.as_str(), job.kind.as_str(), job.state.as_str()),
            ("0b7c4c1e-6f0e", "custom_jar", "staging")
        );
        let failed = super::job(&json!({
            "operationId": "software-x", "kind": "software.apply", "state": "recovery_required",
            "createdAtMs": 1, "updatedAtMs": 2, "outcome": {"code": "software_activation_failed"}
        }))
        .unwrap();
        assert_eq!(failed.error.as_deref(), Some("software_activation_failed"));
        for bad in [
            json!({"operationId": "backup-x", "kind": "software.apply", "state": "queued", "createdAtMs": 1, "updatedAtMs": 1}),
            json!({"operationId": "software-a/b", "kind": "software.apply", "state": "queued", "createdAtMs": 1, "updatedAtMs": 1}),
            json!({"operationId": "software-x", "kind": "other", "state": "queued", "createdAtMs": 1, "updatedAtMs": 1}),
        ] {
            assert!(super::job(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn ids_and_digests_are_checked() {
        assert!(plan_id("0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f").is_ok());
        for bad in ["", "../x", "0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f/apply"] {
            assert!(plan_id(bad).is_err(), "{bad}");
        }
        assert!(digest(&"0".repeat(64)).is_ok());
        assert!(digest(&"A".repeat(64)).is_err());
        assert!(digest("\"x\"").is_err());
    }
}
