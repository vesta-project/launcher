//! Players, the moderation lists, console, metrics and members on native
//! `/v1/servers/{id}` routes, for Hosts that advertise `server-players-v1`,
//! `server-console-v1`, `server-metrics-v1` and `server-members-v1`. The
//! public methods keep their shapes; older Hosts keep the `manage/*` flows.
//!
//! - Moderation is one request per change, bound to the running game. An
//!   operator grant needs no confirmation step: the Host confirms it.
//! - Whitelist edits name their precondition: `If-Match` on the file's
//!   revision while the game is stopped, `expectedGeneration` while it runs.
//! - Member and role changes send the Host revision in `If-Match` instead of
//!   `expected_version` in the body.
use crate::{
    files::{OfflineWhitelistSnapshot, WhitelistReceipt},
    management::{
        Invitation, IssuedInvitation, RoleCapabilityInfo, RoleDeleteOutcome, RoleWriteOutcome,
        RolesView, ServerUser, UsersPage,
    },
    metrics::MetricsHistoryRequest,
    model::{
        from_wire, ConsolePage, Error, ErrorCode, ModerationAction, ModerationResult, PlayersView,
        Result,
    },
    Client,
};
use reqwest::Method;
use serde_json::{json, Value};

pub(crate) const PLAYERS: &str = "server-players-v1";
pub(crate) const CONSOLE: &str = "server-console-v1";
pub(crate) const METRICS: &str = "server-metrics-v1";
pub(crate) const MEMBERS: &str = "server-members-v1";

const DAY_MS: i64 = 86_400_000;

fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn text(value: &Value, key: &str) -> Result<String> {
    value[key]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(unsupported)
}
fn sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
/// A Host revision as it travels in `If-Match`: decimal.
fn host_revision(value: &str) -> Result<&str> {
    value
        .parse::<u64>()
        .ok()
        .filter(|n| n.to_string() == value)
        .map(|_| value)
        .ok_or_else(invalid)
}

/// The native console page as the launcher's page: `next` reads older
/// lines (the old `previous_cursor`), `forwardCursor` newer ones.
pub(crate) fn console_page(value: Value) -> Result<ConsolePage> {
    if !value["items"].is_array() {
        return Err(unsupported());
    }
    from_wire(json!({
        "items": value["items"],
        "next_cursor": value["forwardCursor"],
        "latest_cursor": value["latestCursor"],
        "previous_cursor": value["next"],
    }))
}

/// The `step` (milliseconds) a history request asks for, so the Host picks
/// the same stored resolution the request names and about `max_points`.
pub(crate) fn metrics_step(request: &MetricsHistoryRequest) -> i64 {
    let span = (request.to - request.from).max(0);
    let points = i64::try_from(request.max_points.max(2) - 1).unwrap_or(1);
    let even = (span + points - 1) / points;
    let (low, high) = match request.resolution.as_str() {
        "raw" => (1_000, 299_999),
        "5m" => (300_000, DAY_MS - 1),
        "daily" => (DAY_MS, 30 * DAY_MS),
        _ => (1_000, 30 * DAY_MS),
    };
    even.clamp(low, high)
}

/// The summary's latest sample in the shape `metrics/current` had: one
/// timestamp and one value per series.
pub(crate) fn current_columns(metrics: &Value) -> Value {
    let Some(sample) = metrics.get("sample").filter(|s| s.is_object()) else {
        return json!({"timestamps": [], "series": {}});
    };
    let series = sample["values"]
        .as_object()
        .map(|values| {
            values
                .iter()
                .map(|(name, value)| (name.clone(), json!({"avg": [value]})))
                .collect::<serde_json::Map<_, _>>()
        })
        .unwrap_or_default();
    json!({"timestamps": [sample["sampledAtMs"]], "series": series})
}

impl Client {
    // ---- players and moderation -------------------------------------------

    pub(crate) async fn players_v1(&self) -> Result<PlayersView> {
        let v = self
            .request(
                Method::GET,
                &self.native_route("/players"),
                None,
                None,
                true,
                "players.view",
            )
            .await?;
        if v["known"] != true {
            return Ok(PlayersView::Unknown { known: false });
        }
        Ok(PlayersView::Known {
            known: true,
            generation: text(&v, "generation")?,
            player_count: v["playerCount"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .ok_or_else(unsupported)?,
            revision: v["revision"].as_str().map(str::to_owned),
            names: v["items"]
                .as_array()
                .ok_or_else(unsupported)?
                .iter()
                .filter_map(|v| v["name"].as_str().map(str::to_owned))
                .collect(),
        })
    }
    pub(crate) async fn player_list_v1<T: serde::de::DeserializeOwned>(
        &self,
        kind: &str,
    ) -> Result<Vec<T>> {
        let v = self
            .request(
                Method::GET,
                &self.native_route(&format!("/{kind}")),
                None,
                None,
                true,
                "players.view",
            )
            .await?;
        from_wire(v.get("items").cloned().ok_or_else(unsupported)?)
    }
    /// One moderation change for the running game. `action` is already
    /// checked by the caller.
    pub(crate) async fn moderate_v1(
        &self,
        action: &ModerationAction,
        expected: &str,
        intent: &str,
    ) -> Result<ModerationResult> {
        let target = json!({"expectedGeneration": expected});
        let (method, suffix, body) = match action {
            ModerationAction::Kick { player, reason } => {
                let mut body = target;
                if let Some(reason) = reason {
                    body["reason"] = json!(reason);
                }
                (Method::POST, format!("/players/{player}/kick"), body)
            }
            ModerationAction::Kill { player } => {
                (Method::POST, format!("/players/{player}/kill"), target)
            }
            ModerationAction::Lightning { player } => {
                (Method::POST, format!("/players/{player}/lightning"), target)
            }
            ModerationAction::Ban {
                player,
                reason,
                duration_seconds,
            } => {
                let mut body = target;
                if let Some(reason) = reason {
                    body["reason"] = json!(reason);
                }
                if let Some(seconds) = duration_seconds {
                    body["durationSeconds"] = json!(seconds);
                }
                (Method::PUT, format!("/bans/{player}"), body)
            }
            ModerationAction::Pardon { player } => {
                (Method::DELETE, format!("/bans/{player}"), target)
            }
            ModerationAction::Op { player } => (Method::PUT, format!("/ops/{player}"), target),
            ModerationAction::Deop { player } => (Method::DELETE, format!("/ops/{player}"), target),
            // Whitelist changes have their own routes and preconditions.
            ModerationAction::WhitelistAdd { .. } | ModerationAction::WhitelistRemove { .. } => {
                return Err(invalid())
            }
        };
        let capability = if matches!(
            action,
            ModerationAction::Op { .. } | ModerationAction::Deop { .. }
        ) {
            "players.operator"
        } else {
            "players.moderate"
        };
        let operation = self
            .submit_native(
                method,
                &suffix,
                "players.moderate",
                body,
                intent,
                capability,
            )
            .await?;
        Ok(ModerationResult::Operation { operation })
    }

    // ---- whitelist ----------------------------------------------------------

    /// The whitelist and its file revision (`None` before there is a file).
    pub(crate) async fn offline_whitelist_v1(&self) -> Result<OfflineWhitelistSnapshot> {
        let value = self
            .native_json(Method::GET, "/whitelist", None, None, None)
            .await?
            .ok_or_else(unsupported)?;
        // Callers who may not edit the file are not given its revision.
        let revision = value["revision"]
            .as_str()
            .ok_or_else(|| Error::new(ErrorCode::Forbidden))?;
        Ok(OfflineWhitelistSnapshot {
            items: from_wire(value["items"].clone())?,
            sha256: (revision != "absent")
                .then(|| revision.to_owned())
                .filter(|r| sha256(r)),
        })
    }
    /// Edit `whitelist.json` while the game is stopped; the new revision.
    pub(crate) async fn offline_whitelist_update_v1(
        &self,
        player: &str,
        add: bool,
        expected: Option<&str>,
    ) -> Result<String> {
        let method = if add { Method::PUT } else { Method::DELETE };
        let value = self
            .native_json(
                method,
                &format!("/whitelist/{player}"),
                None,
                None,
                Some(expected.unwrap_or("absent")),
            )
            .await;
        self.transport.invalidate_reads();
        let unknown = || Error::new(ErrorCode::OutcomeUnknown);
        let value = value?.ok_or_else(unknown)?;
        value["revision"]
            .as_str()
            .filter(|r| sha256(r))
            .map(str::to_owned)
            .ok_or_else(unknown)
    }
    /// Keep a whitelist change for the running game; the change id.
    pub(crate) async fn startup_whitelist_update_v1(
        &self,
        player: &str,
        add: bool,
        generation: &str,
        intent: &str,
    ) -> Result<String> {
        let method = if add { Method::PUT } else { Method::DELETE };
        let value = self
            .native_json(
                method,
                &format!("/whitelist/{player}"),
                Some(json!({"expectedGeneration": generation})),
                Some(intent),
                None,
            )
            .await;
        self.transport.invalidate_reads();
        let unknown = || Error::new(ErrorCode::OutcomeUnknown);
        let value = value?.ok_or_else(unknown)?;
        let id = value["changeId"].as_str().ok_or_else(unknown)?;
        uuid::Uuid::parse_str(id).map_err(|_| unknown())?;
        Ok(id.to_owned())
    }
    pub(crate) async fn whitelist_changes_v1(
        &self,
        ids: &[String],
    ) -> Result<Vec<WhitelistReceipt>> {
        let value = self
            .native_json(
                Method::GET,
                &format!("/whitelist/changes?ids={}", ids.join(",")),
                None,
                None,
                None,
            )
            .await?
            .ok_or_else(unsupported)?;
        from_wire(value.get("items").cloned().ok_or_else(unsupported)?)
    }

    // ---- console ------------------------------------------------------------

    pub(crate) async fn console_get_v1(
        &self,
        query: &str,
        interactive: bool,
    ) -> Result<ConsolePage> {
        console_page(
            self.request(
                Method::GET,
                &self.native_route(&format!("/console?{query}")),
                None,
                None,
                interactive,
                "console.read",
            )
            .await?,
        )
    }
    pub(crate) async fn console_send_v1(
        &self,
        line: &str,
        expected: &str,
        intent: &str,
    ) -> Result<crate::model::ServerOperation> {
        self.submit_native(
            Method::POST,
            "/console",
            "console.command",
            json!({"command": line, "expectedGeneration": expected}),
            intent,
            "console.write",
        )
        .await
    }

    // ---- metrics ------------------------------------------------------------

    pub(crate) async fn metrics_history_v1(
        &self,
        request: &MetricsHistoryRequest,
    ) -> Result<Value> {
        let mut path = format!(
            "/metrics?series={}&from={}&to={}&step={}",
            request.series.join(","),
            request.from,
            request.to,
            metrics_step(request)
        );
        if let Some(after) = &request.after {
            path.push_str(&format!("&after={after}"));
        }
        let mut value = self
            .request(
                Method::GET,
                &self.native_route(&path),
                None,
                None,
                true,
                "metrics.view",
            )
            .await?;
        // The native cursor is a decimal string.
        let cursor = value["cursor"]
            .as_str()
            .and_then(|c| c.parse::<i64>().ok())
            .ok_or_else(unsupported)?;
        value["cursor"] = json!(cursor);
        Ok(value)
    }
    /// The latest sample from the server summary, as `metrics/current`'s
    /// columns. Empty columns when there is none yet.
    pub async fn metrics_now(&self) -> Result<Value> {
        if !self.native(METRICS).await {
            return self.get("metrics/current", false, "metrics.view").await;
        }
        let summary = self
            .request(
                Method::GET,
                &self.native_route(""),
                None,
                None,
                false,
                "metrics.view",
            )
            .await?;
        if summary["metrics"].is_null() {
            return Err(Error::new(ErrorCode::Forbidden));
        }
        Ok(current_columns(&summary["metrics"]))
    }

    // ---- members, roles and invitations ------------------------------------

    pub(crate) async fn users_v1(&self, offset: u32) -> Result<UsersPage> {
        let value = self
            .request(
                Method::GET,
                &self.native_route(&format!("/members?limit=100&cursor=m{offset}")),
                None,
                None,
                true,
                "principals.view",
            )
            .await?;
        let revision = text(&value, "revision")?;
        let users = value["items"]
            .as_array()
            .ok_or_else(unsupported)?
            .iter()
            .map(|row| {
                let mut row = row.clone();
                row["version"] = json!(revision);
                row
            })
            .collect::<Vec<_>>();
        let next = match value["next"].as_str() {
            None => None,
            Some(next) => Some(
                next.strip_prefix('m')
                    .and_then(|n| n.parse::<u32>().ok())
                    .filter(|n| *n > offset)
                    .ok_or_else(unsupported)?,
            ),
        };
        from_wire(json!({"users": users, "next_offset": next}))
    }
    pub(crate) async fn roles_view_v1(&self) -> Result<RolesView> {
        let value = self
            .request(
                Method::GET,
                &self.native_route("/roles"),
                None,
                None,
                true,
                "principals.view",
            )
            .await?;
        from_wire(json!({"version": value["revision"], "roles": value["items"]}))
    }
    pub(crate) async fn role_capabilities_v1(&self) -> Result<Vec<RoleCapabilityInfo>> {
        let value = self
            .request(
                Method::GET,
                &self.native_route("/roles/capabilities"),
                None,
                None,
                true,
                "",
            )
            .await?;
        from_wire(value["items"].clone())
    }
    /// One role or membership change under the Host revision `expected`.
    async fn member_write(
        &self,
        method: Method,
        suffix: &str,
        body: Option<Value>,
        intent: &str,
        expected: &str,
    ) -> Result<Value> {
        let expected = host_revision(expected)?;
        let value = self
            .native_json(method, suffix, body, Some(intent), Some(expected))
            .await;
        self.transport.invalidate_reads();
        value?.ok_or_else(|| Error::new(ErrorCode::OutcomeUnknown))
    }
    /// A role write's reply as the old outcome: `{version, role}`.
    fn role_outcome(value: &Value) -> Result<RoleWriteOutcome> {
        from_wire(json!({"version": value["revision"], "role": value["role"]}))
    }
    pub(crate) async fn role_write_v1(
        &self,
        method: Method,
        suffix: &str,
        body: Option<Value>,
        expected: &str,
        intent: &str,
    ) -> Result<RoleWriteOutcome> {
        let value = self
            .member_write(method, suffix, body, intent, expected)
            .await?;
        Self::role_outcome(&value)
    }
    pub(crate) async fn role_delete_v1(
        &self,
        id: &str,
        expected: &str,
        intent: &str,
    ) -> Result<RoleDeleteOutcome> {
        let value = self
            .member_write(
                Method::DELETE,
                &format!("/roles/{id}"),
                None,
                intent,
                expected,
            )
            .await?;
        from_wire(json!({"version": value["revision"], "id": value["id"]}))
    }
    /// `PUT members/{id}/roles` or `overrides`; the member's row.
    pub(crate) async fn member_change_v1(
        &self,
        id: &str,
        part: &str,
        body: Value,
        expected: &str,
        intent: &str,
    ) -> Result<ServerUser> {
        let mut value = self
            .member_write(
                Method::PUT,
                &format!("/members/{id}/{part}"),
                Some(body),
                intent,
                expected,
            )
            .await?;
        value["version"] = value["revision"].clone();
        if let Some(row) = value.as_object_mut() {
            row.remove("revision");
        }
        from_wire(value)
    }
    pub(crate) async fn invitations_v1(&self) -> Result<Vec<Invitation>> {
        let value = self
            .request(
                Method::GET,
                &self.native_route("/invitations"),
                None,
                None,
                true,
                "invitations.create",
            )
            .await?;
        value["items"]
            .as_array()
            .ok_or_else(unsupported)?
            .iter()
            .map(|row| {
                let mut row = row.clone();
                row["createdBy"] = row
                    .pointer("/createdBy/displayName")
                    .cloned()
                    .unwrap_or(Value::Null);
                from_wire(row)
            })
            .collect()
    }
    pub(crate) async fn invitation_create_v1(
        &self,
        role: &str,
        expires_minutes: u16,
        intent: &str,
        multi_use: bool,
        max_uses: Option<u32>,
    ) -> Result<IssuedInvitation> {
        let mut body = json!({"role": role, "expiresMinutes": expires_minutes});
        if multi_use {
            body["multiUse"] = json!(true);
            body["maxUses"] = json!(max_uses);
        }
        let value = self
            .native_json(Method::POST, "/invitations", Some(body), Some(intent), None)
            .await?
            .ok_or_else(|| Error::new(ErrorCode::OutcomeUnknown))?;
        from_wire(value)
    }
    pub(crate) async fn invitation_revoke_v1(&self, id: &str, intent: &str) -> Result<()> {
        self.native_json(
            Method::DELETE,
            &format!("/invitations/{id}"),
            None,
            Some(intent),
            None,
        )
        .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(resolution: &str, span: i64, max_points: usize) -> MetricsHistoryRequest {
        MetricsHistoryRequest {
            series: vec!["tps".into()],
            from: 0,
            to: span,
            resolution: resolution.into(),
            max_points,
            after: None,
        }
    }
    #[test]
    fn steps_keep_the_requested_resolution() {
        // 15 minutes at 10 seconds: raw.
        assert_eq!(metrics_step(&request("raw", 900_000, 91)), 10_000);
        // Never below a second, never past raw's range.
        assert_eq!(metrics_step(&request("raw", 10_000, 2000)), 1_000);
        assert_eq!(metrics_step(&request("raw", 7 * DAY_MS, 10)), 299_999);
        // A day in five-minute buckets.
        assert_eq!(metrics_step(&request("5m", DAY_MS, 289)), 300_000);
        assert_eq!(metrics_step(&request("daily", 90 * DAY_MS, 91)), DAY_MS);
        assert_eq!(metrics_step(&request("auto", 0, 1)), 1_000);
    }
    #[test]
    fn console_pages_map_their_cursors() {
        let page = console_page(json!({
            "items": [], "next": "older", "forwardCursor": "newer", "latestCursor": "latest"
        }))
        .unwrap();
        assert_eq!(page.previous_cursor.as_deref(), Some("older"));
        assert_eq!(page.next_cursor.as_deref(), Some("newer"));
        assert_eq!(page.latest_cursor, "latest");
        assert!(console_page(json!({"next": null})).is_err());
    }
    #[test]
    fn the_summary_sample_reads_as_current_columns() {
        let columns = current_columns(&json!({
            "sample": {"sampledAtMs": 5, "values": {"tps": 20.0, "game_cpu_percent": null}},
            "revision": "3", "lastAtMs": 5
        }));
        assert_eq!(columns["timestamps"], json!([5]));
        assert_eq!(columns["series"]["tps"]["avg"], json!([20.0]));
        assert_eq!(columns["series"]["game_cpu_percent"]["avg"], json!([null]));
        assert_eq!(
            current_columns(&json!({"sample": null}))["timestamps"],
            json!([])
        );
    }
}
