//! `server-pack-v1`: the client pack under `/v1/servers/{id}/pack`.
//!
//! Draft edits name the draft revision they change (`If-Match`), files reach
//! the draft through the shared uploads (`POST uploads` with a pack
//! `purpose`), and an install is planned, reviewed, then applied:
//! `POST pack/plans` answers the plan and its digest, and
//! `POST pack/plans/{planId}/apply` with `If-Match: "<digest>"` runs exactly
//! that plan. The review is the confirmation: no confirmation token or
//! acknowledgement crosses IPC. Older Hosts keep the `manage/pack/*` flows in
//! `pack.rs`, and the IPC shapes stay the same on both.
use super::*;
use crate::files::request;
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::header::HeaderValue;
use std::sync::Mutex as StdMutex;

pub(crate) const PACK: &str = "server-pack-v1";
/// Draft views and previews list every entry; file reads carry the file.
const REPLY_BYTES: usize = 32 * 1024 * 1024;
/// The Host takes JSON bodies up to 2 MiB here.
const BODY_BYTES: usize = 2 * 1024 * 1024;
/// Software jobs (a pack install is one) carry this prefix as operations.
const OPERATION_PREFIX: &str = "software-";
/// Reviewed plans and staged uploads kept per server; the Host bounds both too.
const KEPT: usize = 32;

/// A reviewed plan's validator and the paths its apply must answer.
struct Kept {
    digest: String,
    expires: i64,
    choices: bool,
}
/// A pack upload as the Host named it.
struct Staged {
    id: String,
    size: u64,
    sha256: String,
}
#[derive(Default)]
pub(crate) struct State {
    plans: StdMutex<HashMap<String, Kept>>,
    /// By the launcher's upload id.
    uploads: StdMutex<HashMap<String, Staged>>,
    /// Finished draft-file uploads by content hash, until a write consumes one.
    blobs: StdMutex<HashMap<String, String>>,
}

fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
fn reason(error: &Error, code: &str) -> bool {
    error.reason.as_deref() == Some(code)
}
/// A query value: everything but unreserved characters is escaped.
fn escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len() * 3);
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}
fn file_query(root: &str, path: &str) -> String {
    format!(
        "/pack/draft/files?root={}&path={}",
        escape(root),
        escape(path)
    )
}
/// A Host upload or plan id used in a path: no separators or escapes.
fn segment(id: &str) -> Result<&str> {
    (!id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
    .then_some(id)
    .ok_or_else(invalid)
}
fn decimal(value: &str) -> Result<u64> {
    value
        .parse::<u64>()
        .ok()
        .filter(|n| n.to_string() == value)
        .ok_or_else(invalid)
}
fn body<T: Serialize>(value: &T) -> Result<Value> {
    serde_json::to_value(value).map_err(|_| invalid())
}
fn take(value: &mut Value, key: &str) -> Value {
    value
        .as_object_mut()
        .and_then(|map| map.remove(key))
        .unwrap_or(Value::Null)
}
fn reply<T: serde::de::DeserializeOwned>(value: Option<Value>) -> Result<T> {
    from_wire(value.ok_or_else(unsupported)?)
}
fn bound<V>(map: &mut HashMap<String, V>) {
    while map.len() >= KEPT {
        let Some(key) = map.keys().next().cloned() else {
            break;
        };
        map.remove(&key);
    }
}

/// The software job inside an accepted install operation.
fn job_id(operation: &Value) -> Result<String> {
    operation["operationId"]
        .as_str()
        .and_then(|id| id.strip_prefix(OPERATION_PREFIX))
        .filter(|id| segment(id).is_ok())
        .map(str::to_owned)
        .ok_or_else(unsupported)
}

/// A v1 plan as the review screen reads it. Its digest stays in the client.
fn install_plan(value: &Value) -> Result<(PackInstallPlan, Kept)> {
    let runtime = &value["runtime"];
    let changes = &value["changes"];
    let text = |v: &Value| v.as_str().map(str::to_owned).ok_or_else(unsupported);
    let switch = &changes["software"];
    let software_switch = if switch.is_null() || switch["from"].is_null() {
        None
    } else {
        Some(from_wire::<SoftwareSwitch>(switch.clone())?)
    };
    let removed = match &changes["removed"] {
        Value::Array(items) => items
            .iter()
            .map(|item| Ok((text(&item["path"])?, text(&item["sha256"])?)))
            .collect::<Result<Vec<_>>>()?,
        _ => return Err(unsupported()),
    };
    let moved = match &changes["worldsMovedAside"] {
        Value::Null => Vec::new(),
        other => from_wire::<Vec<WorldMove>>(other.clone())?,
    };
    let choices = value["choicesRequired"]
        .as_array()
        .is_some_and(|paths| !paths.is_empty());
    let plan = PackInstallPlan {
        deferred: value["deferred"].as_bool().ok_or_else(unsupported)?,
        software_switch,
        plan_id: segment(&text(&value["planId"])?)
            .map_err(|_| unsupported())?
            .to_owned(),
        confirmation_token: String::new(),
        expires_at_ms: value["expiresAt"].as_i64().ok_or_else(unsupported)?,
        minecraft_version: text(&runtime["minecraftVersion"])?,
        software: text(&runtime["software"])?,
        loader_version: runtime["loaderVersion"].as_str().map(str::to_owned),
        software_switch_required: !switch.is_null(),
        valid: value["applicable"].as_bool().ok_or_else(unsupported)?,
        files: from_wire(changes["files"].clone())?,
        skipped: from_wire(changes["skipped"].clone())?,
        warnings: from_wire(value["warnings"].clone())?,
        backup_recommended: value["backupRecommended"].as_bool().unwrap_or(false),
        removed,
        review_confirms: true,
        world: changes["world"].as_str().map(str::to_owned),
        worlds_moved_aside: moved,
    };
    let digest = text(&value["digest"])?;
    if digest.len() != 64
        || !digest
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(unsupported());
    }
    let kept = Kept {
        digest,
        expires: plan.expires_at_ms,
        choices,
    };
    Ok((plan, kept))
}

impl Client {
    pub(super) async fn pack_v1(&self) -> bool {
        self.native(PACK).await
    }
    /// One native pack call: the reply body (none for `204`) and its `ETag`.
    async fn pack_call(
        &self,
        method: Method,
        suffix: &str,
        payload: Option<Value>,
        intent: Option<&str>,
        if_match: Option<&str>,
    ) -> Result<(Option<Value>, Option<String>)> {
        let mut input = request(method, self.native_route(suffix), intent, false)?;
        if let Some(payload) = payload {
            input.body = serde_json::to_vec(&payload).map_err(|_| invalid())?;
            if input.body.len() > BODY_BYTES {
                return Err(invalid());
            }
            input
                .headers
                .insert("content-type", HeaderValue::from_static("application/json"));
        }
        if let Some(tag) = if_match {
            input.headers.insert(
                "if-match",
                HeaderValue::from_str(&format!("\"{tag}\"")).map_err(|_| invalid())?,
            );
        }
        let response = self.file_request(input).await?;
        if response.raw.status() == reqwest::StatusCode::NO_CONTENT {
            return Ok((None, None));
        }
        let etag = response
            .header("etag")
            .ok()
            .map(|tag| tag.trim_matches('"').to_owned());
        Ok((Some(response.json(REPLY_BYTES).await?), etag))
    }
    async fn pack_get<T: serde::de::DeserializeOwned>(&self, suffix: &str) -> Result<T> {
        reply(
            self.pack_call(Method::GET, suffix, None, None, None)
                .await?
                .0,
        )
    }
    /// A draft change against `expected`; the reply is the new draft.
    async fn pack_edit(
        &self,
        method: Method,
        suffix: &str,
        payload: Option<Value>,
        expected: &str,
    ) -> Result<PackDraft> {
        decimal(expected)?;
        reply(
            self.pack_call(method, suffix, payload, None, Some(expected))
                .await?
                .0,
        )
    }

    // --- Summary ----------------------------------------------------------

    /// `PATCH pack` with one member, against the summary just read. A
    /// summary that changed in between is read again once.
    async fn pack_patch_summary(&self, member: &str, value: Value) -> Result<Value> {
        let mut attempt = 0;
        loop {
            let (_, etag) = self
                .pack_call(Method::GET, "/pack", None, None, None)
                .await?;
            let tag = etag.ok_or_else(unsupported)?;
            let mut payload = json!({});
            payload[member] = value.clone();
            match self
                .pack_call(Method::PATCH, "/pack", Some(payload), None, Some(&tag))
                .await
            {
                Ok((Some(summary), _)) => return Ok(summary),
                Ok((None, _)) => return Err(unsupported()),
                Err(e) if attempt == 0 && reason(&e, "precondition_failed") => attempt += 1,
                Err(e) => return Err(e),
            }
        }
    }
    pub(super) async fn client_pack_mode_v1(
        &self,
        input: ClientPackConfig,
    ) -> Result<ClientPackConfig> {
        let summary = self.pack_patch_summary("clientMode", body(&input)?).await?;
        from_wire(summary["clientMode"].clone())
    }
    pub(crate) async fn pack_minimum_v1(
        &self,
        expected: &str,
        minimum: &str,
    ) -> Result<management::PackOutcome> {
        decimal(expected)?;
        decimal(minimum)?;
        let (summary, tag) = self
            .pack_call(Method::GET, "/pack", None, None, None)
            .await?;
        let summary = summary.ok_or_else(unsupported)?;
        if summary["release"].as_str() != Some(expected) {
            return Err(Error::new(ErrorCode::StaleTarget));
        }
        let (value, _) = self
            .pack_call(
                Method::PATCH,
                "/pack",
                Some(json!({"minimumRelease": minimum})),
                None,
                Some(&tag.ok_or_else(unsupported)?),
            )
            .await?;
        let value = value.ok_or_else(unsupported)?;
        Ok(management::PackOutcome {
            hosted_revision: value["release"].as_str().ok_or_else(unsupported)?.into(),
            minimum_revision: value["minimumRelease"]
                .as_str()
                .ok_or_else(unsupported)?
                .into(),
        })
    }

    // --- Draft ------------------------------------------------------------

    pub(super) async fn pack_draft_v1(&self) -> Result<WorkspaceView> {
        self.pack_get("/pack/draft").await
    }
    pub(super) async fn pack_icon_v1(&self) -> Result<Option<PackIcon>> {
        match self.pack_get("/pack/draft/icon").await {
            Ok(icon) => Ok(Some(icon)),
            Err(e) if reason(&e, "pack_icon_not_found") => Ok(None),
            Err(e) => Err(e),
        }
    }
    /// The whole manifest, as `PATCH pack/draft` members. An icon that is a
    /// finished upload is set through `PUT pack/draft/icon` first.
    pub(super) async fn pack_write_v1(&self, input: DraftWrite) -> Result<PackDraft> {
        let mut expected = input.expected_revision.clone();
        let mut members = body(&input.manifest)?;
        let icon = input
            .manifest
            .icon
            .as_ref()
            .and_then(|sha| self.pack.blobs.lock().ok()?.get(sha).cloned());
        if let Some(upload) = icon {
            let draft = self
                .pack_edit(
                    Method::PUT,
                    "/pack/draft/icon",
                    Some(json!({"uploadId": upload})),
                    &expected,
                )
                .await?;
            if let Ok(mut blobs) = self.pack.blobs.lock() {
                blobs.retain(|_, id| *id != upload);
            }
            expected = draft.revision;
            take(&mut members, "icon");
        }
        self.pack_edit(Method::PATCH, "/pack/draft", Some(members), &expected)
            .await
    }
    pub(super) async fn pack_add_v1(&self, input: DraftAdd) -> Result<PackDraft> {
        self.pack_edit(
            Method::POST,
            "/pack/draft/imports",
            Some(json!({"source": "entries", "entries": body(&input.entries)?})),
            &input.expected_revision,
        )
        .await
    }
    pub(super) async fn pack_browse_add_v1(&self, input: BrowseAdd) -> Result<PackDraft> {
        let mut payload = body(&input)?;
        let expected = take(&mut payload, "expectedRevision");
        payload["source"] = json!("content");
        self.pack_edit(
            Method::POST,
            "/pack/draft/imports",
            Some(payload),
            expected.as_str().ok_or_else(invalid)?,
        )
        .await
    }
    /// Empties the draft: no entries, the server's Minecraft version, no loader.
    pub(super) async fn pack_delete_v1(&self, expected: &str) -> Result<PackDraft> {
        let view = self.pack_draft_v1().await?;
        self.pack_edit(
            Method::PATCH,
            "/pack/draft",
            Some(json!({
                "entries": [],
                "minecraftVersion": view.server_minecraft_version,
                "loader": "none",
                "loaderVersion": null,
            })),
            expected,
        )
        .await
    }
    pub(super) async fn pack_import_v1(&self, input: ImportRequest) -> Result<PackDraft> {
        let (expected, payload) = match input {
            ImportRequest::Provider {
                expected_revision,
                provider,
                project_id,
                version_id,
            } => (
                expected_revision,
                json!({"source": "provider", "provider": provider, "projectId": project_id, "versionId": version_id}),
            ),
            ImportRequest::Unlink {
                expected_revision,
                choice,
            } => (
                expected_revision,
                json!({"source": "unlink", "choice": choice}),
            ),
            ImportRequest::UploadedArchive {
                expected_revision,
                upload_id,
            } => (
                expected_revision,
                json!({"source": "upload", "uploadId": self.pack_upload_id(&upload_id)?}),
            ),
            ImportRequest::Published {
                expected_revision,
                expected_published_revision,
            } => (
                expected_revision,
                json!({"source": "published", "expectedPublishedRevision": expected_published_revision}),
            ),
            // Inline archives go through the shared uploads on this Host.
            ImportRequest::Archive { .. } => return Err(unsupported()),
        };
        self.pack_edit(
            Method::POST,
            "/pack/draft/imports",
            Some(payload),
            &expected,
        )
        .await
    }
    pub(super) async fn pack_file_read_v1(&self, input: FileRead) -> Result<FileBody> {
        self.pack_get(&file_query(&input.root, &input.path)).await
    }
    pub(super) async fn pack_file_mutate_v1(&self, input: FileMutation) -> Result<PackDraft> {
        let expected = input.expected_revision;
        let (method, suffix, payload) = match input.change {
            FileOperation::Write {
                root,
                path,
                content_base64,
            } => (
                Method::PUT,
                file_query(&root, &path),
                Some(json!({"contentBase64": content_base64})),
            ),
            FileOperation::Attach { root, path, sha256 } => {
                let upload = self
                    .pack
                    .blobs
                    .lock()
                    .ok()
                    .and_then(|blobs| blobs.get(&sha256).cloned());
                if let Some(upload) = upload {
                    let suffix = file_query(&root, &path);
                    let done = self
                        .pack_edit(
                            Method::PUT,
                            &suffix,
                            Some(json!({"uploadId": upload})),
                            &expected,
                        )
                        .await;
                    // A consumed upload became a draft blob: name it by hash.
                    if !matches!(&done, Err(e) if reason(e, "upload_not_found")) {
                        if let Ok(mut blobs) = self.pack.blobs.lock() {
                            blobs.remove(&sha256);
                        }
                        return done;
                    }
                }
                (
                    Method::PUT,
                    file_query(&root, &path),
                    Some(json!({"sha256": sha256})),
                )
            }
            FileOperation::Mkdir { root, path } => (
                Method::PUT,
                file_query(&root, &path),
                Some(json!({"type": "folder"})),
            ),
            FileOperation::Rename {
                root,
                path,
                destination,
            } => (
                Method::PUT,
                file_query(&root, &destination),
                Some(json!({"from": path})),
            ),
            FileOperation::Trash { root, path } => (Method::DELETE, file_query(&root, &path), None),
        };
        self.pack_edit(method, &suffix, payload, &expected).await
    }
    pub(super) async fn pack_suggestions_v1(&self) -> Result<PackSuggestions> {
        self.pack_get("/pack/suggestions").await
    }

    // --- Releases ---------------------------------------------------------

    pub(super) async fn pack_history_v1(&self) -> Result<Vec<PublishedRevision>> {
        let mut page: Value = self.pack_get("/pack/releases").await?;
        from_wire(take(&mut page, "items"))
    }
    pub(super) async fn pack_preview_v1(&self, input: PreviewRequest) -> Result<PackPreview> {
        reply(
            self.pack_call(
                Method::POST,
                "/pack/preview",
                Some(body(&input)?),
                None,
                None,
            )
            .await?
            .0,
        )
    }
    async fn pack_release(
        &self,
        suffix: &str,
        mut payload: Value,
    ) -> Result<management::PackOutcome> {
        let expected = take(&mut payload, "expectedRevision");
        let expected = expected.as_str().ok_or_else(invalid)?;
        decimal(expected)?;
        let (value, _) = self
            .pack_call(Method::POST, suffix, Some(payload), None, Some(expected))
            .await?;
        let value = value.ok_or_else(unsupported)?;
        Ok(management::PackOutcome {
            hosted_revision: value["release"].as_str().ok_or_else(unsupported)?.into(),
            minimum_revision: value["minimumRelease"]
                .as_str()
                .ok_or_else(unsupported)?
                .into(),
        })
    }
    pub(super) async fn pack_publish_workspace_v1(
        &self,
        input: WorkspacePublish,
    ) -> Result<management::PackOutcome> {
        self.pack_release("/pack/releases", body(&input)?).await
    }
    pub(super) async fn pack_provider_publish_v1(
        &self,
        input: ProviderPackPublish,
    ) -> Result<management::PackOutcome> {
        self.pack_release("/pack/releases/provider", body(&input)?)
            .await
    }

    // --- Server modpack link ------------------------------------------------

    pub(super) async fn server_modpack_link_v1(&self) -> Result<Option<ServerModpackLink>> {
        match self.pack_get("/pack/link").await {
            Ok(link) => Ok(Some(link)),
            Err(e) if reason(&e, "pack_link_not_found") => Ok(None),
            Err(e) => Err(e),
        }
    }
    pub(super) async fn server_modpack_update_v1(&self) -> Result<ServerModpackUpdate> {
        self.pack_get("/pack/link/updates").await
    }
    pub(super) async fn server_modpack_unlink_v1(
        &self,
        input: ServerModpackUnlink,
    ) -> Result<PackInstallOutcome> {
        let suffix = format!("/pack/link?removeOwnedFiles={}", input.remove_owned_files);
        let (value, _) = self
            .pack_call(Method::DELETE, &suffix, None, None, None)
            .await?;
        let value = value.ok_or_else(unsupported)?;
        Ok(PackInstallOutcome {
            decisions: Vec::new(),
            software_job_id: None,
            state: value["state"].as_str().ok_or_else(unsupported)?.into(),
            pending_ids: from_wire(value["pendingIds"].clone())?,
            modpack_revision: None,
            server_modpack: None,
        })
    }

    // --- Install ------------------------------------------------------------

    pub(super) async fn pack_install_plan_v1(
        &self,
        input: PackInstallRequest,
    ) -> Result<PackInstallPlan> {
        let mut payload = body(&input.source)?;
        if payload["source"] == "uploaded_archive" {
            let upload = payload["uploadId"].as_str().ok_or_else(invalid)?;
            payload = json!({"source": "upload", "uploadId": self.pack_upload_id(upload)?});
        }
        if input.analyze {
            payload["analyze"] = json!(true);
        }
        let (value, _) = self
            .pack_call(Method::POST, "/pack/plans", Some(payload), None, None)
            .await?;
        let (plan, kept) = install_plan(value.as_ref().ok_or_else(unsupported)?)?;
        let mut plans = self.pack.plans.lock().map_err(|_| unsupported())?;
        let now = crate::now_ms();
        plans.retain(|_, k| k.expires > now);
        bound(&mut plans);
        plans.insert(plan.plan_id.clone(), kept);
        Ok(plan)
    }
    /// Applies the reviewed plan with its digest. A plan the Host no longer
    /// has, or one the server moved past, fails so the review plans again.
    pub(super) async fn pack_install_apply_v1(
        &self,
        input: PackInstallApply,
    ) -> Result<PackInstallOutcome> {
        let id = segment(&input.plan_id)?.to_owned();
        let (digest, choices) = self
            .pack
            .plans
            .lock()
            .map_err(|_| unsupported())?
            .get(&id)
            .map(|k| (k.digest.clone(), k.choices))
            .ok_or_else(|| Error::new(ErrorCode::ConfirmationExpired))?;
        // An automatic plan takes no choices: its conflicts resolve themselves.
        let payload = (choices && !input.choices.is_empty())
            .then(|| json!({"choices": body(&input.choices).unwrap_or(Value::Null)}));
        let (value, _) = self
            .pack_call(
                Method::POST,
                &format!("/pack/plans/{id}/apply"),
                payload,
                None,
                Some(&digest),
            )
            .await?;
        // Accepted already; an odd reply must not suggest applying again.
        let job = value
            .as_ref()
            .ok_or_else(unsupported)
            .and_then(job_id)
            .map_err(|_| Error::new(ErrorCode::OutcomeUnknown))?;
        Ok(PackInstallOutcome {
            decisions: Vec::new(),
            software_job_id: Some(job),
            state: "queued".into(),
            pending_ids: Vec::new(),
            modpack_revision: None,
            server_modpack: None,
        })
    }

    // --- Uploads and archives -----------------------------------------------

    /// The Host's id for an upload named by the launcher or already by the Host.
    fn pack_upload_id(&self, id: &str) -> Result<String> {
        if id.starts_with("pack-") {
            return segment(id).map(str::to_owned);
        }
        self.pack
            .uploads
            .lock()
            .ok()
            .and_then(|uploads| uploads.get(id).map(|staged| staged.id.clone()))
            .ok_or_else(|| Error::new(ErrorCode::NotFound))
    }
    fn pack_receipt(id: &str, value: &Value, complete: bool) -> Result<UploadReceipt> {
        Ok(UploadReceipt {
            upload_id: id.to_owned(),
            size: value["received"]
                .as_u64()
                .ok_or_else(unsupported)?
                .to_string(),
            sha256: value["sha256"].as_str().ok_or_else(unsupported)?.into(),
            complete,
        })
    }
    pub(super) async fn pack_upload_begin_v1(
        &self,
        input: UploadBegin,
        intent: &str,
    ) -> Result<UploadReceipt> {
        let size = decimal(&input.total_size)?;
        let purpose = if input.archive {
            "packArchive"
        } else {
            "packDraftFile"
        };
        let (value, _) = self
            .pack_call(
                Method::POST,
                "/uploads",
                Some(json!({"purpose": purpose, "size": size, "sha256": input.sha256})),
                Some(intent),
                None,
            )
            .await?;
        let value = value.ok_or_else(unsupported)?;
        let id = segment(value["uploadId"].as_str().ok_or_else(unsupported)?)
            .map_err(|_| unsupported())?
            .to_owned();
        let mut uploads = self.pack.uploads.lock().map_err(|_| unsupported())?;
        bound(&mut uploads);
        uploads.insert(
            input.upload_id.clone(),
            Staged {
                id,
                size,
                sha256: input.sha256,
            },
        );
        Self::pack_receipt(&input.upload_id, &value, false)
    }
    /// One chunk at its offset. A chunk the Host already has (a retry after
    /// a lost reply) counts as sent.
    pub(super) async fn pack_upload_chunk_v1(
        &self,
        input: UploadChunk,
        intent: &str,
    ) -> Result<UploadReceipt> {
        let (id, size) = {
            let uploads = self.pack.uploads.lock().map_err(|_| unsupported())?;
            let staged = uploads
                .get(&input.upload_id)
                .ok_or_else(|| Error::new(ErrorCode::NotFound))?;
            (staged.id.clone(), staged.size)
        };
        let bytes = STANDARD
            .decode(input.content_base64.as_bytes())
            .map_err(|_| invalid())?;
        let offset = decimal(&input.offset)?;
        if bytes.is_empty() || offset + bytes.len() as u64 > size {
            return Err(invalid());
        }
        let mut put = request(
            Method::PUT,
            self.native_route(&format!("/uploads/{id}")),
            Some(intent),
            true,
        )?;
        let range = format!(
            "bytes {}-{}/{}",
            offset,
            offset + bytes.len() as u64 - 1,
            size
        );
        put.headers.insert(
            "content-range",
            HeaderValue::from_str(&range).map_err(|_| invalid())?,
        );
        put.headers.insert(
            "content-type",
            HeaderValue::from_static("application/octet-stream"),
        );
        let end = offset + bytes.len() as u64;
        put.body = bytes;
        let value = match self.file_request(put).await {
            Ok(response) => response.json(64 * 1024).await?,
            Err(e) if reason(&e, "upload_offset_conflict") => {
                let (value, _) = self
                    .pack_call(Method::GET, &format!("/uploads/{id}"), None, None, None)
                    .await?;
                let value = value.ok_or_else(unsupported)?;
                if value["received"].as_u64().is_none_or(|n| n < end) {
                    return Err(e);
                }
                value
            }
            Err(e) => return Err(e),
        };
        Self::pack_receipt(&input.upload_id, &value, false)
    }
    /// A complete upload is named by the request that uses it. The receipt
    /// carries the Host's id; a draft file is kept by hash until a write
    /// consumes it.
    pub(super) async fn pack_upload_finish_v1(&self, id: &str) -> Result<UploadReceipt> {
        let (upload, sha256) = {
            let uploads = self.pack.uploads.lock().map_err(|_| unsupported())?;
            let staged = uploads
                .get(id)
                .ok_or_else(|| Error::new(ErrorCode::NotFound))?;
            (staged.id.clone(), staged.sha256.clone())
        };
        let (value, _) = self
            .pack_call(Method::GET, &format!("/uploads/{upload}"), None, None, None)
            .await?;
        let value = value.ok_or_else(unsupported)?;
        if value["received"] != value["size"] {
            return Err(Error::new(ErrorCode::Conflict));
        }
        if value["purpose"] == "packDraftFile" {
            let mut blobs = self.pack.blobs.lock().map_err(|_| unsupported())?;
            bound(&mut blobs);
            blobs.insert(sha256, upload.clone());
        }
        if let Ok(mut uploads) = self.pack.uploads.lock() {
            uploads.remove(id);
        }
        Self::pack_receipt(&upload, &value, true)
    }
    pub(super) async fn pack_upload_cancel_v1(&self, id: &str) -> Result<bool> {
        let upload = self.pack_upload_id(id)?;
        let done = self
            .pack_call(
                Method::DELETE,
                &format!("/uploads/{upload}"),
                None,
                None,
                None,
            )
            .await;
        if let Ok(mut uploads) = self.pack.uploads.lock() {
            uploads.retain(|_, staged| staged.id != upload);
        }
        if let Ok(mut blobs) = self.pack.blobs.lock() {
            blobs.retain(|_, staged| *staged != upload);
        }
        match done {
            Ok(_) => Ok(true),
            Err(e) if reason(&e, "upload_not_found") => Ok(false),
            Err(e) => Err(e),
        }
    }
    pub(super) async fn pack_archive_inspect_v1(&self, id: &str) -> Result<ArchiveInspection> {
        let upload = self.pack_upload_id(id)?;
        reply(
            self.pack_call(
                Method::POST,
                &format!("/uploads/{upload}/inspect"),
                None,
                None,
                None,
            )
            .await?
            .0,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan_value() -> Value {
        json!({
            "planId": "0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f",
            "digest": "a".repeat(64),
            "expiresAt": 1_000,
            "source": {"source": "draft", "revision": "2"},
            "deferred": false,
            "applicable": true,
            "runtime": {"software": "fabric", "minecraftVersion": "1.21.4", "loaderVersion": "0.16.0"},
            "changes": {
                "software": {
                    "from": {"software": "vanilla", "minecraftVersion": "1.21.4", "loaderVersion": null},
                    "to": {"software": "fabric", "minecraftVersion": "1.21.4", "loaderVersion": "0.16.0"}
                },
                "world": "replace",
                "worldsMovedAside": [{"folder": "world", "movedTo": "world_0b7c"}],
                "files": [{"path": "mods/a.jar", "sha256": "b".repeat(64), "expectedSha256": null, "conflict": "modified", "operation": "added"}],
                "removed": [{"path": "mods/old.jar", "sha256": "c".repeat(64)}],
                "skipped": ["logs/latest.log"]
            },
            "choicesRequired": ["mods/a.jar"],
            "warnings": [{"code": "unsigned_artifact", "rule": "r", "item": "i", "detail": "d"}],
            "backupRecommended": true
        })
    }

    #[test]
    fn plans_read_as_the_review_screen_shows_them() {
        let (plan, kept) = install_plan(&plan_value()).unwrap();
        assert!(plan.review_confirms && plan.valid && plan.software_switch_required);
        assert_eq!(plan.software_switch.as_ref().unwrap().to.software, "fabric");
        assert_eq!(
            (plan.software.as_str(), plan.minecraft_version.as_str()),
            ("fabric", "1.21.4")
        );
        assert_eq!(plan.world.as_deref(), Some("replace"));
        assert_eq!(plan.worlds_moved_aside[0].moved_to, "world_0b7c");
        assert_eq!(plan.files[0].conflict.as_deref(), Some("modified"));
        assert_eq!(plan.removed, [("mods/old.jar".into(), "c".repeat(64))]);
        assert_eq!(plan.skipped, ["logs/latest.log"]);
        assert!(kept.choices && kept.digest == "a".repeat(64));
        // Nothing token-like crosses IPC.
        let ipc = serde_json::to_value(&plan).unwrap();
        assert!(ipc.get("digest").is_none());
        assert_eq!(ipc["confirmationToken"], "");
        assert_eq!(ipc["reviewConfirms"], true);
    }

    #[test]
    fn a_switch_without_its_origin_is_flagged_and_odd_plans_are_refused() {
        let mut value = plan_value();
        value["changes"]["software"]["from"] = Value::Null;
        let (plan, _) = install_plan(&value).unwrap();
        assert!(plan.software_switch.is_none() && plan.software_switch_required);
        value["changes"]["software"] = Value::Null;
        value["choicesRequired"] = json!([]);
        let (plan, kept) = install_plan(&value).unwrap();
        assert!(!plan.software_switch_required && !kept.choices);
        for (key, bad) in [
            ("digest", json!("A".repeat(64))),
            ("planId", json!("../x")),
            ("applicable", Value::Null),
        ] {
            let mut value = plan_value();
            value[key] = bad;
            assert!(install_plan(&value).is_err(), "{key}");
        }
    }

    #[test]
    fn draft_file_queries_escape_paths() {
        assert_eq!(
            file_query("overrides", "config/a b&c.json"),
            "/pack/draft/files?root=overrides&path=config%2Fa%20b%26c.json"
        );
        assert!(segment("pack-0123abcd").is_ok());
        for bad in ["", "a/b", "a%2F", "a?b"] {
            assert!(segment(bad).is_err(), "{bad}");
        }
        assert!(decimal("01").is_err() && decimal("12").is_ok());
    }

    #[test]
    fn accepted_installs_name_their_software_job() {
        assert_eq!(
            job_id(&json!({"operationId": "software-0b7c4c1e"})).unwrap(),
            "0b7c4c1e"
        );
        for bad in ["backup-x", "software-", "software-a/b"] {
            assert!(job_id(&json!({ "operationId": bad })).is_err(), "{bad}");
        }
    }
}
