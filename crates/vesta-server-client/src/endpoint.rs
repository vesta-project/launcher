use crate::{Error, ErrorCode, Result};
use url::{Host, Url};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Endpoint {
    url: Url,
    server: Option<String>,
}
#[derive(Clone, Debug)]
pub struct Address {
    pub endpoint: Endpoint,
    pub code: Option<String>,
    pub fingerprint: Option<String>,
    pub server_id: Option<String>,
}

#[cfg(test)]
mod native_route_tests {
    use super::Endpoint;
    const ID: &str = "0f9c2a6e-58b1-4f43-9d0e-3c9a1f6b2d7e";
    #[test]
    fn only_this_servers_native_routes_reach_the_host() {
        let endpoint = Endpoint::host("127.0.0.1").unwrap().for_server(ID).unwrap();
        for ok in [
            format!("/v1/servers/{ID}"),
            format!("/v1/servers/{ID}/power"),
            format!("/v1/servers/{ID}/operations?limit=100&cursor={ID}.v1-operations.7"),
            format!("/v1/servers/{ID}/operations/op_1-a"),
            format!("/v1/servers/{ID}/operations/op_1-a/cancel"),
            format!("/v1/servers/{ID}/files?path=config%2Fops.json"),
            format!(
                "/v1/servers/{ID}/files/content?path=logs%2Flatest.log&lines=10&direction=back"
            ),
            format!("/v1/servers/{ID}/files/preview?path=icon.png"),
            format!("/v1/servers/{ID}/files/follow?path=logs%2Flatest.log&cursor=42"),
            format!("/v1/servers/{ID}/trash?limit=50"),
            format!("/v1/servers/{ID}/trash/t_1/restore"),
            format!("/v1/servers/{ID}/uploads"),
            format!("/v1/servers/{ID}/uploads/0123abc"),
            format!("/v1/servers/{ID}/operations/backup-0b7c4c1e/resolve"),
            format!("/v1/servers/{ID}/backups"),
            format!("/v1/servers/{ID}/backups/0123456789abcdef0123456789abcdef/restore"),
            format!("/v1/servers/{ID}/worlds/active"),
            format!("/v1/servers/{ID}/worlds/active/datapacks/file%2Fextra%20pack.zip"),
            format!("/v1/servers/{ID}/pack"),
            format!(
                "/v1/servers/{ID}/pack/sync?installed=1&nonce=0123456789abcdef0123456789abcdef"
            ),
            format!("/v1/servers/{ID}/pack/ticket"),
            format!(
                "/v1/servers/{ID}/pack/artifact?revision=2&sha256={}",
                "a".repeat(64)
            ),
            format!("/v1/servers/{ID}/pack/draft"),
            format!("/v1/servers/{ID}/pack/draft/files?root=overrides&path=config%2Fa%20b.json"),
            format!("/v1/servers/{ID}/pack/draft/icon"),
            format!("/v1/servers/{ID}/pack/draft/imports"),
            format!("/v1/servers/{ID}/pack/preview"),
            format!("/v1/servers/{ID}/pack/releases/provider"),
            format!("/v1/servers/{ID}/pack/link?removeOwnedFiles=true"),
            format!("/v1/servers/{ID}/pack/link/updates"),
            format!("/v1/servers/{ID}/pack/plans/0b7c4c1e-6f0e/apply"),
            format!("/v1/servers/{ID}/pack/suggestions"),
            format!("/v1/servers/{ID}/uploads/pack-0123abcd/inspect"),
            format!("/v1/servers/{ID}/resource-packs"),
            format!("/v1/servers/{ID}/resource-packs/draft"),
            format!("/v1/servers/{ID}/resource-packs/builds"),
            format!("/v1/servers/{ID}/resource-packs/plans"),
            format!("/v1/servers/{ID}/resource-packs/plans/0123456789abcdef0123456789abcdef/apply"),
            format!("/v1/servers/{ID}/uploads/rp-0123abcd"),
            format!("/v1/servers/{ID}/operations/resource-pack-activation-0123abcd/resolve"),
            format!("/v1/servers/{ID}/software"),
            format!("/v1/servers/{ID}/software/plans"),
            format!("/v1/servers/{ID}/software/plans/0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f/apply"),
            format!("/v1/servers/{ID}/appearance"),
            format!("/v1/servers/{ID}/appearance/icon"),
            format!("/v1/servers/{ID}/appearance/game-icon"),
            format!("/v1/servers/{ID}/motd"),
            format!("/v1/servers/{ID}/motd/preview"),
            format!("/v1/servers/{ID}/sleep"),
            format!("/v1/servers/{ID}/eula"),
            format!("/v1/servers/{ID}/properties"),
            format!("/v1/servers/{ID}/java"),
            format!("/v1/servers/{ID}/java/download"),
            format!("/v1/servers/{ID}/access-sources"),
            format!("/v1/servers/{ID}/backups?limit=200"),
            format!("/v1/servers/{ID}/backups?kind=safety&limit=50"),
            format!("/v1/servers/{ID}/backups/0123456789abcdef0123456789abcdef/metadata"),
            format!("/v1/servers/{ID}/software/releases?kind=paper&limit=200"),
            format!("/v1/servers/{ID}/software/releases?kind=paper&version=1.21.4&limit=100"),
            format!("/v1/servers/{ID}/audit?limit=50&cursor={ID}.v1-audit.7"),
            format!("/v1/servers/{ID}/storage"),
            format!("/v1/servers/{ID}/players"),
            format!("/v1/servers/{ID}/players?limit=50&cursor={ID}.v1-players-ab.2"),
            format!("/v1/servers/{ID}/players/activity?limit=20"),
            format!("/v1/servers/{ID}/players/Steve_1/kick"),
            format!("/v1/servers/{ID}/players/Steve/kill"),
            format!("/v1/servers/{ID}/players/Steve/lightning"),
            format!("/v1/servers/{ID}/whitelist"),
            format!("/v1/servers/{ID}/whitelist/Steve"),
            format!("/v1/servers/{ID}/whitelist/changes?ids=a1,b2"),
            format!("/v1/servers/{ID}/ops"),
            format!("/v1/servers/{ID}/ops/Steve"),
            format!("/v1/servers/{ID}/bans"),
            format!("/v1/servers/{ID}/bans/Steve"),
            format!("/v1/servers/{ID}/console?limit=100&before={ID}.console.4"),
            format!("/v1/servers/{ID}/console/stream"),
            format!("/v1/servers/{ID}/metrics/stream"),
            format!(
                "/v1/servers/{ID}/metrics?series=game_cpu_percent,tps&from=0&to=60000&step=10000"
            ),
            format!("/v1/servers/{ID}/metrics/settings"),
            format!("/v1/servers/{ID}/metrics/capture?series=tps&from=0&step=10000"),
            format!("/v1/servers/{ID}/members?limit=50&cursor=m50"),
            format!("/v1/servers/{ID}/members/{ID}/roles"),
            format!("/v1/servers/{ID}/members/{ID}/overrides"),
            format!("/v1/servers/{ID}/members/{ID}/devices"),
            format!("/v1/servers/{ID}/roles"),
            format!("/v1/servers/{ID}/roles/capabilities"),
            format!("/v1/servers/{ID}/roles/moderator"),
            format!("/v1/servers/{ID}/roles/{ID}/reset"),
            format!("/v1/servers/{ID}/invitations"),
            format!("/v1/servers/{ID}/invitations/{ID}"),
            format!("/v1/servers/{ID}/devices"),
            format!("/v1/servers/{ID}/content?view=full&limit=500&cursor={ID}.v1-content.500.0a1b"),
            format!("/v1/servers/{ID}/content/mods%2Fsodium%201.jar"),
            format!("/v1/servers/{ID}/content/mods%2Fa.jar/identify"),
            format!("/v1/servers/{ID}/content/plans"),
            format!("/v1/servers/{ID}/content/plans/0b7c4c1e-6f0e-4d1a-9b9e-1a2b3c4d5e6f/apply"),
            format!("/v1/servers/{ID}/operations/content-0b7c4c1e-6f0e/cancel"),
            format!("/v1/servers/{ID}/operations?kind=content.remove&state=active"),
            format!("/v1/servers/{ID}/automations?limit=100&cursor={ID}.v1-automations.w1"),
            format!("/v1/servers/{ID}/automations/w.1"),
            format!("/v1/servers/{ID}/automations/w-1/run"),
            format!("/v1/servers/{ID}/operations?kind=automation&workflow=w.1&order=newest"),
            format!("/v1/servers/{ID}/operations/automation-r1"),
            format!(
                "/v1/servers/{ID}/operations/automation-r1/steps?limit=100&cursor={ID}.v1-steps.r1.6"
            ),
            format!("/v1/servers/{ID}/operations/automation-r1/resolve"),
            format!(
                "/v1/servers/{ID}/notifications?unread=true&limit=100&cursor={ID}.v1-notifications.4"
            ),
            format!("/v1/servers/{ID}/notifications/read"),
            format!("/v1/servers/{ID}/notifications/settings"),
        ] {
            let url = endpoint.route(&ok).unwrap();
            assert_eq!(&url.as_str()[url.as_str().find("/v1/").unwrap()..], ok);
        }
        let other = "6a1d1b7e-0c55-4c43-8a4b-1f2e3d4c5b6a";
        for bad in [
            format!("/v1/servers/{other}/power"),
            format!("/v1/servers/{ID}/power?x=1"),
            format!("/v1/servers/{ID}/operations/../power"),
            format!("/v1/servers/{ID}/operations/a%2F..%2Fx"),
            format!("/v1/servers/{ID}/operations?cursor=a/../b"),
            format!("/v1/servers/{ID}/power/extra"),
            format!("/v1/servers/{ID}/files/other"),
            format!("/v1/servers/{ID}/files?path=a/../b"),
            format!("/v1/servers/{ID}/trash?x=a/b"),
            format!("/v1/servers/{ID}/uploads/a%2F..%2Fx"),
            format!("/v1/servers/{other}/files?path=a"),
            format!("/v1/servers/{ID}/backups/a%2F..%2Fx"),
            format!("/v1/servers/{ID}/worlds/other"),
            format!("/v1/servers/{ID}/worlds/active/datapacks/%2E%2e"),
            format!("/v1/servers/{ID}/worlds/active/datapacks/a/b"),
            format!("/v1/servers/{ID}/pack/ticket?x=1"),
            format!("/v1/servers/{other}/pack/artifact"),
            format!("/v1/servers/{ID}/pack/sync?nonce=one#two"),
            format!("/v1/servers/{ID}/metrics/stream?installed=0"),
            format!("/v1/servers/{ID}/pack/draft?x=1"),
            format!("/v1/servers/{ID}/pack/draft/files?path=a/../b"),
            format!("/v1/servers/{ID}/pack/plans/a%2F..%2Fx/apply"),
            format!("/v1/servers/{ID}/pack/plans/p/other"),
            // Player downloads are anonymous and never go through this client.
            format!("/v1/servers/{ID}/resource-packs/{}.zip", "a".repeat(64)),
            format!("/v1/servers/{ID}/resource-packs/draft?x=1"),
            format!("/v1/servers/{ID}/resource-packs/plans/a%2F..%2Fx/apply"),
            format!("/v1/servers/{ID}/resource-packs/builds/b"),
            format!("/v1/servers/{ID}/software/plans/a%2F..%2Fx/apply"),
            format!("/v1/servers/{ID}/software/releases"),
            format!("/v1/servers/{ID}/software/releases?kind=paper/../x"),
            format!("/v1/servers/{ID}/java/other"),
            format!("/v1/servers/{ID}/access-sources?x=1"),
            format!("/v1/servers/{ID}/appearance/other"),
            format!("/v1/servers/{ID}/motd?x=1"),
            format!("/v1/servers/{ID}/properties?path=a"),
            format!("/v1/servers/{ID}/audit?cursor=a/../b"),
            // SFTP belongs to the Host; no per-server SFTP route is used.
            format!("/v1/servers/{ID}/sftp"),
            format!("/v1/servers/{ID}/sftp/keys"),
            format!("/v1/servers/{other}/appearance"),
            format!("/v1/servers/{ID}/players/a%2F..%2Fx/kick"),
            format!("/v1/servers/{ID}/players/Steve/op"),
            format!("/v1/servers/{ID}/players/{}/kick", "a".repeat(17)),
            format!("/v1/servers/{ID}/whitelist/Steve?x=1"),
            format!("/v1/servers/{ID}/whitelist/a.b"),
            format!("/v1/servers/{ID}/ops?cursor=a,b"),
            format!("/v1/servers/{ID}/console?before=a/../b"),
            format!("/v1/servers/{ID}/metrics/settings?x=1"),
            format!("/v1/servers/{ID}/metrics/other"),
            format!("/v1/servers/{ID}/members/not-a-uuid/roles"),
            format!("/v1/servers/{ID}/members/{ID}"),
            format!("/v1/servers/{ID}/roles?x=1"),
            format!("/v1/servers/{ID}/roles/a%2F..%2Fx"),
            format!("/v1/servers/{ID}/invitations/a/b"),
            format!("/v1/servers/{other}/members"),
            format!("/v1/servers/{ID}/content/%2E%2e"),
            format!("/v1/servers/{ID}/content/mods/a.jar"),
            format!("/v1/servers/{ID}/content/mods%2Fa.jar?x=1"),
            format!("/v1/servers/{ID}/content/mods%2Fa.jar/other"),
            format!("/v1/servers/{ID}/content/plans/a%2F..%2Fx/apply"),
            format!("/v1/servers/{ID}/content?cursor=a/../b"),
            format!("/v1/servers/{ID}/automations/.."),
            format!("/v1/servers/{ID}/automations/a%2Fb"),
            format!("/v1/servers/{ID}/automations/w1?x=1"),
            format!("/v1/servers/{ID}/automations/w1/runs"),
            format!("/v1/servers/{ID}/operations/a.b/steps"),
            format!("/v1/servers/{ID}/notifications/produce"),
            format!("/v1/servers/{ID}/notifications/read?upTo=1"),
            format!("/v1/servers/{ID}/notifications?cursor=a/b"),
        ] {
            // Host compatibility routes use a separate allowlist.
            assert!(endpoint.route(&bad).is_err(), "{bad}");
        }
    }
}
#[cfg(test)]
mod game_address_tests {
    use super::Endpoint;
    #[test]
    fn game_port_uses_validated_host_for_saved_endpoints() {
        for (endpoint, expected) in [
            ("localhost:8443", "localhost:25565"),
            ("https://example.com:8443/", "example.com:25565"),
            ("[::1]:8443", "[::1]:25565"),
            ("127.0.0.1:8443", "127.0.0.1:25565"),
        ] {
            assert_eq!(
                Endpoint::parse(endpoint).unwrap().game_address(25565),
                expected
            );
        }
    }
}
impl Endpoint {
    pub fn parse(input: &str) -> Result<Self> {
        let bad = || Error::new(ErrorCode::InvalidAddress);
        if input.len() > 2048
            || input.chars().any(|c| c.is_control() || c.is_whitespace())
            || input.contains('\\')
        {
            return Err(bad());
        }
        let raw = if input.contains("://") {
            input.to_owned()
        } else {
            format!("https://{input}")
        };
        let mut url = Url::parse(&raw).map_err(|_| bad())?;
        if url.scheme() != "https"
            || url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
            || url.query().is_some()
            || url.path() != "/"
            || url.port() == Some(0)
            || raw
                .split("://")
                .nth(1)
                .unwrap_or("")
                .split('/')
                .next()
                .unwrap_or("")
                .contains('@')
        {
            return Err(bad());
        }
        if url.port().is_none() && !raw.trim_end_matches('/').ends_with(":443") {
            url.set_port(Some(8443)).map_err(|_| bad())?;
        }
        Ok(Self { url, server: None })
    }
    pub fn host(input: &str) -> Result<Self> {
        let raw = if input.contains("://") {
            input.to_owned()
        } else {
            format!("https://{input}")
        };
        let mut url = Url::parse(&raw).map_err(|_| Error::new(ErrorCode::InvalidAddress))?;
        if url.port().is_none() && !raw.trim_end_matches('/').ends_with(":443") {
            url.set_port(Some(25500))
                .map_err(|_| Error::new(ErrorCode::InvalidAddress))?;
        }
        Self::parse(url.as_str())
    }
    pub fn for_server(mut self, id: &str) -> Result<Self> {
        uuid::Uuid::parse_str(id).map_err(|_| Error::new(ErrorCode::InvalidInput))?;
        self.server = Some(id.to_owned());
        Ok(self)
    }
    pub(crate) fn server_id(&self) -> Option<&str> {
        self.server.as_deref()
    }
    pub fn is_host_server(&self) -> bool {
        self.server.is_some()
    }
    pub fn url(&self) -> &Url {
        &self.url
    }
    /// Use the management host with Minecraft's separately advertised port.
    pub fn game_address(&self, port: u16) -> String {
        let host = match self.url.host().expect("validated host") {
            Host::Ipv6(value) => format!("[{value}]"),
            value => value.to_string(),
        };
        format!("{host}:{port}")
    }
    pub fn display(&self) -> String {
        let host = match self.url.host().expect("validated host") {
            Host::Ipv6(v) => format!("[{v}]"),
            h => h.to_string(),
        };
        format!(
            "{host}:{}",
            self.url.port_or_known_default().unwrap_or(8443)
        )
    }
    pub(crate) fn route(&self, path: &str) -> Result<Url> {
        if native_path(path) {
            let target = path
                .trim_start_matches("/v1/servers/")
                .split(['/', '?'])
                .next()
                .unwrap_or_default();
            if self.server.as_deref() != Some(target) {
                return Err(Error::new(ErrorCode::InvalidInput));
            }
            return self
                .url
                .join(path)
                .map_err(|_| Error::new(ErrorCode::InvalidInput));
        }
        if !path.starts_with("/api/v3/")
            || path.contains('#')
            || path.split('?').next().unwrap_or(path).contains("..")
        {
            return Err(Error::new(ErrorCode::InvalidInput));
        }
        let mapped;
        let path = if let Some(id) = &self.server {
            let suffix = path
                .strip_prefix("/api/v3/")
                .ok_or_else(|| Error::new(ErrorCode::InvalidInput))?;
            // Only the routes answered directly by the Host survive the worker
            // API retirement. Keep this list closed so a feature fallback can
            // never forward an old worker request to a Host.
            let route = suffix.split('?').next().unwrap_or_default();
            let segments = route.split('/').collect::<Vec<_>>();
            if !matches!(
                segments.as_slice(),
                [
                    "manage",
                    "default-access" | "enabled" | "startup" | "storage"
                ] | ["manage", "users" | "roles" | "devices" | "invitations", ..]
            ) {
                return Err(Error::new(ErrorCode::Unsupported));
            }
            mapped = format!("/v1/servers/{id}/{suffix}");
            &mapped
        } else {
            path
        };
        self.url
            .join(path)
            .map_err(|_| Error::new(ErrorCode::InvalidInput))
    }
}
pub(crate) fn workspace_path(path: &str) -> bool {
    path.strip_prefix("/v1/servers/")
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id))
}
/// Native v1 routes of one server: the summary and settings, power,
/// operations, files, backups, worlds, packs, software and the settings
/// documents. Only the operations, audit, file and pack reads take a query.
pub(crate) fn native_path(path: &str) -> bool {
    let (path, query) = match path.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (path, None),
    };
    let Some(rest) = path.strip_prefix("/v1/servers/") else {
        return false;
    };
    let mut parts = rest.split('/');
    if !parts
        .next()
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id))
    {
        return false;
    }
    let operation = |id: &str| {
        !id.is_empty()
            && id.len() <= 256
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    };
    // One percent-encoded segment that is never a dot segment once decoded.
    let datapack = |id: &str| {
        let dots = id.to_ascii_lowercase().replace("%2e", ".");
        !id.is_empty()
            && id.len() <= 768
            && dots != "."
            && dots != ".."
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'%'))
    };
    // An automation id: the Agent's id syntax, never a dot segment.
    let automation =
        |id: &str| operation(&id.replace('.', "_")) && id != "." && id != ".." && id.len() <= 128;
    // A Minecraft player name.
    let player = |name: &str| {
        (1..=16).contains(&name.len())
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    };
    let tail = parts.collect::<Vec<_>>();
    let known = match tail.as_slice() {
        [] | ["power"] | ["operations"] => true,
        ["operations", id] | ["operations", id, "cancel"] => operation(id),
        ["files"] | ["files", "content" | "preview" | "follow"] | ["trash"] | ["uploads"] => true,
        ["trash", id] | ["trash", id, "restore"] | ["uploads", id] => operation(id),
        ["operations", id, "resolve"] => operation(id),
        ["backups"] | ["backups", "settings" | "storage" | "export"] => true,
        ["backups", id] | ["backups", id, "verify" | "restore" | "metadata"] => operation(id),
        ["worlds"] | ["worlds", "active"] | ["worlds", "active", "datapacks"] => true,
        ["worlds", "active", "datapacks", id] => datapack(id),
        ["uploads", id, "inspect"] => operation(id),
        ["pack"]
        | ["pack", "draft" | "preview" | "releases" | "link" | "plans" | "suggestions"]
        | ["pack", "sync" | "ticket" | "artifact"]
        | ["pack", "draft", "files" | "icon" | "imports"]
        | ["pack", "releases", "provider"]
        | ["pack", "link", "updates"] => true,
        ["pack", "plans", id, "apply"] => operation(id),
        ["resource-packs"] | ["resource-packs", "draft" | "builds" | "plans"] => true,
        ["resource-packs", "plans", id, "apply"] => operation(id),
        ["software"] | ["software", "plans" | "releases"] => true,
        ["software", "plans", id, "apply"] => operation(id),
        // Settings documents. SFTP stays the Host's and is not offered here.
        ["appearance"]
        | ["appearance", "icon" | "game-icon"]
        | ["motd"]
        | ["motd", "preview"]
        | ["sleep"]
        | ["eula"]
        | ["properties"]
        | ["java"]
        | ["java", "download"]
        | ["access-sources"]
        | ["audit"]
        | ["storage"] => true,
        // Players, the moderation lists, console and metrics.
        ["players"] | ["players", "activity"] => true,
        ["players", name, "kick" | "kill" | "lightning"] => player(name),
        ["whitelist"] | ["whitelist", "changes"] | ["ops"] | ["bans"] => true,
        ["whitelist" | "ops" | "bans", name] => player(name),
        ["console"]
        | ["console", "stream"]
        | ["metrics"]
        | ["metrics", "settings" | "capture" | "stream"] => true,
        // Members, roles and invitations, answered by the Host.
        ["members"] | ["roles"] | ["roles", "capabilities"] | ["invitations"] | ["devices"] => true,
        ["members", id, "roles" | "overrides" | "devices"] => {
            uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == *id)
        }
        ["roles", id] | ["roles", id, "reset"] | ["invitations", id] => operation(id),
        // Content: an item is its path as one percent-encoded segment.
        ["content"] | ["content", "plans"] => true,
        ["content", "plans", id, "apply"] => operation(id),
        ["content", item] | ["content", item, "identify"] => datapack(item),
        // Automations (their runs are operations) and the inbox.
        ["automations"] => true,
        ["automations", id] | ["automations", id, "run"] => automation(id),
        ["operations", id, "steps"] => operation(id),
        ["notifications"] | ["notifications", "read" | "settings"] => true,
        _ => false,
    };
    // Lists that page or filter; metrics and kept changes name several
    // values with `,`.
    let listed = matches!(
        tail.as_slice(),
        ["players"]
            | ["players", "activity"]
            | ["whitelist", "changes"]
            | ["console"]
            | ["metrics"]
            | ["metrics", "capture"]
            | ["members"]
            | ["content"]
            | ["automations"]
            | ["notifications"]
            | ["backups"]
            | ["software", "releases"]
            | ["operations", _, "steps"]
    );
    // File paths travel form-encoded in `path=`: `/` is `%2F`, a space `+`.
    let files = matches!(tail.as_slice(), ["files", ..] | ["trash"]);
    // Pack draft paths are percent-encoded; unlink names what it removes.
    let pack = matches!(
        tail.as_slice(),
        ["pack", "draft", "files"] | ["pack", "link"]
    );
    let releases = matches!(tail.as_slice(), ["software", "releases"]);
    known
        && (!releases || query.is_some())
        && query.is_none_or(|query| {
            let pack_transfer = matches!(tail.as_slice(), ["pack", "sync" | "artifact"]);
            (tail == ["operations"]
                || tail == ["audit"]
                || files
                || pack
                || pack_transfer
                || listed)
                && query.bytes().all(|b| {
                    b.is_ascii_alphanumeric()
                        || matches!(b, b'=' | b'&' | b'.' | b'_' | b'-')
                        || (listed && b == b',')
                        || (files && matches!(b, b'%' | b'+' | b'*'))
                        || (pack && matches!(b, b'%' | b'~'))
                })
        })
}
pub fn fingerprint(value: &str) -> Result<String> {
    if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(Error::new(ErrorCode::InvalidInput));
    }
    Ok(value.to_ascii_lowercase())
}
impl Address {
    pub fn parse(input: &str) -> Result<Self> {
        let input = input.trim();
        if !input.starts_with("vesta:") {
            return Ok(Self {
                endpoint: Endpoint::parse(input)?,
                code: None,
                fingerprint: None,
                server_id: None,
            });
        }
        let bad = || Error::new(ErrorCode::InvalidAddress);
        let link = Url::parse(input).map_err(|_| bad())?;
        if link.host_str() != Some("pair")
            || !link.username().is_empty()
            || link.password().is_some()
            || link.fragment().is_some()
            || !matches!(link.path(), "" | "/")
            || link.port().is_some()
        {
            return Err(bad());
        }
        let mut fields = std::collections::HashMap::new();
        for (k, v) in link.query_pairs() {
            if !["endpoint", "code", "fp", "sid"].contains(&k.as_ref())
                || fields.insert(k.into_owned(), v.into_owned()).is_some()
            {
                return Err(bad());
            }
        }
        let endpoint = Endpoint::parse(fields.get("endpoint").ok_or_else(bad)?)?;
        let code = fields
            .remove("code")
            .filter(|v| !v.is_empty() && v.len() <= 256)
            .ok_or_else(bad)?;
        let fp = fingerprint(&fields.remove("fp").ok_or_else(bad)?).map_err(|_| bad())?;
        let server_id = fields
            .remove("sid")
            .filter(|v| !v.is_empty() && v.len() <= 256 && !v.chars().any(char::is_control))
            .ok_or_else(bad)?;
        Ok(Self {
            endpoint,
            code: Some(code),
            fingerprint: Some(fp),
            server_id: Some(server_id),
        })
    }
}
