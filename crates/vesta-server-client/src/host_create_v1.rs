//! Creating and importing servers on API v1 Hosts (`server-create-v1`, `catalogue-v1`).
//!
//! The pages keep the shapes they already read (jobs with a review confirmation, folder
//! listings, catalogue lists); this module turns each old Host action into its v1 request
//! and the v1 reply back into that shape. A create or import job is one Host operation,
//! `create-<jobId>` or `import-<jobId>`, and the review's confirmation is the operation's
//! digest, sent back in `If-Match` when applying.
use crate::{Error, ErrorCode, Result};
use serde_json::{json, Map, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Flow {
    Create,
    Import,
}
impl Flow {
    fn prefix(self) -> &'static str {
        match self {
            Self::Create => "create-",
            Self::Import => "import-",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CreateCall {
    FolderRoots,
    FolderResolve,
    FolderList,
    FolderCheck,
    ImportCandidates,
    ImportInspect,
    ImportResources,
    Plan(Flow),
    Apply(Flow),
    Job(Flow),
    Cancel(Flow),
    Resume(Flow),
    Start(Flow),
    CatalogueMinecraft,
    CatalogueSoftware,
    CreateDefaults,
    CreateRestoreSources,
}
impl CreateCall {
    /// The capability a Host advertises when it serves this call on v1.
    pub fn capability(self) -> &'static str {
        match self {
            Self::CatalogueMinecraft
            | Self::CatalogueSoftware
            | Self::CreateDefaults
            | Self::CreateRestoreSources
            | Self::Plan(Flow::Create)
            | Self::Apply(Flow::Create)
            | Self::Job(Flow::Create)
            | Self::Cancel(Flow::Create)
            | Self::Resume(Flow::Create)
            | Self::Start(Flow::Create) => "catalogue-v1",
            _ => "server-create-v1",
        }
    }
}

#[derive(Debug, PartialEq)]
pub struct V1Request {
    pub method: &'static str,
    pub path: String,
    pub body: Option<Value>,
    /// Already quoted.
    pub if_match: Option<String>,
}

fn invalid() -> Error {
    Error::new(ErrorCode::InvalidInput)
}
fn field<'a>(body: Option<&'a Value>, name: &str) -> Option<&'a Value> {
    body.and_then(|body| body.get(name))
        .filter(|v| !v.is_null())
}
fn text<'a>(body: Option<&'a Value>, name: &str) -> Option<&'a str> {
    field(body, name).and_then(Value::as_str)
}
/// A job id from the page: a UUID, as the old routes required.
fn job(id: Option<&str>) -> Result<String> {
    let id = id.ok_or_else(invalid)?;
    uuid::Uuid::parse_str(id).map_err(|_| invalid())?;
    Ok(id.to_owned())
}
fn query(pairs: &[(&str, String)]) -> String {
    if pairs.is_empty() {
        return String::new();
    }
    let mut out = url::form_urlencoded::Serializer::new(String::new());
    for (name, value) in pairs {
        out.append_pair(name, value);
    }
    format!("?{}", out.finish())
}
/// The review's confirmation as a strong validator: base64url, as the Host hands it out.
fn digest(confirmation: Option<&str>) -> Result<String> {
    let value = confirmation
        .filter(|v| {
            !v.is_empty()
                && v.len() <= 128
                && v.bytes().all(|b| {
                    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'=' | b'+' | b'/')
                })
        })
        .ok_or_else(invalid)?;
    Ok(format!("\"{value}\""))
}
fn port(body: Option<&Value>) -> Option<String> {
    field(body, "gamePort")
        .and_then(Value::as_u64)
        .map(|p| p.to_string())
}
fn memory(body: Option<&Value>) -> Option<String> {
    field(body, "memoryMiB")
        .and_then(Value::as_u64)
        .map(|m| m.to_string())
}
fn copy(from: Option<&Value>, to: &mut Map<String, Value>, names: &[&str]) {
    for name in names {
        if let Some(value) = field(from, name) {
            to.insert((*name).to_owned(), value.clone());
        }
    }
}

/// The v1 request for one old Host action. `id` is the job id the page holds.
pub fn request(call: CreateCall, id: Option<&str>, body: Option<&Value>) -> Result<V1Request> {
    let get = |path: String| V1Request {
        method: "GET",
        path,
        body: None,
        if_match: None,
    };
    let post = |path: String, body: Option<Value>| V1Request {
        method: "POST",
        path,
        body,
        if_match: None,
    };
    let operation = |flow: Flow| -> Result<String> {
        Ok(format!("/v1/host/operations/{}{}", flow.prefix(), job(id)?))
    };
    Ok(match call {
        CreateCall::FolderRoots => get("/v1/host/folders".into()),
        CreateCall::FolderResolve => {
            let root = text(body, "rootId").ok_or_else(invalid)?;
            let mut pairs = vec![("root", root.to_owned())];
            if let Some(path) = text(body, "relativePath").filter(|p| !p.is_empty()) {
                pairs.push(("path", path.to_owned()));
            }
            get(format!("/v1/host/folders{}", query(&pairs)))
        }
        CreateCall::FolderList => {
            let token = text(body, "folderToken").ok_or_else(invalid)?;
            let mut pairs = vec![("folderToken", token.to_owned())];
            if let Some(cursor) = text(body, "cursor") {
                pairs.push(("cursor", cursor.to_owned()));
            }
            get(format!("/v1/host/folders{}", query(&pairs)))
        }
        CreateCall::FolderCheck => {
            let path = text(body, "path").ok_or_else(invalid)?;
            get(format!(
                "/v1/host/folders{}",
                query(&[("path", path.to_owned())])
            ))
        }
        CreateCall::ImportCandidates => get("/v1/host/folders/candidates".into()),
        CreateCall::ImportInspect => {
            let token = text(body, "folderToken").ok_or_else(invalid)?;
            let mut pairs = vec![("folderToken", token.to_owned())];
            if let Some(port) = port(body) {
                pairs.push(("gamePort", port));
            }
            get(format!("/v1/host/folders/inspection{}", query(&pairs)))
        }
        CreateCall::ImportResources => {
            let mut pairs = Vec::new();
            if let Some(port) = port(body) {
                pairs.push(("gamePort", port));
            }
            if let Some(memory) = memory(body) {
                pairs.push(("memoryMiB", memory));
            }
            get(format!("/v1/host/resources{}", query(&pairs)))
        }
        CreateCall::Plan(Flow::Import) => {
            let mut out = Map::new();
            out.insert("source".into(), json!("import"));
            copy(
                body,
                &mut out,
                &[
                    "name",
                    "folderToken",
                    "gamePort",
                    "memoryMiB",
                    "launchChoice",
                    "minecraftVersion",
                ],
            );
            post("/v1/servers".into(), Some(Value::Object(out)))
        }
        CreateCall::Plan(Flow::Create) => {
            // The EULA is never part of a v1 create; it is answered when applying.
            let mut out = Map::new();
            copy(body, &mut out, &["name", "gamePort", "memoryMiB"]);
            let source = field(body, "source");
            match text(body, "kind") {
                Some("new") => {
                    out.insert("source".into(), json!("new"));
                    copy(body, &mut out, &["minecraftVersion", "software"]);
                }
                Some("modpack" | "restore") => {
                    match source.and_then(|s| s.get("kind")).and_then(Value::as_str) {
                        Some("provider") => {
                            out.insert("source".into(), json!("modpack"));
                            copy(source, &mut out, &["provider", "projectId", "versionId"]);
                        }
                        Some("upload") => {
                            out.insert("source".into(), json!("upload"));
                            copy(source, &mut out, &["uploadId"]);
                        }
                        Some("snapshot") => {
                            out.insert("source".into(), json!("restore"));
                            copy(source, &mut out, &["sourceId"]);
                        }
                        _ => return Err(invalid()),
                    }
                }
                _ => return Err(invalid()),
            }
            post("/v1/servers".into(), Some(Value::Object(out)))
        }
        CreateCall::Apply(flow) => {
            let mut out = Map::new();
            copy(body, &mut out, &["acknowledgedWarnings", "eulaAccepted"]);
            if flow == Flow::Import {
                copy(body, &mut out, &["sourceStoppedConfirmed"]);
            }
            V1Request {
                method: "POST",
                path: format!("{}/apply", operation(flow)?),
                body: Some(Value::Object(out)),
                if_match: Some(digest(text(body, "confirmation"))?),
            }
        }
        CreateCall::Job(flow) => get(operation(flow)?),
        CreateCall::Cancel(flow) => post(format!("{}/cancel", operation(flow)?), Some(json!({}))),
        CreateCall::Resume(flow) => post(
            format!("{}/resolve", operation(flow)?),
            Some(json!({"choice":"resume"})),
        ),
        CreateCall::Start(flow) => post(format!("{}/start", operation(flow)?), Some(json!({}))),
        CreateCall::CatalogueMinecraft => get("/v1/catalogue/minecraft".into()),
        CreateCall::CatalogueSoftware => {
            let version = text(body, "minecraftVersion").ok_or_else(invalid)?;
            get(format!(
                "/v1/catalogue/software{}",
                query(&[("minecraftVersion", version.to_owned())])
            ))
        }
        CreateCall::CreateDefaults => get("/v1/catalogue/defaults".into()),
        CreateCall::CreateRestoreSources => get("/v1/catalogue/restore-sources".into()),
    })
}

/// A v1 operation as the old job the pages read: `jobId` without its prefix, and the
/// review's digest as its confirmation.
fn job_view(mut operation: Value) -> Value {
    let id = operation["operationId"]
        .as_str()
        .and_then(|id| id.split_once('-').map(|(_, rest)| rest.to_owned()))
        .unwrap_or_default();
    if let Some(review) = operation["review"].as_object_mut() {
        if let Some(digest) = review.remove("digest") {
            review.insert("confirmation".into(), digest);
        }
    }
    json!({
        "jobId": id,
        "state": operation["state"],
        "phase": operation["phase"],
        "error": operation["error"],
        "progress": operation["progress"],
        "review": operation["review"],
        "serverId": operation["serverId"],
    })
}
fn folder_entries(items: &Value) -> Value {
    Value::Array(
        items
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .map(|item| {
                        let mut item = item.clone();
                        if let Some(object) = item.as_object_mut() {
                            object.insert("kind".into(), json!("directory"));
                        }
                        item
                    })
                    .collect()
            })
            .unwrap_or_default(),
    )
}

/// The v1 reply in the shape the old action returned.
pub fn response(call: CreateCall, value: Value) -> Value {
    match call {
        CreateCall::FolderRoots => json!({
            "roots": value["items"].as_array().map(|roots| roots.iter().map(|root| json!({
                "rootId": root["rootId"],
                "label": root["label"],
                "displayPath": root["path"],
                "readable": root["readable"],
            })).collect::<Vec<_>>()).unwrap_or_default(),
            "revision": value["revision"],
        }),
        CreateCall::FolderResolve => json!({
            "folderToken": value["folderToken"],
            "displayPath": value["path"],
            "status": value["status"],
        }),
        CreateCall::FolderList => json!({
            "displayPath": value["path"],
            "entries": folder_entries(&value["items"]),
            "nextCursor": value["next"],
        }),
        CreateCall::FolderCheck => json!({
            "path": value["path"],
            "status": value["status"],
            "folderToken": value["folderToken"],
            "remediationCommand": value["remediationCommand"],
        }),
        CreateCall::ImportCandidates => json!({
            "candidates": value["items"],
            "warnings": value["warnings"],
        }),
        CreateCall::Plan(_) | CreateCall::Cancel(_) => {
            let job = job_view(value);
            json!({"jobId": job["jobId"], "state": job["state"]})
        }
        CreateCall::Apply(_) => {
            let job = job_view(value);
            json!({"jobId": job["jobId"], "serverId": job["serverId"]})
        }
        CreateCall::Job(_) | CreateCall::Resume(_) | CreateCall::Start(_) => job_view(value),
        CreateCall::CatalogueMinecraft => json!({
            "versions": value["items"],
            "latestStable": value["latestStable"],
        }),
        CreateCall::CatalogueSoftware => json!({
            "minecraftVersion": value["minecraftVersion"],
            "kinds": value["items"],
        }),
        CreateCall::CreateRestoreSources => json!({"sources": value["items"]}),
        CreateCall::ImportInspect | CreateCall::ImportResources | CreateCall::CreateDefaults => {
            value
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const JOB: &str = "0b7c4c1e-6f0e-4a55-9a3c-2f7f0d6d7b10";

    #[test]
    fn plans_become_one_create_with_its_source_and_no_eula() {
        let new = request(
            CreateCall::Plan(Flow::Create),
            None,
            Some(&json!({"kind":"new","name":"A","gamePort":null,"memoryMiB":2048,"eulaAccepted":false,
                "minecraftVersion":"26.1","software":{"kind":"paper","build":null,"loaderVersion":null}})),
        )
        .unwrap();
        assert_eq!((new.method, new.path.as_str()), ("POST", "/v1/servers"));
        assert_eq!(
            new.body.unwrap(),
            json!({"source":"new","name":"A","memoryMiB":2048,"minecraftVersion":"26.1",
                "software":{"kind":"paper","build":null,"loaderVersion":null}})
        );
        for (source, expected) in [
            (
                json!({"kind":"provider","provider":"modrinth","projectId":"p","versionId":"v"}),
                json!({"source":"modpack","name":"A","provider":"modrinth","projectId":"p","versionId":"v"}),
            ),
            (
                json!({"kind":"upload","uploadId":"u"}),
                json!({"source":"upload","name":"A","uploadId":"u"}),
            ),
            (
                json!({"kind":"snapshot","sourceId":"s"}),
                json!({"source":"restore","name":"A","sourceId":"s"}),
            ),
        ] {
            let plan = request(
                CreateCall::Plan(Flow::Create),
                None,
                Some(&json!({"kind":"modpack","name":"A","eulaAccepted":false,"source":source})),
            )
            .unwrap();
            assert_eq!(plan.body.unwrap(), expected);
        }
        assert!(request(
            CreateCall::Plan(Flow::Create),
            None,
            Some(&json!({"kind":"x"}))
        )
        .is_err());
        let import = request(
            CreateCall::Plan(Flow::Import),
            None,
            Some(&json!({"folderToken":"t","name":"B","gamePort":25570,"memoryMiB":null,"launchChoice":null,"minecraftVersion":null})),
        )
        .unwrap();
        assert_eq!(
            import.body.unwrap(),
            json!({"source":"import","folderToken":"t","name":"B","gamePort":25570})
        );
    }

    #[test]
    fn job_actions_address_the_operation_and_apply_sends_the_digest() {
        let apply = request(
            CreateCall::Apply(Flow::Import),
            Some(JOB),
            Some(
                &json!({"planId":"p","confirmation":"abc-_DEF","acknowledgedWarnings":["w"],
                "eulaAccepted":true,"sourceStoppedConfirmed":true}),
            ),
        )
        .unwrap();
        assert_eq!(
            apply,
            V1Request {
                method: "POST",
                path: format!("/v1/host/operations/import-{JOB}/apply"),
                body: Some(
                    json!({"acknowledgedWarnings":["w"],"eulaAccepted":true,"sourceStoppedConfirmed":true})
                ),
                if_match: Some("\"abc-_DEF\"".into()),
            }
        );
        let create = request(
            CreateCall::Apply(Flow::Create),
            Some(JOB),
            Some(&json!({"confirmation":"x","acknowledgedWarnings":[],"eulaAccepted":true,"sourceStoppedConfirmed":true})),
        )
        .unwrap();
        assert_eq!(
            create.body.unwrap(),
            json!({"acknowledgedWarnings":[],"eulaAccepted":true})
        );
        // No job id, a confirmation that is not a token, or a path in the id are refused.
        assert!(request(
            CreateCall::Apply(Flow::Create),
            None,
            Some(&json!({"confirmation":"x"}))
        )
        .is_err());
        assert!(request(
            CreateCall::Apply(Flow::Create),
            Some(JOB),
            Some(&json!({"confirmation":"a\"b"}))
        )
        .is_err());
        assert!(request(CreateCall::Job(Flow::Create), Some("../x"), None).is_err());
        let resume = request(CreateCall::Resume(Flow::Create), Some(JOB), None).unwrap();
        assert_eq!(
            (resume.path, resume.body),
            (
                format!("/v1/host/operations/create-{JOB}/resolve"),
                Some(json!({"choice":"resume"}))
            )
        );
        for (call, suffix) in [
            (CreateCall::Job(Flow::Import), ""),
            (CreateCall::Cancel(Flow::Import), "/cancel"),
            (CreateCall::Start(Flow::Import), "/start"),
        ] {
            let request = request(call, Some(JOB), None).unwrap();
            assert_eq!(
                request.path,
                format!("/v1/host/operations/import-{JOB}{suffix}")
            );
        }
    }

    #[test]
    fn folder_and_catalogue_reads_are_encoded_queries() {
        let list = request(
            CreateCall::FolderList,
            None,
            Some(&json!({"folderToken":"a+b/c=","cursor":"n 1"})),
        )
        .unwrap();
        assert_eq!(
            list.path,
            "/v1/host/folders?folderToken=a%2Bb%2Fc%3D&cursor=n+1"
        );
        let resolve = request(
            CreateCall::FolderResolve,
            None,
            Some(&json!({"rootId":"r1","relativePath":"a/b"})),
        )
        .unwrap();
        assert_eq!(resolve.path, "/v1/host/folders?root=r1&path=a%2Fb");
        let check = request(
            CreateCall::FolderCheck,
            None,
            Some(&json!({"path":"/srv/mc & co"})),
        )
        .unwrap();
        assert_eq!(check.path, "/v1/host/folders?path=%2Fsrv%2Fmc+%26+co");
        assert_eq!(
            request(
                CreateCall::ImportResources,
                None,
                Some(&json!({"gamePort":null,"memoryMiB":1024}))
            )
            .unwrap()
            .path,
            "/v1/host/resources?memoryMiB=1024"
        );
        assert_eq!(
            request(
                CreateCall::CatalogueSoftware,
                None,
                Some(&json!({"minecraftVersion":"26.1"}))
            )
            .unwrap()
            .path,
            "/v1/catalogue/software?minecraftVersion=26.1"
        );
        assert!(request(CreateCall::CatalogueSoftware, None, None).is_err());
        assert_eq!(CreateCall::CatalogueMinecraft.capability(), "catalogue-v1");
        assert_eq!(CreateCall::Plan(Flow::Create).capability(), "catalogue-v1");
        assert_eq!(
            CreateCall::Plan(Flow::Import).capability(),
            "server-create-v1"
        );
        assert_eq!(CreateCall::FolderRoots.capability(), "server-create-v1");
    }

    #[test]
    fn replies_keep_the_shapes_the_pages_read() {
        let operation = json!({"operationId":format!("create-{JOB}"),"kind":"server.create","state":"review",
            "phase":"resolving","error":null,"progress":{"filesDone":0},"serverId":null,"cancellable":true,
            "review":{"planId":"p","digest":"tok","expiresAt":"t","summary":{},"blockers":[],"warnings":[]},
            "links":{"self":"x"}});
        let job = response(CreateCall::Job(Flow::Create), operation.clone());
        assert_eq!(job["jobId"], JOB);
        assert_eq!(job["review"]["confirmation"], "tok");
        assert!(job["review"].get("digest").is_none() && job.get("links").is_none());
        assert_eq!(
            response(CreateCall::Plan(Flow::Create), operation.clone()),
            json!({"jobId":JOB,"state":"review"})
        );
        assert_eq!(
            response(CreateCall::Apply(Flow::Create), operation),
            json!({"jobId":JOB,"serverId":null})
        );
        let roots = response(
            CreateCall::FolderRoots,
            json!({"items":[{"rootId":"r1","label":"Imports","path":"/srv","readable":true,"kind":"configured"}],"next":null,"revision":"3"}),
        );
        assert_eq!(
            roots,
            json!({"roots":[{"rootId":"r1","label":"Imports","displayPath":"/srv","readable":true}],"revision":"3"})
        );
        let list = response(
            CreateCall::FolderList,
            json!({"path":"/srv","status":"ok","folderToken":"t","items":[{"name":"a","folderToken":"u","readable":true}],"next":"c"}),
        );
        assert_eq!(list["displayPath"], "/srv");
        assert_eq!(list["nextCursor"], "c");
        assert_eq!(list["entries"][0]["kind"], "directory");
        assert_eq!(
            response(
                CreateCall::CatalogueMinecraft,
                json!({"items":[{"id":"26.1"}],"next":null,"latestStable":"26.1"})
            ),
            json!({"versions":[{"id":"26.1"}],"latestStable":"26.1"})
        );
        assert_eq!(
            response(
                CreateCall::CatalogueSoftware,
                json!({"minecraftVersion":"26.1","items":[],"next":null})
            ),
            json!({"minecraftVersion":"26.1","kinds":[]})
        );
        assert_eq!(
            response(
                CreateCall::CreateRestoreSources,
                json!({"items":[],"next":null})
            ),
            json!({"sources":[]})
        );
    }
}
