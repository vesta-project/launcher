//! Automations and the notification inbox on native `/v1/servers/{id}`
//! routes, for Hosts that advertise `server-automation-v1` and
//! `server-notifications-v1`. The public methods in `automation.rs` keep
//! their shapes; older Hosts keep the `manage/automation/*` flows.
//!
//! - Changes send the automation's revision in `If-Match`.
//! - Runs are operations (`automation-<runId>`, kind `automation`), read
//!   back as the runs the screens show. A suspended run is
//!   `recovery_required` and is discarded through `resolve`.
//! - Page cursors are the Host's own, passed back unchanged.
use crate::{
    automation::{
        ManualRunResult, Paged, RunDetail, RunStep, RunSummary, WorkflowDetail, WorkflowDraft,
        WorkflowMutation, WorkflowSummary,
    },
    model::{Error, ErrorCode, Result},
    Client,
};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub(crate) const AUTOMATION: &str = "server-automation-v1";
pub(crate) const NOTIFICATIONS: &str = "server-notifications-v1";
/// Automation runs carry this prefix in the operations collection.
const OPERATION_PREFIX: &str = "automation-";

fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|_| unsupported())
}
/// An automation or run id (the Agent's id syntax, no dot segments).
fn id(value: &str) -> Result<&str> {
    if value.is_empty()
        || value.len() > 128
        || matches!(value, "." | "..")
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return Err(invalid());
    }
    Ok(value)
}
/// An opaque Host cursor, as it may travel in a query.
fn cursor(value: &str) -> Result<&str> {
    (!value.is_empty()
        && value.len() <= 512
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')))
    .then_some(value)
    .ok_or_else(invalid)
}
fn next(page: &Value) -> Result<Option<String>> {
    match &page["next"] {
        Value::Null => Ok(None),
        Value::String(at) => cursor(at).map(|at| Some(at.to_owned())),
        _ => Err(unsupported()),
    }
}
fn items(page: &Value) -> Result<&Vec<Value>> {
    page["items"].as_array().ok_or_else(unsupported)
}

/// A native automation in the launcher's shape.
fn summary(value: &Value) -> Result<WorkflowSummary> {
    decode(json!({
        "trigger": value["trigger"],
        "id": value["automationId"],
        "name": value["name"],
        "enabled": value["enabled"],
        "executionPrincipalId": value["executionPrincipalId"],
        "createdAtMs": value["createdAtMs"],
        "updatedAtMs": value["updatedAtMs"],
        "revision": value["revision"],
    }))
}
fn mutation(value: &Value) -> Result<WorkflowMutation> {
    decode(json!({"workflowId": value["automationId"], "revision": value["revision"]}))
}
/// A run operation in the launcher's shape: `recovery_required` is the
/// suspended run the screens know.
pub(crate) fn run(operation: &Value) -> Result<RunSummary> {
    let run = operation["operationId"]
        .as_str()
        .and_then(|op| op.strip_prefix(OPERATION_PREFIX))
        .ok_or_else(unsupported)
        .and_then(|run| id(run).map_err(|_| unsupported()))?;
    let state = match operation["state"].as_str() {
        Some("recovery_required") => "suspended",
        Some(state @ ("queued" | "running" | "succeeded" | "failed" | "cancelled")) => state,
        _ => return Err(unsupported()),
    };
    let summary = &operation["summary"];
    decode(json!({
        "id": run,
        "workflowId": summary["automationId"],
        "workflowRevision": summary["automationRevision"],
        "executionPrincipalId": operation["actor"]["principalId"],
        "trigger": summary["trigger"],
        "triggerEvent": summary["trigger"].get("event"),
        "state": state,
        "currentStep": summary["currentStep"],
        "attempt": summary["attempt"],
        "nextWakeAtMs": summary["nextWakeAtMs"],
        "startedAtMs": operation["createdAtMs"],
        "finishedAtMs": operation["finishedAtMs"],
        "outcomeCode": operation["outcome"]["code"],
    }))
}
fn step(run_id: &str, value: &Value) -> Result<RunStep> {
    let index = value["index"].as_u64().ok_or_else(unsupported)?;
    let attempt = value["attempt"].as_u64().ok_or_else(unsupported)?;
    decode(json!({
        "runId": run_id,
        "index": index,
        "attempt": attempt,
        "cursor": (index * 6 + attempt).to_string(),
        "state": value["state"],
        "operationReference": value["operationReference"],
        "output": value["output"],
        "errorCode": value["errorCode"],
        "startedAtMs": value["startedAtMs"],
        "finishedAtMs": value["finishedAtMs"],
    }))
}
/// A draft as v1 takes it: the definition's own camelCase names.
fn draft_body(draft: &WorkflowDraft) -> Result<Value> {
    Ok(json!({
        "name": draft.name,
        "executionPrincipalId": draft.execution_principal_id,
        "definition": serde_json::to_value(&draft.definition).map_err(|_| invalid())?,
    }))
}

/// One inbox entry.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerNotification {
    pub id: String,
    pub cursor: i64,
    pub created_at_ms: i64,
    pub severity: String,
    pub title: String,
    pub body: String,
    pub source: String,
    pub read: bool,
    pub acknowledged: bool,
}
/// A page of the inbox. `next` continues a full page; `resume` asks for
/// newer entries later.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPage {
    pub items: Vec<ServerNotification>,
    pub next: Option<String>,
    pub resume: String,
    pub unread_count: u64,
    pub oldest_cursor: Option<i64>,
}
/// How external alerts are delivered. Sinks are configured on the Host.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSettings {
    pub configurable: bool,
    pub delivery: Vec<Value>,
}

impl Client {
    pub(crate) async fn automation_v1(&self) -> bool {
        self.native(AUTOMATION).await
    }
    async fn native_value(
        &self,
        method: Method,
        suffix: &str,
        body: Option<Value>,
        intent: Option<&str>,
        if_match: Option<&str>,
    ) -> Result<Value> {
        self.native_json(method, suffix, body, intent, if_match)
            .await?
            .ok_or_else(unsupported)
    }

    pub(crate) async fn automation_workflows_v1(
        &self,
        after: Option<&str>,
    ) -> Result<Paged<WorkflowSummary>> {
        let mut suffix = "/automations?limit=100".to_owned();
        if let Some(at) = after {
            suffix.push_str(&format!("&cursor={}", cursor(at)?));
        }
        let page = self
            .native_value(Method::GET, &suffix, None, None, None)
            .await?;
        Ok(Paged {
            items: items(&page)?.iter().map(summary).collect::<Result<_>>()?,
            next_after: next(&page)?,
        })
    }
    pub(crate) async fn automation_workflow_v1(&self, workflow: &str) -> Result<WorkflowDetail> {
        let value = self
            .native_value(
                Method::GET,
                &format!("/automations/{}", id(workflow)?),
                None,
                None,
                None,
            )
            .await?;
        Ok(WorkflowDetail {
            summary: summary(&value)?,
            definition: decode(value["definition"].clone())?,
        })
    }
    pub(crate) async fn automation_workflow_create_v1(
        &self,
        draft: &WorkflowDraft,
        enabled: bool,
        intent: &str,
    ) -> Result<WorkflowMutation> {
        let mut body = draft_body(draft)?;
        body["enabled"] = json!(enabled);
        let value = self
            .native_value(Method::POST, "/automations", Some(body), Some(intent), None)
            .await?;
        mutation(&value)
    }
    /// `PATCH automations/{id}` with the revision the change is made against.
    pub(crate) async fn automation_workflow_patch_v1(
        &self,
        workflow: &str,
        expected: u64,
        body: Value,
    ) -> Result<WorkflowMutation> {
        let value = self
            .native_value(
                Method::PATCH,
                &format!("/automations/{}", id(workflow)?),
                Some(body),
                None,
                Some(&expected.to_string()),
            )
            .await?;
        mutation(&value)
    }
    pub(crate) async fn automation_workflow_update_v1(
        &self,
        workflow: &str,
        expected: u64,
        draft: &WorkflowDraft,
    ) -> Result<WorkflowMutation> {
        self.automation_workflow_patch_v1(workflow, expected, draft_body(draft)?)
            .await
    }
    pub(crate) async fn automation_workflow_delete_v1(
        &self,
        workflow: &str,
        expected: u64,
    ) -> Result<()> {
        self.native_json(
            Method::DELETE,
            &format!("/automations/{}", id(workflow)?),
            None,
            None,
            Some(&expected.to_string()),
        )
        .await?;
        Ok(())
    }
    /// `POST automations/{id}/run`: a run straight away, or skipped while
    /// one is still going.
    pub(crate) async fn automation_workflow_run_v1(
        &self,
        workflow: &str,
        intent: &str,
    ) -> Result<ManualRunResult> {
        let workflow = id(workflow)?;
        match self
            .native_value(
                Method::POST,
                &format!("/automations/{workflow}/run"),
                Some(json!({})),
                Some(intent),
                None,
            )
            .await
        {
            Ok(operation) => Ok(ManualRunResult {
                workflow_id: workflow.to_owned(),
                run_id: Some(run(&operation)?.id),
                skipped: false,
            }),
            Err(e) if e.reason.as_deref() == Some("automation_run_skipped") => {
                Ok(ManualRunResult {
                    workflow_id: workflow.to_owned(),
                    run_id: None,
                    skipped: true,
                })
            }
            Err(e) => Err(e),
        }
    }
    /// `GET operations?kind=automation`, oldest or newest first, for one
    /// automation or all.
    pub(crate) async fn automation_runs_v1(
        &self,
        workflow: Option<&str>,
        after: Option<&str>,
        newest: bool,
    ) -> Result<Paged<RunSummary>> {
        let mut suffix = "/operations?kind=automation&limit=100".to_owned();
        if let Some(workflow) = workflow {
            suffix.push_str(&format!("&workflow={}", id(workflow)?));
        }
        if newest {
            suffix.push_str("&order=newest");
        }
        if let Some(at) = after {
            suffix.push_str(&format!("&cursor={}", cursor(at)?));
        }
        let page = self
            .native_value(Method::GET, &suffix, None, None, None)
            .await?;
        Ok(Paged {
            items: items(&page)?.iter().map(run).collect::<Result<_>>()?,
            next_after: next(&page)?,
        })
    }
    pub(crate) async fn automation_run_v1(&self, run_id: &str) -> Result<RunDetail> {
        let value = self
            .native_value(
                Method::GET,
                &format!("/operations/{OPERATION_PREFIX}{}", id(run_id)?),
                None,
                None,
                None,
            )
            .await?;
        Ok(RunDetail {
            summary: run(&value)?,
            definition: decode(value["details"]["definition"].clone())?,
        })
    }
    pub(crate) async fn automation_run_steps_v1(
        &self,
        run_id: &str,
        after: Option<&str>,
    ) -> Result<Paged<RunStep>> {
        let run_id = id(run_id)?;
        let mut suffix = format!("/operations/{OPERATION_PREFIX}{run_id}/steps?limit=100");
        if let Some(at) = after {
            suffix.push_str(&format!("&cursor={}", cursor(at)?));
        }
        let page = self
            .native_value(Method::GET, &suffix, None, None, None)
            .await?;
        Ok(Paged {
            items: items(&page)?
                .iter()
                .map(|value| step(run_id, value))
                .collect::<Result<_>>()?,
            next_after: next(&page)?,
        })
    }
    /// Drop a suspended run: `resolve {"choice":"discard"}`.
    pub(crate) async fn automation_run_discard_v1(&self, run_id: &str, intent: &str) -> Result<()> {
        self.native_json(
            Method::POST,
            &format!("/operations/{OPERATION_PREFIX}{}/resolve", id(run_id)?),
            Some(json!({"choice": "discard"})),
            Some(intent),
            None,
        )
        .await?;
        Ok(())
    }

    // ---- notifications ------------------------------------------------------

    /// `GET notifications`: entries after `cursor` (a `next` or `resume`
    /// from an earlier page), only unread ones when `unread`. Hosts without
    /// `server-notifications-v1` are `Unsupported`.
    pub async fn notifications(
        &self,
        unread: bool,
        after: Option<&str>,
    ) -> Result<NotificationPage> {
        if !self.native(NOTIFICATIONS).await {
            return Err(unsupported());
        }
        let mut suffix = format!("/notifications?unread={unread}&limit=100");
        if let Some(at) = after {
            suffix.push_str(&format!("&cursor={}", cursor(at)?));
        }
        decode(
            self.native_value(Method::GET, &suffix, None, None, None)
                .await?,
        )
    }
    /// `POST notifications/read {upTo}`: everything up to and including that
    /// entry's `cursor` is read on all the caller's devices. Answers the
    /// unread count left.
    pub async fn notifications_read(&self, up_to: i64) -> Result<u64> {
        if !self.native(NOTIFICATIONS).await {
            return Err(unsupported());
        }
        if up_to < 0 {
            return Err(invalid());
        }
        let value = self
            .native_value(
                Method::POST,
                "/notifications/read",
                Some(json!({"upTo": up_to})),
                None,
                None,
            )
            .await?;
        value["unreadCount"].as_u64().ok_or_else(unsupported)
    }
    /// `GET notifications/settings`: how external alerts are being delivered.
    pub async fn notification_settings(&self) -> Result<NotificationSettings> {
        if !self.native(NOTIFICATIONS).await {
            return Err(unsupported());
        }
        decode(
            self.native_value(Method::GET, "/notifications/settings", None, None, None)
                .await?,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn operation(state: &str) -> Value {
        json!({
            "operationId": "automation-r1", "kind": "automation", "state": state,
            "createdAtMs": 10, "finishedAtMs": null,
            "actor": {"principalId": "p1"},
            "summary": {"automationId": "w1", "automationRevision": 3,
                "trigger": {"kind": "event", "event": {"kind": "backup_failed", "profile": "daily", "errorCode": "disk_full"}},
                "currentStep": 1, "attempt": 0, "nextWakeAtMs": null},
            "outcome": null,
        })
    }

    #[test]
    fn runs_read_back_with_suspended_as_before() {
        let suspended = run(&operation("recovery_required")).unwrap();
        assert_eq!(
            (
                suspended.id.as_str(),
                suspended.state.as_str(),
                suspended.workflow_id.as_str()
            ),
            ("r1", "suspended", "w1")
        );
        assert_eq!(suspended.started_at_ms, 10);
        assert!(suspended.trigger_event.is_some());
        assert!(run(&operation("validating")).is_err());
        let mut other = operation("queued");
        other["operationId"] = json!("backup-r1");
        assert!(run(&other).is_err());
    }

    #[test]
    fn steps_keep_their_flattened_cursor() {
        let step = step(
            "r1",
            &json!({"index": 2, "attempt": 1, "state": "succeeded", "operationReference": null,
                "output": null, "errorCode": null, "startedAtMs": 1, "finishedAtMs": 2}),
        )
        .unwrap();
        assert_eq!((step.cursor.as_str(), step.run_id.as_str()), ("13", "r1"));
    }

    #[test]
    fn cursors_and_ids_are_checked_before_they_reach_a_query() {
        assert!(cursor("server.v1-automations.w_1").is_ok());
        for bad in ["", "a&b=c", "a b", "a/b", "a%2F"] {
            assert!(cursor(bad).is_err(), "{bad}");
        }
        for bad in ["", ".", "..", "a/b", "a?b"] {
            assert!(id(bad).is_err(), "{bad}");
        }
    }
}
