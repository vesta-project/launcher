//! Content on native `/v1/servers/{id}/content` routes, for Hosts that
//! advertise `server-content-v1`. The public methods in `content.rs` keep
//! their shapes; older Hosts keep the `manage/content/*` flows.
//!
//! - An item is named by its path, percent-encoded as one segment.
//! - A change sends the item's SHA-256 in `If-Match`; the Host checks it
//!   before staging anything.
//! - Every change is an operation (`content-<changeId>`), read back here as
//!   the `ContentChange` the screen already shows.
//! - An update is planned, then applied with the plan's digest. The row's
//!   "Update to version X" is the review, so both happen in one call.
use crate::{
    content::{ContentChange, ContentInstall, ContentInventory, ContentMutation, ContentProvider},
    model::{from_wire, Error, ErrorCode, Result},
    Client,
};
use reqwest::Method;
use serde_json::{json, Value};

pub(crate) const CONTENT: &str = "server-content-v1";
/// Content changes carry this prefix in the operations collection.
const OPERATION_PREFIX: &str = "content-";
/// Items per inventory page (the Host's most).
const PAGE: usize = 500;
/// Pages read before giving up on a listing that keeps changing.
const MAX_PAGES: usize = 300;

fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}

/// An item id: the path with everything but unreserved characters
/// percent-encoded, so it is one path segment.
pub(crate) fn item_id(path: &str) -> Result<String> {
    if path.is_empty() || path.len() > 1024 || path.chars().any(char::is_control) {
        return Err(invalid());
    }
    let mut out = String::with_capacity(path.len() + 8);
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    // A dot segment would name another route.
    if matches!(out.as_str(), "." | "..") {
        return Err(invalid());
    }
    Ok(out)
}
fn sha256(value: &str) -> Result<&str> {
    (value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
    .then_some(value)
    .ok_or_else(invalid)
}
/// An opaque Host cursor, as it may travel in a query.
fn cursor(value: &str) -> Result<&str> {
    (!value.is_empty()
        && value.len() <= 512
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')))
    .then_some(value)
    .ok_or_else(unsupported)
}

/// One native inventory item in the launcher's shape.
fn entry(item: &Value) -> Result<Value> {
    let pending_id = match &item["pendingOperationId"] {
        Value::Null => None,
        Value::String(id) => Some(
            id.strip_prefix(OPERATION_PREFIX)
                .ok_or_else(unsupported)?
                .to_owned(),
        ),
        _ => return Err(unsupported()),
    };
    // `size` may arrive as a decimal string or a number.
    let size = match &item["size"] {
        Value::String(size) => size.clone(),
        Value::Number(size) => size.to_string(),
        _ => return Err(unsupported()),
    };
    Ok(json!({
        "kind": item["kind"],
        "path": item["path"],
        "filename": item["filename"],
        "size": size,
        "enabled": item["enabled"],
        "sha256": item["sha256"],
        "provider": item["provider"],
        "displayProvider": item["displayProvider"],
        "declared": item["declared"],
        "modpackOwned": item["modpackOwned"].as_bool().unwrap_or(false),
        "pending": item["pending"],
        "pendingId": pending_id,
        "pendingError": item["pendingError"],
    }))
}

/// A content operation as the change the screen follows: `pending` while it
/// waits for the game to stop, `applied` once done, `cancelled` if dropped.
pub(crate) fn change(operation: &Value) -> Result<ContentChange> {
    let id = operation["operationId"]
        .as_str()
        .and_then(|id| id.strip_prefix(OPERATION_PREFIX))
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        .ok_or_else(unsupported)?;
    let action = operation["kind"]
        .as_str()
        .and_then(|kind| kind.strip_prefix("content."))
        .filter(|action| {
            matches!(
                *action,
                "install" | "update" | "remove" | "enable" | "disable"
            )
        })
        .ok_or_else(unsupported)?;
    let state = match operation["state"].as_str() {
        Some("queued") => "pending",
        Some("succeeded") => "applied",
        Some("cancelled") => "cancelled",
        _ => return Err(unsupported()),
    };
    let text = |value: &Value| value.as_str().map(str::to_owned);
    Ok(ContentChange {
        id: id.to_owned(),
        state: state.into(),
        pending: (state == "pending").then(|| action.to_owned()),
        path: text(&operation["summary"]["path"]).ok_or_else(unsupported)?,
        error: text(&operation["outcome"]["code"]),
        trash_path: text(&operation["result"]["trashPath"]),
        trash_id: text(&operation["result"]["trashId"]),
    })
}

impl Client {
    pub(crate) async fn content_v1(&self) -> bool {
        self.native(CONTENT).await
    }

    /// `GET content`, every page. A listing that changes between pages is
    /// read again from the start.
    pub(crate) async fn content_inventory_v1(&self, summary: bool) -> Result<ContentInventory> {
        let view = if summary { "summary" } else { "full" };
        'listing: for _ in 0..3 {
            let mut items = Vec::new();
            let mut next: Option<String> = None;
            for _ in 0..MAX_PAGES {
                let mut suffix = format!("/content?view={view}&limit={PAGE}");
                if let Some(at) = &next {
                    suffix.push_str(&format!("&cursor={}", cursor(at)?));
                }
                let page = match self
                    .native_json(Method::GET, &suffix, None, None, None)
                    .await
                {
                    Ok(page) => page.ok_or_else(unsupported)?,
                    Err(e) if e.reason.as_deref() == Some("cursor_stale") => continue 'listing,
                    Err(e) => return Err(e),
                };
                for item in page["items"].as_array().ok_or_else(unsupported)? {
                    items.push(entry(item)?);
                }
                if items.len() > 131_072 {
                    return Err(unsupported());
                }
                match &page["next"] {
                    Value::Null => {
                        return from_wire(json!({
                            "deferredWrites": page["deferredWrites"],
                            "needsRestart": page["needsRestart"],
                            "items": items,
                            "capabilities": page["capabilities"],
                            "minecraftVersion": page["minecraftVersion"],
                            "software": page["software"],
                            "truncated": page["truncated"],
                        }));
                    }
                    Value::String(at) => next = Some(at.clone()),
                    _ => return Err(unsupported()),
                }
            }
            return Err(unsupported());
        }
        Err(Error::new(ErrorCode::ServerBusy))
    }

    /// `POST content` (an install), or an update planned and applied at
    /// once: the row's "Update to version X" is the review.
    pub(crate) async fn content_install_v1(
        &self,
        input: ContentInstall,
        intent: &str,
    ) -> Result<ContentChange> {
        let Some(path) = input.path.as_deref() else {
            let body = json!({
                "kind": input.kind,
                "provider": input.provider,
                "projectId": input.project_id,
                "versionId": input.version_id,
            });
            let value = self
                .native_json(Method::POST, "/content", Some(body), Some(intent), None)
                .await?
                .ok_or_else(unsupported)?;
            return change(&value);
        };
        let expected = sha256(input.expected_sha256.as_deref().ok_or_else(invalid)?)?;
        let plan = self
            .native_json(
                Method::POST,
                "/content/plans",
                Some(json!({"updates": [{
                    "itemId": item_id(path)?,
                    "sha256": expected,
                    "provider": input.provider,
                    "projectId": input.project_id,
                    "versionId": input.version_id,
                }]})),
                None,
                None,
            )
            .await?
            .ok_or_else(unsupported)?;
        let plan_id = plan["planId"]
            .as_str()
            .filter(|id| id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
            .ok_or_else(unsupported)?;
        let digest = plan["digest"]
            .as_str()
            .filter(|d| sha256(d).is_ok())
            .ok_or_else(unsupported)?;
        let applied = self
            .native_json(
                Method::POST,
                &format!("/content/plans/{plan_id}/apply"),
                None,
                None,
                Some(digest),
            )
            .await?
            .ok_or_else(unsupported)?;
        let operation = applied["operations"]
            .as_array()
            .and_then(|operations| operations.first())
            .ok_or_else(unsupported)?;
        change(operation)
    }

    /// `PATCH content/{itemId} {enabled}` or `DELETE content/{itemId}`, with
    /// the item's hash in `If-Match`.
    pub(crate) async fn content_mutate_v1(
        &self,
        input: ContentMutation,
        intent: &str,
    ) -> Result<ContentChange> {
        let item = item_id(&input.path)?;
        let expected = sha256(&input.expected_sha256)?;
        let (method, body) = match input.action.as_str() {
            "enable" => (Method::PATCH, Some(json!({"enabled": true}))),
            "disable" => (Method::PATCH, Some(json!({"enabled": false}))),
            "remove" => (Method::DELETE, None),
            _ => return Err(invalid()),
        };
        let value = self
            .native_json(
                method,
                &format!("/content/{item}"),
                body,
                Some(intent),
                Some(expected),
            )
            .await?
            .ok_or_else(unsupported)?;
        change(&value)
    }

    /// `POST operations/content-<id>/cancel`: drop a change still waiting for
    /// the game to stop.
    pub(crate) async fn content_cancel_v1(&self, id: &str) -> Result<ContentChange> {
        if id.is_empty()
            || id.len() > 128
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err(invalid());
        }
        let value = self
            .native_json(
                Method::POST,
                &format!("/operations/{OPERATION_PREFIX}{id}/cancel"),
                None,
                None,
                None,
            )
            .await?
            .ok_or_else(unsupported)?;
        change(&value)
    }

    /// `POST content/{itemId}/identify`.
    pub(crate) async fn content_identify_v1(&self, path: &str) -> Result<Option<ContentProvider>> {
        let value = self
            .native_json(
                Method::POST,
                &format!("/content/{}/identify", item_id(path)?),
                Some(json!({})),
                None,
                None,
            )
            .await?
            .ok_or_else(unsupported)?;
        match &value["provider"] {
            Value::Null => Ok(None),
            provider => from_wire(provider.clone()).map(Some),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn item_ids_are_one_segment() {
        assert_eq!(
            item_id("mods/sodium 1.jar").unwrap(),
            "mods%2Fsodium%201.jar"
        );
        assert_eq!(item_id("a.zip").unwrap(), "a.zip");
        for bad in ["", ".", "..", "a\nb"] {
            assert!(item_id(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn operations_read_back_as_the_changes_the_screen_shows() {
        let waiting = change(&json!({
            "operationId": "content-0b7c4c1e-6f0e-4a55-9a3c-2f7f0d6d7b10",
            "kind": "content.remove", "state": "queued",
            "summary": {"path": "mods/a.jar"}, "outcome": null, "result": null,
        }))
        .unwrap();
        assert_eq!(
            (
                waiting.state.as_str(),
                waiting.pending.as_deref(),
                waiting.path.as_str()
            ),
            ("pending", Some("remove"), "mods/a.jar")
        );
        let done = change(&json!({
            "operationId": "content-0b7c4c1e-6f0e-4a55-9a3c-2f7f0d6d7b10",
            "kind": "content.remove", "state": "succeeded",
            "summary": {"path": "mods/a.jar"},
            "result": {"itemId": "mods%2Fa.jar", "trashId": "t1", "trashPath": null},
        }))
        .unwrap();
        assert_eq!(
            (done.state.as_str(), done.pending, done.trash_id.as_deref()),
            ("applied", None, Some("t1"))
        );
        for bad in [
            json!({"operationId": "backup-x", "kind": "content.remove", "state": "queued", "summary": {"path": "a"}}),
            json!({"operationId": "content-x", "kind": "content.rename", "state": "queued", "summary": {"path": "a"}}),
            json!({"operationId": "content-x", "kind": "content.remove", "state": "running", "summary": {"path": "a"}}),
        ] {
            assert!(change(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn inventory_items_keep_decimal_sizes_and_pending_ids() {
        let item = entry(&json!({
            "itemId": "mods%2Fa.jar", "kind": "mod", "path": "mods/a.jar", "filename": "a.jar",
            "size": "9007199254740993", "enabled": true, "sha256": null, "provider": null,
            "displayProvider": null, "declared": null, "modpackOwned": false,
            "pending": "remove", "pendingOperationId": "content-c1", "pendingError": null,
        }))
        .unwrap();
        assert_eq!(item["size"], "9007199254740993");
        assert_eq!(item["pendingId"], "c1");
        let numeric = entry(&json!({"size": 12, "pendingOperationId": null})).unwrap();
        assert_eq!(numeric["size"], "12");
        assert!(entry(&json!({"size": 1, "pendingOperationId": "backup-1"})).is_err());
    }
}
