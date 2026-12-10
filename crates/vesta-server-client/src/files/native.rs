//! `server-files-v1`: native file, trash and upload routes under
//! `/v1/servers/{id}`. Replies are converted to the same IPC models the v3
//! routes produce, so the UI does not depend on the Host's version.
use super::*;

pub(super) const CAPABILITY: &str = "server-files-v1";

impl Client {
    /// Whether this server's Host takes the native file routes.
    pub(super) async fn files_v1(&self) -> bool {
        self.native(CAPABILITY).await
    }
    /// `/v1/servers/{id}/{name}` with a form-encoded query; a file path is one
    /// `path` parameter (`/` travels as `%2F`).
    pub(super) fn files_route(&self, name: &str, pairs: &[(&str, &str)]) -> String {
        let query = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(pairs.iter().copied())
            .finish();
        self.native_route(&format!(
            "/{name}{}{query}",
            if query.is_empty() { "" } else { "?" }
        ))
    }
}

fn number(value: &Value, key: &str) -> Result<u64> {
    value[key].as_u64().ok_or_else(unsupported)
}
fn optional_number(value: &Value, key: &str) -> Result<Option<String>> {
    match &value[key] {
        Value::Null => Ok(None),
        other => other
            .as_u64()
            .map(|n| Some(n.to_string()))
            .ok_or_else(unsupported),
    }
}
fn optional_string(value: &Value, key: &str) -> Result<Option<String>> {
    match &value[key] {
        Value::Null => Ok(None),
        Value::String(s) => Ok(Some(s.clone())),
        _ => Err(unsupported()),
    }
}

/// A folder listing entry.
pub(super) fn entry(value: &Value) -> Result<FileEntry> {
    let folder = match value["type"].as_str() {
        Some("folder") => true,
        Some("file") => false,
        _ => return Err(unsupported()),
    };
    Ok(FileEntry {
        protection: Some(
            if value["protected"] == true {
                "confirm_edit"
            } else {
                "normal"
            }
            .into(),
        ),
        name: field(value, "name")?,
        kind: if folder { "directory" } else { "file" }.into(),
        size: value["size"].as_u64().unwrap_or(0).to_string(),
        modified_at_ms: value["modifiedAtMs"].as_i64(),
    })
}
/// `{items, next}` with each item converted.
pub(super) fn page<T>(value: &Value, item: impl Fn(&Value) -> Result<T>) -> Result<Page<T>> {
    Ok(Page {
        items: value["items"]
            .as_array()
            .ok_or_else(unsupported)?
            .iter()
            .map(item)
            .collect::<Result<_>>()?,
        next_cursor: optional_string(value, "next")?,
    })
}
/// A write, move, commit or restore: `{sha256, size, trashId?}`.
pub(super) fn change(value: &Value) -> Result<FileChange> {
    let sha256 = field(value, "sha256")?;
    validate_sha256(&sha256).map_err(|_| unsupported())?;
    Ok(FileChange {
        sha256,
        size: number(value, "size")?.to_string(),
        trash_id: optional_string(value, "trashId")?,
    })
}
pub(super) fn trash_entry(value: &Value) -> Result<TrashEntry> {
    let directory = match value["type"].as_str() {
        Some("folder") => true,
        Some("file") => false,
        _ => return Err(unsupported()),
    };
    Ok(TrashEntry {
        id: field(value, "id")?,
        path: field(value, "path")?,
        sha256: optional_string(value, "sha256")?.unwrap_or_default(),
        size: number(value, "size")?.to_string(),
        trashed_at_ms: value["trashedAtMs"].as_i64().ok_or_else(unsupported)?,
        expires_at_ms: value["expiresAtMs"].as_i64().ok_or_else(unsupported)?,
        directory,
        batch_id: optional_string(value, "batchId")?,
    })
}
pub(super) fn delete_batch(value: &Value) -> Result<FileDeleteBatch> {
    Ok(FileDeleteBatch {
        batch_id: field(value, "batchId")?,
        results: value["items"]
            .as_array()
            .ok_or_else(unsupported)?
            .iter()
            .map(|row| {
                Ok(FileDeleteResult {
                    path: field(row, "path")?,
                    trash_id: optional_string(row, "trashId")?,
                    error_code: optional_string(row, "error")?,
                })
            })
            .collect::<Result<_>>()?,
    })
}
/// A `lines=` page, in the shape `decode_log_page` reads.
pub(super) fn log_page(value: &Value) -> Result<Value> {
    Ok(json!({
        "bytes_base64": field(value, "bytesBase64")?,
        "encoding": value["encoding"],
        "start_byte": number(value, "startByte")?.to_string(),
        "cursor": number(value, "endByte")?.to_string(),
        "next_byte": optional_number(value, "nextByte")?,
        "prev_byte": optional_number(value, "prevByte")?,
        "size": number(value, "size")?.to_string(),
        "etag": field(value, "etag")?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_replies_become_the_same_ipc_models() {
        let sha = "a".repeat(64);
        let listing = json!({"path":"config","type":"folder","next":"c.1","items":[
            {"name":"ops.json","path":"ops.json","type":"file","size":12,"modifiedAtMs":5,"protected":true},
            {"name":"mods","path":"mods","type":"folder","size":null,"modifiedAtMs":null,"protected":false},
        ]});
        let page = page(&listing, entry).unwrap();
        assert_eq!(page.next_cursor.as_deref(), Some("c.1"));
        let [file, folder] = page.items.as_slice() else {
            panic!("two entries")
        };
        assert_eq!(
            (
                file.kind.as_str(),
                file.size.as_str(),
                file.protection.as_deref()
            ),
            ("file", "12", Some("confirm_edit"))
        );
        assert_eq!(
            (folder.kind.as_str(), folder.size.as_str()),
            ("directory", "0")
        );

        let written = change(&json!({"path":"a","sha256":sha,"size":3,"trashId":null})).unwrap();
        assert_eq!((written.size.as_str(), written.trash_id), ("3", None));
        assert!(change(&json!({"sha256":"x","size":3})).is_err());

        let trashed = trash_entry(
            &json!({"id":"t1","path":"world","type":"folder","sha256":null,
            "size":0,"trashedAtMs":1,"expiresAtMs":2,"batchId":"b"}),
        )
        .unwrap();
        assert!(trashed.directory && trashed.sha256.is_empty());

        let batch = delete_batch(&json!({"batchId":"b","items":[
            {"path":"a","trashId":"t","error":null},{"path":"b","trashId":null,"error":"file_not_found"}]}))
        .unwrap();
        assert_eq!(
            batch.results[1].error_code.as_deref(),
            Some("file_not_found")
        );

        let lines = log_page(
            &json!({"bytesBase64":"YQ==","encoding":"utf-8","startByte":0,
            "endByte":1,"nextByte":null,"prevByte":null,"size":1,"etag":"\"e\""}),
        )
        .unwrap();
        assert_eq!(
            (&lines["cursor"], &lines["next_byte"]),
            (&json!("1"), &Value::Null)
        );
    }
}
