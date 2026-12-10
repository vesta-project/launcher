//! `server-resource-packs-v1`: the hosted resource pack under
//! `/v1/servers/{id}/resource-packs`.
//!
//! Draft edits name the draft revision they change (`If-Match`). Pack
//! archives arrive through the shared uploads (`POST uploads` with purpose
//! `resourcePack`), and a draft layer names the upload by `uploadId`. A
//! build is an operation. Activating a built release follows the plan
//! pattern: `POST resource-packs/plans` answers what it changes and a
//! digest, and `POST resource-packs/plans/{planId}/apply` with
//! `If-Match: "<digest>"` applies exactly that plan. The review is the
//! confirmation; the digest stays in the client and no token crosses IPC.
//!
//! A plan the Host moved past (`412`) or no longer has (`410`, or unknown
//! here) fails with `StaleTarget` or `ConfirmationExpired`, so the review
//! makes a new plan. Hosts without the capability answer `Unsupported`:
//! the launcher has no older hosted-pack flow to fall back to.
use super::*;
use crate::files::{json_body, request};
use reqwest::header::HeaderValue;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Mutex as StdMutex};

pub(crate) const RESOURCE_PACKS: &str = "server-resource-packs-v1";
/// Replies here are small JSON documents.
const REPLY_BYTES: usize = 256 * 1024;
/// Upload chunks are at most this large; the Host names its own size too.
const CHUNK_BYTES: usize = 1024 * 1024;
/// Reviewed plans kept per server; the Host bounds them as well.
const KEPT: usize = 16;
const UPLOAD_PREFIX: &str = "rp-";
const BUILD_PREFIX: &str = "resource-pack-build-";
const ACTIVATION_PREFIX: &str = "resource-pack-activation-";

/// A reviewed plan's digest and when it runs out.
struct Kept {
    digest: String,
    expires: i64,
}
#[derive(Default)]
pub(crate) struct State {
    plans: StdMutex<HashMap<String, Kept>>,
}

/// One built pack. `settings` are the draft settings it was built from.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePackRelease {
    pub release_id: String,
    pub draft_revision: String,
    pub pack_id: String,
    /// What players download once the release is active.
    pub url: String,
    pub sha256: String,
    pub sha1: String,
    pub size: u64,
    pub settings: Value,
}
/// A build or an activation, as the operations collection shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePackOperation {
    pub operation_id: String,
    /// `resourcePack.build` or `resourcePack.activate`.
    pub kind: String,
    pub state: String,
    /// A finished build's release.
    pub release: Option<ResourcePackRelease>,
    pub outcome_code: Option<String>,
    /// An interrupted activation: the `server.properties` hash that keeping
    /// the current file confirms.
    pub properties_sha256: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePackSummary {
    pub draft_revision: String,
    pub pack_id: String,
    pub configured: bool,
    pub active: Option<ResourcePackRelease>,
    pub latest_build: Option<ResourcePackOperation>,
    /// An activation was interrupted; the game stays stopped until it is
    /// resolved.
    pub recovery_required: bool,
    pub activation_operation_id: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePackDraft {
    pub revision: String,
    pub pack_id: String,
    /// `publicOrigin`, `minecraftVersion`, `format`, `description`,
    /// `required`, `prompt` and `layers`; absent before the first edit.
    pub settings: Option<Value>,
}
/// A pack archive staged through the shared uploads.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePackUpload {
    /// The Host's id; a draft layer names it as `source.uploadId`.
    pub upload_id: String,
    pub size: u64,
    pub received: u64,
    pub sha256: String,
}
/// What activating a release changes. Applying it restarts nothing; the
/// pack reaches players after the next start.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePackPlan {
    pub plan_id: String,
    pub expires_at_ms: i64,
    pub release: ResourcePackRelease,
    /// The `server.properties` values applying writes.
    pub properties: BTreeMap<String, String>,
    /// The pack `server.properties` names now, if any.
    pub previous_pack_url: Option<String>,
    /// The current pack was not set by Vesta; applying replaces it.
    pub takes_over_external_pack: bool,
    pub restart_needed: bool,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePackApplied {
    pub release: ResourcePackRelease,
    pub restart_needed: bool,
}

fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn unsupported() -> Error {
    Error::new(ErrorCode::Unsupported)
}
/// A Host id used in a path: no separators or escapes.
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
fn sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|_| unsupported())
}
fn text(value: &Value) -> Result<String> {
    value.as_str().map(str::to_owned).ok_or_else(unsupported)
}
fn operation(value: &Value) -> Result<ResourcePackOperation> {
    let id = text(&value["operationId"])?;
    if !(id.starts_with(BUILD_PREFIX) || id.starts_with(ACTIVATION_PREFIX)) {
        return Err(unsupported());
    }
    let release = match &value["result"]["release"] {
        Value::Null => None,
        release => Some(decode(release.clone())?),
    };
    Ok(ResourcePackOperation {
        operation_id: id,
        kind: text(&value["kind"])?,
        state: text(&value["state"])?,
        release,
        outcome_code: value["outcome"]["code"].as_str().map(str::to_owned),
        properties_sha256: value["recovery"]["propertiesSha256"]
            .as_str()
            .map(str::to_owned),
    })
}
fn upload(value: &Value) -> Result<ResourcePackUpload> {
    let id = text(&value["uploadId"])?;
    if !id.starts_with(UPLOAD_PREFIX) || segment(&id).is_err() {
        return Err(unsupported());
    }
    let number = |v: &Value| v.as_u64().ok_or_else(unsupported);
    Ok(ResourcePackUpload {
        upload_id: id,
        size: number(&value["size"])?,
        received: number(&value["received"])?,
        sha256: text(&value["sha256"])?,
    })
}

impl Client {
    /// Whether this Host serves the hosted resource pack natively.
    pub async fn resource_packs_v1(&self) -> bool {
        self.native(RESOURCE_PACKS).await
    }
    /// One native call: the reply body (none for `204`) and its `ETag`.
    async fn resource_pack_call(
        &self,
        method: Method,
        suffix: &str,
        payload: Option<Value>,
        intent: Option<&str>,
        if_match: Option<&str>,
    ) -> Result<(Option<Value>, Option<String>)> {
        if !self.resource_packs_v1().await {
            return Err(unsupported());
        }
        let mut input = request(method, self.native_route(suffix), intent, false)?;
        if let Some(payload) = payload {
            json_body(&mut input, payload)?;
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
    async fn resource_pack_value(
        &self,
        method: Method,
        suffix: &str,
        payload: Option<Value>,
        intent: Option<&str>,
        if_match: Option<&str>,
    ) -> Result<Value> {
        self.resource_pack_call(method, suffix, payload, intent, if_match)
            .await?
            .0
            .ok_or_else(unsupported)
    }

    // --- Summary and draft --------------------------------------------------

    pub async fn resource_pack_summary(&self) -> Result<ResourcePackSummary> {
        let mut value = self
            .resource_pack_value(Method::GET, "/resource-packs", None, None, None)
            .await?;
        let latest = match value["latestBuild"].take() {
            Value::Null => None,
            build => Some(operation(&build)?),
        };
        let mut summary: ResourcePackSummary = decode(value)?;
        summary.latest_build = latest;
        Ok(summary)
    }
    pub async fn resource_pack_draft(&self) -> Result<ResourcePackDraft> {
        decode(
            self.resource_pack_value(Method::GET, "/resource-packs/draft", None, None, None)
                .await?,
        )
    }
    /// `PATCH resource-packs/draft` against `expected`. `changes` holds the
    /// settings members to replace; a layer whose source is
    /// `{"type":"upload","uploadId":"rp-…"}` takes a finished upload.
    pub async fn resource_pack_draft_update(
        &self,
        expected: &str,
        changes: Value,
    ) -> Result<ResourcePackDraft> {
        decimal(expected)?;
        if !changes.is_object() {
            return Err(invalid());
        }
        decode(
            self.resource_pack_value(
                Method::PATCH,
                "/resource-packs/draft",
                Some(changes),
                None,
                Some(expected),
            )
            .await?,
        )
    }

    // --- Uploads ------------------------------------------------------------

    pub async fn resource_pack_upload_begin(
        &self,
        size: u64,
        sha: &str,
        intent: &str,
    ) -> Result<ResourcePackUpload> {
        if size == 0 || !sha256(sha) {
            return Err(invalid());
        }
        let value = self
            .resource_pack_value(
                Method::POST,
                "/uploads",
                Some(json!({"purpose": "resourcePack", "size": size, "sha256": sha})),
                Some(intent),
                None,
            )
            .await?;
        upload(&value)
    }
    pub async fn resource_pack_upload_status(&self, id: &str) -> Result<ResourcePackUpload> {
        let id = segment(id)?;
        upload(
            &self
                .resource_pack_value(Method::GET, &format!("/uploads/{id}"), None, None, None)
                .await?,
        )
    }
    /// One chunk at `offset` of an upload of `size` bytes. A chunk the Host
    /// already has (a retry after a lost reply) counts as sent.
    pub async fn resource_pack_upload_chunk(
        &self,
        id: &str,
        size: u64,
        offset: u64,
        bytes: Vec<u8>,
        intent: &str,
    ) -> Result<ResourcePackUpload> {
        let id = segment(id)?.to_owned();
        let end = offset
            .checked_add(bytes.len() as u64)
            .filter(|end| !bytes.is_empty() && bytes.len() <= CHUNK_BYTES && *end <= size)
            .ok_or_else(invalid)?;
        if !self.resource_packs_v1().await {
            return Err(unsupported());
        }
        let mut put = request(
            Method::PUT,
            self.native_route(&format!("/uploads/{id}")),
            Some(intent),
            true,
        )?;
        let range = format!("bytes {offset}-{}/{size}", end - 1);
        put.headers.insert(
            "content-range",
            HeaderValue::from_str(&range).map_err(|_| invalid())?,
        );
        put.headers.insert(
            "content-type",
            HeaderValue::from_static("application/octet-stream"),
        );
        put.body = bytes;
        match self.file_request(put).await {
            Ok(response) => upload(&response.json(REPLY_BYTES).await?),
            Err(e) if e.reason.as_deref() == Some("upload_offset_conflict") => {
                let now = self.resource_pack_upload_status(&id).await?;
                if now.received < end {
                    return Err(e);
                }
                Ok(now)
            }
            Err(e) => Err(e),
        }
    }
    pub async fn resource_pack_upload_cancel(&self, id: &str, intent: &str) -> Result<()> {
        let id = segment(id)?;
        self.resource_pack_call(
            Method::DELETE,
            &format!("/uploads/{id}"),
            None,
            Some(intent),
            None,
        )
        .await?;
        Ok(())
    }

    // --- Builds and operations ------------------------------------------------

    /// `POST resource-packs/builds` for draft revision `expected`.
    pub async fn resource_pack_build(
        &self,
        expected: &str,
        intent: &str,
    ) -> Result<ResourcePackOperation> {
        decimal(expected)?;
        let value = self
            .resource_pack_value(
                Method::POST,
                "/resource-packs/builds",
                Some(json!({})),
                Some(intent),
                Some(expected),
            )
            .await?;
        // Accepted already; an odd reply must not suggest building again.
        operation(&value).map_err(|_| Error::new(ErrorCode::OutcomeUnknown))
    }
    pub async fn resource_pack_operation(&self, id: &str) -> Result<ResourcePackOperation> {
        let id = segment(id)?;
        if !(id.starts_with(BUILD_PREFIX) || id.starts_with(ACTIVATION_PREFIX)) {
            return Err(invalid());
        }
        operation(
            &self
                .resource_pack_value(Method::GET, &format!("/operations/{id}"), None, None, None)
                .await?,
        )
    }
    /// Settles an interrupted activation by keeping `server.properties` as it
    /// is now. `properties_sha256` is the hash the operation showed; a file
    /// that changed since fails with `StaleTarget`.
    pub async fn resource_pack_keep_current(
        &self,
        id: &str,
        properties_sha256: &str,
        intent: &str,
    ) -> Result<ResourcePackOperation> {
        let id = segment(id)?;
        if !id.starts_with(ACTIVATION_PREFIX) || !sha256(properties_sha256) {
            return Err(invalid());
        }
        operation(
            &self
                .resource_pack_value(
                    Method::POST,
                    &format!("/operations/{id}/resolve"),
                    Some(json!({"choice": "keepCurrent", "propertiesSha256": properties_sha256})),
                    Some(intent),
                    None,
                )
                .await?,
        )
    }

    // --- Activation -----------------------------------------------------------

    /// Plans activating `release_id`. The digest stays here for the apply.
    pub async fn resource_pack_plan(&self, release_id: &str) -> Result<ResourcePackPlan> {
        let release = segment(release_id)?;
        let value = self
            .resource_pack_value(
                Method::POST,
                "/resource-packs/plans",
                Some(json!({"releaseId": release})),
                None,
                None,
            )
            .await?;
        let changes = &value["changes"];
        let plan = ResourcePackPlan {
            plan_id: segment(&text(&value["planId"])?)
                .map_err(|_| unsupported())?
                .to_owned(),
            expires_at_ms: value["expiresAt"].as_i64().ok_or_else(unsupported)?,
            release: decode(value["release"].clone())?,
            properties: decode(changes["properties"].clone())?,
            previous_pack_url: changes["previousPackUrl"].as_str().map(str::to_owned),
            takes_over_external_pack: changes["takesOverExternalPack"]
                .as_bool()
                .ok_or_else(unsupported)?,
            restart_needed: value["restartNeeded"].as_bool().unwrap_or(true),
        };
        let digest = text(&value["digest"])?;
        if !sha256(&digest) {
            return Err(unsupported());
        }
        let mut plans = self
            .resource_packs
            .plans
            .lock()
            .map_err(|_| unsupported())?;
        let now = crate::now_ms();
        plans.retain(|_, kept| kept.expires > now);
        while plans.len() >= KEPT {
            let Some(oldest) = plans
                .iter()
                .min_by_key(|(_, kept)| kept.expires)
                .map(|(id, _)| id.clone())
            else {
                break;
            };
            plans.remove(&oldest);
        }
        plans.insert(
            plan.plan_id.clone(),
            Kept {
                digest,
                expires: plan.expires_at_ms,
            },
        );
        Ok(plan)
    }
    /// Applies the reviewed plan by its digest. A plan the Host no longer
    /// has, or one the server moved past, fails so the review plans again;
    /// either way the plan is forgotten here.
    pub async fn resource_pack_apply(&self, plan_id: &str) -> Result<ResourcePackApplied> {
        let id = segment(plan_id)?.to_owned();
        let digest = self
            .resource_packs
            .plans
            .lock()
            .map_err(|_| unsupported())?
            .get(&id)
            .map(|kept| kept.digest.clone())
            .ok_or_else(|| Error::new(ErrorCode::ConfirmationExpired))?;
        let result = self
            .resource_pack_value(
                Method::POST,
                &format!("/resource-packs/plans/{id}/apply"),
                None,
                None,
                Some(&digest),
            )
            .await;
        let value = match result {
            Ok(value) => value,
            Err(e) => {
                if matches!(
                    e.code,
                    ErrorCode::StaleTarget | ErrorCode::ConfirmationExpired | ErrorCode::NotFound
                ) {
                    if let Ok(mut plans) = self.resource_packs.plans.lock() {
                        plans.remove(&id);
                    }
                }
                return Err(match e.reason.as_deref() {
                    // The Host forgot the plan: same as one that ran out.
                    Some("plan_not_found") => Error {
                        code: ErrorCode::ConfirmationExpired,
                        ..e
                    },
                    _ => e,
                });
            }
        };
        // Applied already; an odd reply must not suggest applying again.
        let release =
            decode(value["release"].clone()).map_err(|_| Error::new(ErrorCode::OutcomeUnknown))?;
        Ok(ResourcePackApplied {
            release,
            restart_needed: value["restartNeeded"].as_bool().unwrap_or(true),
        })
    }
}
