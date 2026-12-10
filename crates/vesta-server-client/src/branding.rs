//! Server branding and the optional game icon.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::header::{HeaderMap, CONTENT_TYPE, IF_MATCH, IF_NONE_MATCH};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IconSource {
    #[default]
    Launcher,
    Game,
}

pub const MAX_ICON_BYTES: usize = 256 * 1024;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerBranding {
    pub name: String,
    pub description: Option<String>,
    pub revision: String,
    #[serde(default)]
    pub icon_source: IconSource,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamedDevice {
    pub id: String,
    pub name: String,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrandingPatch {
    pub name: Option<String>,
    pub description: Option<String>,
    pub icon_source: Option<IconSource>,
}
impl BrandingPatch {
    pub fn wire(&self, expected: &str) -> Result<Value> {
        let revision = expected
            .parse::<i64>()
            .ok()
            .filter(|n| *n >= 0 && n.to_string() == expected);
        if revision.is_none()
            || (self.name.is_none() && self.description.is_none() && self.icon_source.is_none())
        {
            return Err(Error::new(ErrorCode::InvalidInput));
        }
        let mut value = json!({"expected_revision":expected});
        if let Some(name) = &self.name {
            value["name"] = json!(name);
        }
        if let Some(description) = &self.description {
            value["description"] = json!(description);
        }
        if let Some(source) = self.icon_source {
            value["icon_source"] = json!(source);
        }
        Ok(value)
    }
}
pub fn decode_icon(png: &str) -> Result<Vec<u8>> {
    if png.len() > MAX_ICON_BYTES.div_ceil(3) * 4 {
        return Err(Error::new(ErrorCode::InvalidInput));
    }
    let bytes = STANDARD
        .decode(png)
        .map_err(|_| Error::new(ErrorCode::InvalidInput))?;
    if bytes.len() > MAX_ICON_BYTES || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err(Error::new(ErrorCode::InvalidInput));
    }
    Ok(bytes)
}
fn strong_etag(value: &str) -> bool {
    value.len() == 66
        && value.starts_with('"')
        && value.ends_with('"')
        && value.as_bytes()[1..65]
            .iter()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
}
impl Client {
    pub async fn branding(&self) -> Result<ServerBranding> {
        if self.native(crate::settings_v1::APPEARANCE).await {
            return self.appearance_v1().await;
        }
        from_wire(self.get("server", true, "config.view").await?)
    }
    pub async fn branding_update(
        &self,
        patch: BrandingPatch,
        expected: &str,
        intent: &str,
    ) -> Result<ServerBranding> {
        if self.native(crate::settings_v1::APPEARANCE).await {
            return self.appearance_update_v1(&patch, expected).await;
        }
        from_wire(
            self.management_mutate(
                Method::PATCH,
                "server",
                Some(patch.wire(expected)?),
                intent,
                "config.edit",
            )
            .await?,
        )
    }
    async fn icon_read(&self, path: &str) -> Result<Option<(String, String)>> {
        let response = self
            .file_request(crate::file_transport::Request {
                method: Method::GET,
                path: path.into(),
                body: vec![],
                headers: HeaderMap::new(),
                key: None,
                bulk: false,
            })
            .await;
        let response = match response {
            Ok(v) => v,
            Err(e) if e.code == ErrorCode::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        if response.header("content-type")?.split(';').next() != Some("image/png") {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        let etag = response.header("etag")?.to_owned();
        if !strong_etag(&etag) {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        let bytes = response.bytes(MAX_ICON_BYTES).await?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err(Error::new(ErrorCode::Unsupported));
        }
        Ok(Some((STANDARD.encode(bytes), etag)))
    }
    /// The launcher icon's route: `appearance/icon` on Hosts with
    /// `server-appearance-v1`, where the PNG is the body of a small PUT.
    async fn icon_path(&self, game: bool) -> String {
        match (self.native(crate::settings_v1::APPEARANCE).await, game) {
            (true, false) => self.native_route("/appearance/icon"),
            (true, true) => self.native_route("/appearance/game-icon"),
            (false, false) => "/api/v3/manage/server/icon".into(),
            (false, true) => "/api/v3/manage/server/game-icon".into(),
        }
    }
    pub async fn icon(&self) -> Result<Option<String>> {
        Ok(self
            .icon_read(&self.icon_path(false).await)
            .await?
            .map(|(png, _)| png))
    }
    /// Prefer a user-supplied game icon, with compatibility for older servers.
    pub async fn display_icon(&self) -> Result<Option<String>> {
        if let Ok(Some(icon)) = self.game_icon().await {
            return Ok(Some(icon));
        }
        self.icon().await
    }
    pub async fn game_icon(&self) -> Result<Option<String>> {
        Ok(self
            .icon_read(&self.icon_path(true).await)
            .await?
            .map(|(png, _)| png))
    }
    pub async fn icon_set(&self, png: &str, intent: &str) -> Result<()> {
        let bytes = decode_icon(png)?;
        self.icon_mutate(Some(bytes), intent).await
    }
    pub async fn icon_clear(&self, intent: &str) -> Result<()> {
        self.icon_mutate(None, intent).await
    }
    async fn icon_mutate(&self, bytes: Option<Vec<u8>>, intent: &str) -> Result<()> {
        let key = self.intent_key(intent)?;
        // A fresh read captures the validator natively. A concurrent edit is a 412, never retried.
        let path = self.icon_path(false).await;
        let mut current = self.icon_read(&path).await?;
        if bytes.is_none() && current.is_none() {
            current = match self.icon_read(&self.icon_path(true).await).await {
                Ok(Some(icon)) => Some(icon),
                Ok(None) => return Ok(()),
                Err(e) if e.reason.as_deref() == Some("not_implemented") => return Ok(()),
                Err(e) => return Err(e),
            };
        }
        let mut headers = HeaderMap::new();
        match current {
            Some((_, etag)) => {
                headers.insert(
                    IF_MATCH,
                    etag.parse()
                        .map_err(|_| Error::new(ErrorCode::Unsupported))?,
                );
            }
            None => {
                headers.insert(IF_NONE_MATCH, "*".parse().expect("static header"));
            }
        }
        headers.insert(CONTENT_TYPE, "image/png".parse().expect("static header"));
        let method = if bytes.is_some() {
            Method::PUT
        } else {
            Method::DELETE
        };
        let response = self
            .file_request(crate::file_transport::Request {
                method,
                path,
                body: bytes.unwrap_or_default(),
                headers,
                key: Some(key),
                bulk: false,
            })
            .await?;
        // The native DELETE answers 204 with no body.
        if response.raw.status() != reqwest::StatusCode::NO_CONTENT {
            response.json(64 * 1024).await?;
        }
        Ok(())
    }
    pub async fn device_rename(&self, id: &str, name: &str, intent: &str) -> Result<RenamedDevice> {
        let value = self
            .management_mutate(
                Method::PATCH,
                &format!("devices/{}", management::segment(id)?),
                Some(json!({"name":name})),
                intent,
                "",
            )
            .await?;
        from_wire(value)
    }
}
