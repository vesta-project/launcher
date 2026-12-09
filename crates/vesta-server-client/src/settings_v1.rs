//! The per-server settings documents under `/v1/servers/{id}`: `appearance`,
//! `motd`, `sleep`, `eula`, `properties` and `storage`, each advertised by
//! its own capability. Every document has its own revision, and every write
//! sends `If-Match` with the revision the caller read, so a concurrent change
//! is a stale target, never overwritten. A write sent again with the same
//! revision and body returns the first result. There are no confirmation
//! tokens. Older Hosts keep the `manage/*` flows. Java is in `software_v1.rs`.
use crate::{
    branding::{BrandingPatch, ServerBranding},
    files::{PropertiesUpdateResult, ServerProperties},
    hosting::EulaState,
    model::{from_wire, Error, ErrorCode, Result},
    presence::{
        MotdDocument, MotdPolicyView, MotdPreview, SleepPolicy, SleepPolicyView, StatePresentation,
        STATES,
    },
    Client,
};
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

pub(crate) const APPEARANCE: &str = "server-appearance-v1";
pub(crate) const MOTD: &str = "server-motd-v1";
pub(crate) const SLEEP: &str = "server-sleep-v1";
pub(crate) const EULA: &str = "server-eula-v1";
pub(crate) const PROPERTIES: &str = "server-properties-v1";
pub(crate) const STORAGE: &str = "server-storage-v1";

fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
/// A revision as a document carries it: short, printable, no quotes.
fn revision(value: &Value) -> Result<String> {
    value
        .as_str()
        .filter(|r| {
            !r.is_empty() && r.len() <= 128 && r.bytes().all(|b| b.is_ascii_graphic() && b != b'"')
        })
        .map(str::to_owned)
        .ok_or_else(unsupported)
}
/// A decimal revision the caller sends back (`0` is "never saved").
fn decimal(value: &str) -> Result<&str> {
    value
        .parse::<u64>()
        .ok()
        .filter(|n| n.to_string() == value)
        .map(|_| value)
        .ok_or_else(invalid)
}
/// A server.properties or EULA revision: 64 lowercase hex characters.
fn sha256(value: &str) -> Result<&str> {
    (value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
    .then_some(value)
    .ok_or_else(invalid)
}

/// The native MOTD document as the launcher's view: lifecycle names stay as
/// map keys (`crash_loop`), and revision `"0"` means never saved.
fn motd_view(value: &Value) -> Result<MotdPolicyView> {
    let states = value["states"]
        .as_object()
        .ok_or_else(unsupported)?
        .iter()
        .map(|(state, p)| {
            serde_json::from_value::<StatePresentation>(p.clone())
                .map(|p| (state.clone(), p))
                .map_err(|_| unsupported())
        })
        .collect::<Result<BTreeMap<_, _>>>()?;
    if states.len() != STATES.len() || !STATES.iter().all(|s| states.contains_key(*s)) {
        return Err(unsupported());
    }
    let revision = revision(&value["revision"])?;
    decimal(&revision).map_err(|_| unsupported())?;
    Ok(MotdPolicyView {
        document: MotdDocument {
            states,
            normal_icon_png: serde_json::from_value(value["normalIconPng"].clone())
                .map_err(|_| unsupported())?,
            login_message: value["loginMessage"]
                .as_str()
                .ok_or_else(unsupported)?
                .into(),
        },
        revision: (revision != "0").then_some(revision),
    })
}
/// The whole document as a native MOTD patch (every state replaced).
fn motd_body(document: &MotdDocument) -> Result<Value> {
    // The old wire check: all nine states, with the same defaults.
    document.wire()?;
    let states: Map<String, Value> = document
        .states
        .iter()
        .map(|(state, p)| {
            (
                state.clone(),
                json!({
                    "template": p.template,
                    "versionName": p.version_name.as_deref().unwrap_or("Vesta"),
                    "maximumPlayers": p.maximum_players.unwrap_or(0),
                    "iconPng": p.icon_png,
                }),
            )
        })
        .collect();
    Ok(json!({
        "states": states,
        "normalIconPng": document.normal_icon_png,
        "loginMessage": document.login_message,
    }))
}
fn sleep_view(value: &Value) -> Result<SleepPolicyView> {
    let number = |key: &str| {
        value[key]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .ok_or_else(unsupported)
    };
    let flag = |key: &str| value[key].as_bool().ok_or_else(unsupported);
    let revision = revision(&value["revision"])?
        .parse::<i64>()
        .map_err(|_| unsupported())?;
    Ok(SleepPolicyView {
        policy: SleepPolicy {
            // Startup is part of the server settings on these Hosts.
            on_agent_start: None,
            enabled: flag("enabled")?,
            offline_status: flag("offlineStatus")?,
            wake_on_join: flag("wakeOnJoin")?,
            idle_seconds: number("idleSeconds")?,
            warning_seconds: number("warningSeconds")?,
            start_cooldown_seconds: number("startCooldownSeconds")?,
        },
        revision,
        sleep_blocker: serde_json::from_value(value["blocker"].clone())
            .map_err(|_| unsupported())?,
    })
}
fn properties_view(value: &Value) -> Result<ServerProperties> {
    let revision = revision(&value["revision"])?;
    sha256(&revision).map_err(|_| unsupported())?;
    Ok(ServerProperties {
        values: serde_json::from_value(value["values"].clone()).map_err(|_| unsupported())?,
        sha256: revision,
    })
}

impl Client {
    async fn document(&self, suffix: &str) -> Result<Value> {
        self.native_json(Method::GET, suffix, None, None, None)
            .await?
            .ok_or_else(unsupported)
    }
    async fn write(
        &self,
        method: Method,
        suffix: &str,
        body: Value,
        if_match: &str,
    ) -> Result<Value> {
        self.native_json(method, suffix, Some(body), None, Some(if_match))
            .await?
            .ok_or_else(|| Error::new(ErrorCode::OutcomeUnknown))
    }

    // ---- appearance ---------------------------------------------------------

    pub(crate) async fn appearance_v1(&self) -> Result<ServerBranding> {
        from_wire(self.document("/appearance").await?)
    }
    pub(crate) async fn appearance_update_v1(
        &self,
        patch: &BrandingPatch,
        expected: &str,
    ) -> Result<ServerBranding> {
        // The old checks: a decimal revision and at least one change.
        patch.wire(expected)?;
        let mut body = json!({});
        if let Some(name) = &patch.name {
            body["name"] = json!(name);
        }
        if let Some(description) = &patch.description {
            body["description"] = json!(description);
        }
        if let Some(source) = patch.icon_source {
            body["iconSource"] = json!(source);
        }
        from_wire(
            self.write(Method::PATCH, "/appearance", body, expected)
                .await?,
        )
    }

    // ---- MOTD -----------------------------------------------------------------

    pub(crate) async fn motd_v1(&self) -> Result<MotdPolicyView> {
        motd_view(&self.document("/motd").await?)
    }
    pub(crate) async fn motd_update_v1(
        &self,
        document: &MotdDocument,
        expected: Option<&str>,
    ) -> Result<MotdPolicyView> {
        let body = motd_body(document)?;
        let expected = decimal(expected.unwrap_or("0"))?;
        let value = self.write(Method::PATCH, "/motd", body, expected).await?;
        motd_view(&value).map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }
    /// How `document` (unsaved) renders in `state`. Nothing is saved.
    pub(crate) async fn motd_preview_v1(
        &self,
        state: &str,
        document: &MotdDocument,
    ) -> Result<MotdPreview> {
        let body = json!({"state": state, "document": motd_body(document)?});
        let value = self
            .native_json(Method::POST, "/motd/preview", Some(body), None, None)
            .await?
            .ok_or_else(unsupported)?;
        let preview = &value["preview"];
        // The rendering is the same as the old route's, in camelCase.
        MotdPreview::from_agent(json!({
            "preview": {
                "description": preview["description"],
                "plain_lines": preview["plainLines"],
                "favicon_data_uri": preview["faviconDataUri"],
            },
            "placeholders": value["placeholders"],
        }))
    }

    // ---- sleep ----------------------------------------------------------------

    pub(crate) async fn sleep_v1(&self) -> Result<SleepPolicyView> {
        sleep_view(&self.document("/sleep").await?)
    }
    pub(crate) async fn sleep_update_v1(
        &self,
        policy: &SleepPolicy,
        expected: i64,
    ) -> Result<SleepPolicyView> {
        policy.wire()?;
        if expected < 0 {
            return Err(invalid());
        }
        let body = json!({
            "enabled": policy.enabled,
            "offlineStatus": policy.offline_status,
            "wakeOnJoin": policy.wake_on_join,
            "idleSeconds": policy.idle_seconds,
            "warningSeconds": policy.warning_seconds,
            "startCooldownSeconds": policy.start_cooldown_seconds,
        });
        let value = self
            .write(Method::PATCH, "/sleep", body, &expected.to_string())
            .await?;
        sleep_view(&value).map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }

    // ---- EULA -----------------------------------------------------------------

    async fn eula_document(&self) -> Result<(bool, String)> {
        let value = self.document("/eula").await?;
        let accepted = value["accepted"].as_bool().ok_or_else(unsupported)?;
        Ok((accepted, revision(&value["revision"])?))
    }
    pub(crate) async fn eula_v1(&self) -> Result<EulaState> {
        Ok(EulaState {
            accepted: self.eula_document().await?.0,
        })
    }
    /// Records exactly the answer the person gave, over the file as it is
    /// now. The answer is never implied by any other change.
    pub(crate) async fn set_eula_v1(&self, accepted: bool) -> Result<EulaState> {
        let (_, current) = self.eula_document().await?;
        let value = self
            .write(
                Method::PUT,
                "/eula",
                json!({"accepted": accepted}),
                &current,
            )
            .await?;
        Ok(EulaState {
            accepted: value["accepted"]
                .as_bool()
                .ok_or_else(|| Error::new(ErrorCode::OutcomeUnknown))?,
        })
    }

    // ---- server.properties ----------------------------------------------------

    pub(crate) async fn properties_v1(&self) -> Result<ServerProperties> {
        properties_view(&self.document("/properties").await?)
    }
    /// One request over the revision read; a change that weakens security
    /// applies too (the settings screen warns while it is edited).
    pub(crate) async fn properties_update_v1(
        &self,
        changes: BTreeMap<String, Value>,
        expected: &str,
    ) -> Result<PropertiesUpdateResult> {
        sha256(expected)?;
        let value = self
            .write(
                Method::PATCH,
                "/properties",
                json!({"values": changes}),
                expected,
            )
            .await?;
        let view = properties_view(&value).map_err(|_| Error::new(ErrorCode::OutcomeUnknown))?;
        Ok(PropertiesUpdateResult::Applied {
            sha256: view.sha256,
            restart_needed: value["restartNeeded"] != false,
        })
    }

    // ---- storage --------------------------------------------------------------

    /// This server's disk use from the last measurement (`storage.view`):
    /// `measuredAt`, `bytes`, `parts`, `volume` and the largest folders.
    pub async fn server_storage(&self) -> Result<Value> {
        let value = if self.native(STORAGE).await {
            self.document("/storage").await?
        } else {
            from_wire(self.get("storage", true, "storage.view").await?)?
        };
        if !value.is_object() {
            return Err(unsupported());
        }
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn presentation() -> Value {
        json!({"template": "A Minecraft Server", "versionName": "Vesta", "maximumPlayers": 0, "iconPng": null})
    }
    fn motd(revision: &str) -> Value {
        let states: Map<String, Value> = STATES
            .iter()
            .map(|s| ((*s).to_owned(), presentation()))
            .collect();
        json!({"revision": revision, "states": states, "normalIconPng": null,
            "loginMessage": "Back soon", "placeholders": ["server_name"]})
    }

    #[test]
    fn motd_keeps_lifecycle_keys_and_reads_zero_as_never_saved() {
        let view = motd_view(&motd("0")).unwrap();
        assert_eq!(view.revision, None);
        assert!(view.document.states.contains_key("crash_loop"));
        assert_eq!(
            view.document.states["crash_loop"].version_name.as_deref(),
            Some("Vesta")
        );
        assert_eq!(
            motd_view(&motd("12")).unwrap().revision.as_deref(),
            Some("12")
        );
        let mut missing = motd("1");
        missing["states"]
            .as_object_mut()
            .unwrap()
            .remove("crash_loop");
        assert!(motd_view(&missing).is_err());
        let body = motd_body(&view.document).unwrap();
        assert_eq!(body["states"]["crash_loop"]["versionName"], "Vesta");
        assert_eq!(body["loginMessage"], "Back soon");
        assert!(body.get("login_message").is_none());
    }

    #[test]
    fn sleep_reads_the_native_document() {
        let view = sleep_view(
            &json!({"revision": "4", "enabled": true, "offlineStatus": true,
            "wakeOnJoin": false, "idleSeconds": 900, "warningSeconds": 30,
            "startCooldownSeconds": 60, "gamePortKnown": true,
            "blocker": {"reason": "counting_down", "remainingSeconds": 12}}),
        )
        .unwrap();
        assert_eq!(view.revision, 4);
        assert_eq!(view.policy.idle_seconds, 900);
        assert!(view.policy.on_agent_start.is_none());
        assert_eq!(
            view.sleep_blocker,
            Some(crate::presence::SleepBlocker::CountingDown {
                remaining_seconds: 12
            })
        );
        assert!(sleep_view(&json!({"revision": "x"})).is_err());
    }

    #[test]
    fn revisions_are_checked_before_they_are_sent() {
        assert!(decimal("0").is_ok() && decimal("17").is_ok());
        for bad in ["", "-1", "01", "1 ", "\"1\""] {
            assert!(decimal(bad).is_err(), "{bad}");
        }
        assert!(sha256(&"a".repeat(64)).is_ok());
        assert!(sha256(&"A".repeat(64)).is_err());
        assert!(revision(&json!("absent")).is_ok());
        assert!(revision(&json!("a\"b")).is_err());
        assert!(revision(&json!(3)).is_err());
    }
}
