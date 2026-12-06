use crate::models::resource::{
    DependencyType, ReleaseType, ResourceAuthor, ResourceCategory, ResourceChangelogFormat,
    ResourceChangelogStatus, ResourceCreatorKind, ResourceDependency, ResourceProject,
    ResourceProjectLink, ResourceType, ResourceVersion, ResourceVersionDetails, SearchQuery,
    SearchResponse, SourcePlatform,
};
use crate::resources::sources::ResourceSource;
use crate::utils::url::normalize_url;
use anyhow::{anyhow, Result};
use async_trait::async_trait;
use serde::Deserialize;
use std::collections::HashMap;

// Include generated obfuscated key
include!(concat!(env!("OUT_DIR"), "/curseforge_key.rs"));

fn get_deobfuscated_key() -> String {
    CURSEFORGE_API_KEY_OBFUSCATED
        .iter()
        .map(|b| (b ^ CURSEFORGE_SEED) as char)
        .collect()
}

pub struct CurseForgeSource {
    api_key: String,
}

#[derive(Deserialize)]
struct CFSearchResult {
    data: Vec<CFMod>,
    pagination: CFPagination,
}

#[derive(Deserialize)]
struct CFModResponse {
    data: CFMod,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct CFMod {
    id: i64,
    slug: String,
    name: String,
    summary: String,
    description: Option<String>,
    links: CFLinks,
    logo: Option<CFLogo>,
    authors: Vec<CFAuthor>,
    download_count: f64,
    categories: Vec<CFCategory>,
    class_id: Option<i64>,
    screenshots: Option<Vec<CFScreenshot>>,
    date_created: String,
    date_modified: String,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct CFScreenshot {
    url: String,
    #[serde(default)]
    thumbnail_url: Option<String>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CFLinks {
    website_url: String,
    #[serde(default)]
    wiki_url: Option<String>,
    #[serde(default)]
    issues_url: Option<String>,
    #[serde(default)]
    source_url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CFLogo {
    thumbnail_url: String,
}

#[derive(Deserialize, Clone)]
struct CFAuthor {
    #[serde(default)]
    id: i64,
    name: String,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Deserialize)]
struct CFCategory {
    id: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CFCategoryFull {
    pub id: i64,
    pub name: String,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub class_id: Option<i64>,
    #[serde(default)]
    pub parent_category_id: Option<i64>,
    #[serde(default)]
    _is_class: Option<bool>,
    #[serde(default)]
    pub display_index: Option<i32>,
}

#[derive(Deserialize)]
struct CFAllCategoriesResponse {
    data: Vec<CFCategoryFull>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct CFPagination {
    index: u32,
    page_size: u32,
    total_count: u32,
}

#[derive(Deserialize)]
struct CFFilesResponse {
    data: Vec<CFFile>,
    pagination: CFPagination,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CFFile {
    id: i64,
    mod_id: i64,
    display_name: String,
    file_name: String,
    release_type: u8,
    game_versions: Vec<String>,
    hashes: Vec<CFHash>,
    file_date: String,
    #[serde(default)]
    file_length: Option<u64>,
    #[serde(default)]
    download_count: Option<u64>,
    download_url: Option<String>,
    dependencies: Vec<CFDependency>,
    #[serde(default)]
    file_fingerprint: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CFDependency {
    mod_id: i64,
    relation_type: u8,
}

#[derive(Deserialize)]
struct CFHash {
    value: String,
    algo: u8, // 1 = Sha1, 2 = Md5
}

#[derive(Deserialize)]
struct CFFileResponse {
    data: CFFile,
}

#[derive(Deserialize)]
struct CFDescriptionResponse {
    data: String,
}

#[derive(Deserialize)]
struct CFFingerprintResponse {
    data: CFFingerprintData,
}

#[derive(Deserialize)]
struct CFFingerprintData {
    #[serde(rename = "exactMatches")]
    exact_matches: Vec<CFExactMatch>,
}

#[derive(Deserialize)]
struct CFExactMatch {
    id: u32,
    file: CFFile,
}

impl Default for CurseForgeSource {
    fn default() -> Self {
        Self::new()
    }
}

impl CurseForgeSource {
    pub fn new() -> Self {
        let key = get_deobfuscated_key();
        log::info!(
            "CurseForgeSource initializing with key (len: {})",
            key.len()
        );

        Self { api_key: key }
    }

    fn request(&self, method: reqwest::Method, raw: &str) -> Result<reqwest::RequestBuilder> {
        let url = reqwest::Url::parse(raw).map_err(|_| anyhow!("invalid_provider_origin"))?;
        if url.scheme() != "https"
            || url.host_str() != Some("api.curseforge.com")
            || url.port_or_known_default() != Some(443)
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(anyhow!("invalid_provider_origin"));
        }
        Ok(piston_lib::client::provider_api_client()?
            .request(method, url)
            // A stalled API call fails in seconds instead of holding Browse for the
            // shared client's two-minute download timeout.
            .timeout(std::time::Duration::from_secs(20))
            .header("x-api-key", &self.api_key)
            .header("Accept", "application/json"))
    }
    fn http_get(&self, url: &str) -> Result<reqwest::RequestBuilder> {
        self.request(reqwest::Method::GET, url)
    }
    fn http_post(&self, url: &str) -> Result<reqwest::RequestBuilder> {
        self.request(reqwest::Method::POST, url)
    }
    fn map_authors(authors: &[CFAuthor]) -> Vec<ResourceAuthor> {
        authors
            .iter()
            .enumerate()
            .map(|(index, author)| ResourceAuthor {
                id: author.id.to_string(),
                username: author.name.clone(),
                avatar_url: None,
                profile_url: author.url.clone(),
                role: if index == 0 { "Owner" } else { "Author" }.to_string(),
                ordering: index as i64,
                is_owner: index == 0,
            })
            .collect()
    }

    fn map_links(links: &CFLinks) -> Vec<ResourceProjectLink> {
        [
            ("wiki", "Wiki", links.wiki_url.as_deref()),
            ("issues", "Issue tracker", links.issues_url.as_deref()),
            ("source", "Source code", links.source_url.as_deref()),
        ]
        .into_iter()
        .filter_map(|(kind, label, url)| {
            url.filter(|url| url.starts_with("https://"))
                .map(|url| ResourceProjectLink {
                    kind: kind.to_string(),
                    label: label.to_string(),
                    url: url.to_string(),
                    donation: false,
                })
        })
        .collect()
    }

    fn split_game_versions(values: &[String]) -> (Vec<String>, Vec<String>) {
        let mut loaders = Vec::new();
        let mut game_versions = Vec::new();

        for value in values {
            match value.trim().to_lowercase().as_str() {
                "forge" | "fabric" | "quilt" | "neoforge" | "optifine" | "iris" | "paper"
                | "spigot" | "bukkit" | "purpur" | "folia" => loaders.push(value.clone()),
                // CurseForge includes side/environment labels in the same field as
                // Minecraft versions. They are not valid version choices.
                "client" | "server" => {}
                _ => game_versions.push(value.clone()),
            }
        }

        (game_versions, loaders)
    }

    pub fn map_class_id_to_type(class_id: i64) -> ResourceType {
        match class_id {
            5 => ResourceType::Plugin,
            6 => ResourceType::Mod,
            12 => ResourceType::ResourcePack,
            6552 => ResourceType::Shader,
            17 => ResourceType::World,
            4471 => ResourceType::Modpack,
            6945 => ResourceType::DataPack,
            4546 => ResourceType::DataPack, // Customization often contains datapacks/scripts
            _ => ResourceType::Mod,
        }
    }

    pub fn map_type_to_class_id(res_type: ResourceType) -> i64 {
        match res_type {
            ResourceType::Plugin => 5,
            ResourceType::Mod => 6,
            ResourceType::ResourcePack => 12,
            ResourceType::Shader => 6552,
            ResourceType::DataPack => 6945,
            ResourceType::World => 17,
            ResourceType::Modpack => 4471,
            ResourceType::Server => 0,
        }
    }

    pub async fn fetch_categories_direct(&self) -> Result<Vec<CFCategoryFull>> {
        let url = "https://api.curseforge.com/v1/categories?gameId=432";
        let response = self.http_get(url)?.send().await?;

        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(anyhow!(
                "CurseForge API error fetching categories ({}): {}",
                status,
                body
            ));
        }

        let body = response.text().await?;
        match serde_json::from_str::<CFAllCategoriesResponse>(&body) {
            Ok(res) => Ok(res.data),
            Err(e) => {
                log::error!(
                    "Failed to decode CurseForge categories JSON: {}. Body length: {}",
                    e,
                    body.len()
                );
                // If it's too large, don't log the whole thing, but maybe the start
                if body.len() > 500 {
                    log::error!("Body start: {}", &body[..500]);
                } else {
                    log::error!("Body: {}", body);
                }
                Err(anyhow!("CurseForge categories decode error: {}", e))
            }
        }
    }

    async fn resolve_slug_to_id(&self, slug: &str) -> Result<String> {
        let slug_lower = slug.to_lowercase();
        log::info!("[CurseForge] Resolving slug '{}' to numeric ID", slug_lower);
        // Common types to search in
        let types = [6, 4471, 12, 6552, 6945];

        for class_id in types {
            let search_url = format!(
                "https://api.curseforge.com/v1/mods/search?gameId=432&classId={}&searchFilter={}&sortField=2&sortOrder=desc",
                class_id,
                urlencoding::encode(&slug_lower)
            );

            log::debug!("[CurseForge] Resolving search URL: {}", search_url);

            let response = self.http_get(&search_url)?.send().await?;
            if response.status().is_success() {
                let search_res: CFSearchResult = response.json().await?;

                // First pass: Exact matches (highest priority)
                for item in &search_res.data {
                    log::debug!(
                        "  Checking match (P1): name='{}', id={}, slug='{}'",
                        item.name,
                        item.id,
                        item.slug
                    );

                    // 1. Check direct slug match (most accurate)
                    if item.slug.to_lowercase() == slug_lower {
                        log::info!(
                            "[CurseForge] Resolved slug '{}' to ID {} via exact slug",
                            slug_lower,
                            item.id
                        );
                        return Ok(item.id.to_string());
                    }

                    // 2. Check if website_url matches exactly
                    let web_url = item.links.website_url.to_lowercase();
                    let normalized_web_url = normalize_url(&web_url);
                    let url_slug = normalized_web_url.split('/').next_back().unwrap_or("");

                    if url_slug == slug_lower {
                        log::info!(
                            "[CurseForge] Resolved slug '{}' to ID {} via exact URL slug",
                            slug_lower,
                            item.id
                        );
                        return Ok(item.id.to_string());
                    }
                }

                // Second pass: ID-prefixed matches (e.g. "12345-slug")
                for item in &search_res.data {
                    let web_url = item.links.website_url.to_lowercase();
                    let normalized_web_url = normalize_url(&web_url);
                    let url_slug = normalized_web_url.split('/').next_back().unwrap_or("");

                    if let Some(pos) = url_slug.find('-') {
                        let potential_id = &url_slug[..pos];
                        let potential_slug = &url_slug[pos + 1..];

                        if potential_slug == slug_lower
                            && potential_id.chars().all(|c| c.is_ascii_digit())
                        {
                            log::info!("[CurseForge] Resolved slug '{}' to ID {} via ID-prefixed URL slug: {}", slug_lower, item.id, url_slug);
                            return Ok(item.id.to_string());
                        }
                    }
                }
            }
        }

        Err(anyhow!("Could not resolve CurseForge slug: {}", slug))
    }

    fn map_file(file: CFFile, project_id: String) -> ResourceVersion {
        let sha1 = file
            .hashes
            .iter()
            .find(|hash| hash.algo == 1)
            .map(|hash| hash.value.clone())
            .unwrap_or_default();
        let (game_versions, loaders) = Self::split_game_versions(&file.game_versions);
        let fallback_id = file.id;
        let fallback_name = file.file_name.clone();

        ResourceVersion {
            name: None,
            id: file.id.to_string(),
            project_id,
            version_number: file.display_name,
            game_versions,
            loaders,
            download_url: file.download_url.unwrap_or_else(|| {
                let major = fallback_id / 1000;
                let minor = fallback_id % 1000;
                format!(
                    "https://edge.forgecdn.net/files/{}/{:03}/{}",
                    major, minor, fallback_name
                )
            }),
            file_name: file.file_name,
            release_type: match file.release_type {
                1 => ReleaseType::Release,
                2 => ReleaseType::Beta,
                3 => ReleaseType::Alpha,
                _ => ReleaseType::Release,
            },
            hash: sha1,
            dependencies: file
                .dependencies
                .into_iter()
                .map(|dependency| ResourceDependency {
                    project_id: dependency.mod_id.to_string(),
                    version_id: None,
                    file_name: None,
                    dependency_type: match dependency.relation_type {
                        2 => DependencyType::Optional,
                        3 => DependencyType::Required,
                        5 => DependencyType::Incompatible,
                        _ => DependencyType::Embedded,
                    },
                })
                .collect(),
            download_count: file.download_count,
            file_size: file.file_length,
            published_at: Some(file.file_date),
            files: Vec::new(),
        }
    }

    fn map_version_details(
        version: ResourceVersion,
        changelog: Option<String>,
        changelog_status: ResourceChangelogStatus,
    ) -> ResourceVersionDetails {
        ResourceVersionDetails {
            version,
            changelog,
            changelog_format: ResourceChangelogFormat::Html,
            changelog_status,
        }
    }
}

#[async_trait]
impl ResourceSource for CurseForgeSource {
    async fn get_categories(&self) -> Result<Vec<ResourceCategory>> {
        let categories = self.fetch_categories_direct().await?;

        Ok(categories
            .into_iter()
            .filter(|c| {
                // Filter out the root category and specific categories we handle via resource_type
                if c.id == c.class_id.unwrap_or(0) {
                    return false;
                }

                // Filter out Bukkit Plugins (Class ID 5), Shaders (6552), and Data Packs (6945)
                // Also filter out ID 4559 (Videos/Tutorials)
                if c.id == 6552 || c.id == 6945 || c.id == 4559 {
                    return false;
                }

                // Filter out Customization (4550, 4547, 4552) for Data Packs
                // These are often incorrectly tagged or refer to a type we don't support as Datapacks
                if c.class_id == Some(6945)
                    && (c.id == 4550
                        || c.id == 4547
                        || c.id == 4552
                        || c.parent_category_id == Some(4550)
                        || c.parent_category_id == Some(4547)
                        || c.parent_category_id == Some(4552))
                {
                    return false;
                }

                // Also filter by name for safety
                let name = c.name.to_lowercase();
                if name.contains("bukkit") || name.contains("spigot") || name.contains("paper") {
                    return false;
                }

                !matches!(
                    name.as_str(),
                    "mods" | "worlds" | "resource packs" | "modpacks" | "customization"
                )
            })
            .map(|c| ResourceCategory {
                id: c.id.to_string(),
                name: c.name,
                icon_url: c.icon_url,
                parent_id: match c.parent_category_id {
                    Some(0) | None => None,
                    Some(id) => Some(id.to_string()),
                },
                display_index: Some(c.display_index.unwrap_or(0)),
                project_type: match c.class_id {
                    Some(0) | None => None,
                    Some(id) => Some(Self::map_class_id_to_type(id)),
                },
            })
            .collect())
    }

    async fn search(&self, query: SearchQuery) -> Result<SearchResponse> {
        if query.resource_type == ResourceType::Server {
            return Ok(SearchResponse {
                hits: Vec::new(),
                total_hits: 0,
            });
        }
        let class_id = Self::map_type_to_class_id(query.resource_type);
        let mut url = format!(
            "https://api.curseforge.com/v1/mods/search?gameId=432&classId={}&index={}&pageSize={}",
            class_id, query.offset, query.limit
        );

        if let Some(text) = query.text {
            url.push_str(&format!("&searchFilter={}", urlencoding::encode(&text)));
        }

        if let Some(creator) = &query.creator {
            let Ok(author_id) = creator.id.parse::<i64>() else {
                return Ok(SearchResponse {
                    hits: Vec::new(),
                    total_hits: 0,
                });
            };
            if creator.kind != ResourceCreatorKind::Author {
                return Ok(SearchResponse {
                    hits: Vec::new(),
                    total_hits: 0,
                });
            }
            url.push_str(&format!("&authorId={author_id}"));
        }

        if let Some(version) = query.game_version {
            url.push_str(&format!("&gameVersion={}", version));
        }

        let sort_field = if let Some(sort) = &query.sort_by {
            match sort.to_lowercase().as_str() {
                "featured" => Some(1),
                "popularity" | "downloads" => Some(2),
                "last_updated" | "updated" => Some(3),
                "name" => Some(4),
                "author" => Some(5),
                "total_downloads" => Some(6),
                "category" => Some(7),
                "game_version" => Some(8),
                "early_access" => Some(9),
                "featured_released" => Some(10),
                "released_date" | "newest" => Some(11),
                "rating" => Some(12),
                _ => Some(1),
            }
        } else {
            // Favor popularity (2) for modpacks to find primary packs,
            // otherwise featured (1) for general browsing.
            if query.resource_type == ResourceType::Modpack {
                Some(2)
            } else {
                Some(1)
            }
        };

        if let Some(field) = sort_field {
            let order = query.sort_order.as_deref().unwrap_or("desc");
            url.push_str(&format!("&sortField={}&sortOrder={}", field, order));
        }

        if let Some(categories) = &query.categories {
            if let Some(category) = categories.first() {
                // Try to parse as ID first (preferred for dynamic categories)
                if let Ok(category_id) = category.parse::<u32>() {
                    url.push_str(&format!("&categoryId={}", category_id));
                }
            }
        }

        // Loader mapping for CF (1=Forge, 4=Fabric, 5=Quilt, 6=NeoForge)
        if let Some(loader) = query.loader {
            // Apply loader filter for mods and modpacks
            if query.resource_type == ResourceType::Mod
                || query.resource_type == ResourceType::Modpack
            {
                let mod_loader_type = match loader.to_lowercase().as_str() {
                    "forge" => 1,
                    "fabric" => 4,
                    "quilt" => 5,
                    "neoforge" => 6,
                    _ => 0,
                };
                if mod_loader_type > 0 {
                    url.push_str(&format!("&modLoaderType={}", mod_loader_type));
                }
            }
        }

        log::debug!("[CurseForge] Search URL: {}", url);

        let response = self.http_get(&url)?.send().await?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(anyhow!("CurseForge API error ({}): {}", status, body));
        }

        let response: CFSearchResult = response
            .json()
            .await
            .map_err(|e| anyhow!("CurseForge search JSON decode error: {}. URL: {}", e, url))?;

        let hits = response
            .data
            .into_iter()
            .map(|item| ResourceProject {
                server: None,
                id: item.id.to_string(),
                source: SourcePlatform::CurseForge,
                resource_type: query.resource_type,
                name: item.name,
                summary: item.summary,
                description: None,
                icon_url: item.logo.map(|l| l.thumbnail_url),
                author: item
                    .authors
                    .first()
                    .map(|a| a.name.clone())
                    .unwrap_or_else(|| "Unknown".to_string()),
                authors: item.authors.iter().map(|a| a.name.clone()).collect(),
                author_details: Self::map_authors(&item.authors),
                organization: None,
                project_types: vec![query.resource_type],
                download_count: item.download_count as u64,
                follower_count: 0,
                categories: item
                    .categories
                    .into_iter()
                    .map(|c| c.id.to_string())
                    .collect(),
                web_url: item.links.website_url.clone(),
                links: Self::map_links(&item.links),
                environment: (query.resource_type == ResourceType::Plugin)
                    .then(crate::models::resource::ResourceEnvironment::server_only),
                external_ids: None,
                featured_gallery: item
                    .screenshots
                    .as_ref()
                    .and_then(|shots| shots.first().map(|s| s.url.clone())),
                gallery: item
                    .screenshots
                    .unwrap_or_default()
                    .into_iter()
                    .map(|s| s.url)
                    .collect(),
                published_at: Some(item.date_created),
                updated_at: Some(item.date_modified),
            })
            .collect();

        let total_hits = response.pagination.total_count as u64;

        Ok(SearchResponse { hits, total_hits })
    }

    async fn get_project(&self, id: &str) -> Result<ResourceProject> {
        let numeric_id = if id.chars().all(|c| c.is_ascii_digit()) {
            id.to_string()
        } else {
            self.resolve_slug_to_id(id).await?
        };

        let url = format!("https://api.curseforge.com/v1/mods/{}", numeric_id);
        let response = self.http_get(&url)?.send().await?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(anyhow!(
                "CurseForge API error fetching project ({}): {}",
                status,
                body
            ));
        }

        let mod_response: CFModResponse = response.json().await.map_err(|e| {
            anyhow!(
                "CurseForge project JSON decode error: {}. ID: {}",
                e,
                numeric_id
            )
        })?;

        let item = mod_response.data;

        // Fetch description separately as it's not included in the main mod object
        let desc_url = format!(
            "https://api.curseforge.com/v1/mods/{}/description",
            numeric_id
        );
        let desc_response = self.http_get(&desc_url)?.send().await?;
        let description = if desc_response.status().is_success() {
            let desc_data: CFDescriptionResponse = desc_response.json().await.map_err(|e| {
                anyhow!(
                    "CurseForge description JSON decode error: {}. ID: {}",
                    e,
                    numeric_id
                )
            })?;
            Some(desc_data.data)
        } else {
            None
        };

        Ok(ResourceProject {
            server: None,
            id: item.id.to_string(),
            source: SourcePlatform::CurseForge,
            resource_type: Self::map_class_id_to_type(item.class_id.unwrap_or(6)),
            name: item.name,
            summary: item.summary,
            description,
            icon_url: item.logo.map(|l| l.thumbnail_url),
            author: item
                .authors
                .first()
                .map(|a| a.name.clone())
                .unwrap_or_else(|| "Unknown".to_string()),
            authors: item.authors.iter().map(|a| a.name.clone()).collect(),
            author_details: Self::map_authors(&item.authors),
            organization: None,
            project_types: vec![Self::map_class_id_to_type(item.class_id.unwrap_or(6))],
            download_count: item.download_count as u64,
            follower_count: 0,
            categories: item
                .categories
                .into_iter()
                .map(|c| c.id.to_string())
                .collect(),
            web_url: item.links.website_url.clone(),
            links: Self::map_links(&item.links),
            environment: (item.class_id == Some(5))
                .then(crate::models::resource::ResourceEnvironment::server_only),
            external_ids: None,
            featured_gallery: item
                .screenshots
                .as_ref()
                .and_then(|shots| shots.first().map(|s| s.url.clone())),
            gallery: item
                .screenshots
                .unwrap_or_default()
                .into_iter()
                .map(|s| s.url)
                .collect(),
            published_at: Some(item.date_created),
            updated_at: Some(item.date_modified),
        })
    }

    async fn get_projects(&self, ids: &[String]) -> Result<Vec<ResourceProject>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let url = "https://api.curseforge.com/v1/mods";
        let mod_ids: Vec<u32> = ids.iter().filter_map(|id| id.parse::<u32>().ok()).collect();

        if mod_ids.is_empty() {
            return Ok(Vec::new());
        }

        let body = serde_json::json!({
            "modIds": mod_ids
        });

        let response = self.http_post(url)?.json(&body).send().await?;

        if !response.status().is_success() {
            return Err(anyhow!(
                "CurseForge batch project fetch failed: {}",
                response.status()
            ));
        }

        #[derive(Deserialize)]
        struct CFBatchResponse {
            data: Vec<CFMod>,
        }

        let response: CFBatchResponse = response.json().await?;

        Ok(response
            .data
            .into_iter()
            .map(|item| ResourceProject {
                server: None,
                id: item.id.to_string(),
                source: SourcePlatform::CurseForge,
                resource_type: Self::map_class_id_to_type(item.class_id.unwrap_or(6)),
                name: item.name,
                summary: item.summary,
                description: None, // Batch fetch doesn't include full description
                icon_url: item.logo.map(|l| l.thumbnail_url),
                author: item
                    .authors
                    .first()
                    .map(|a| a.name.clone())
                    .unwrap_or_else(|| "Unknown".to_string()),
                authors: item.authors.iter().map(|a| a.name.clone()).collect(),
                author_details: Self::map_authors(&item.authors),
                organization: None,
                project_types: vec![Self::map_class_id_to_type(item.class_id.unwrap_or(6))],
                download_count: item.download_count as u64,
                follower_count: 0,
                categories: item
                    .categories
                    .into_iter()
                    .map(|c| c.id.to_string())
                    .collect(),
                web_url: item.links.website_url.clone(),
                links: Self::map_links(&item.links),
                environment: (item.class_id == Some(5))
                    .then(crate::models::resource::ResourceEnvironment::server_only),
                external_ids: None,
                featured_gallery: item
                    .screenshots
                    .as_ref()
                    .and_then(|shots| shots.first().map(|s| s.url.clone())),
                gallery: item
                    .screenshots
                    .unwrap_or_default()
                    .into_iter()
                    .map(|s| s.url)
                    .collect(),
                published_at: Some(item.date_created),
                updated_at: Some(item.date_modified),
            })
            .collect())
    }

    async fn get_versions(
        &self,
        project_id: &str,
        game_version: Option<&str>,
        loader: Option<&str>,
    ) -> Result<Vec<ResourceVersion>> {
        let numeric_id = if project_id.chars().all(|c| c.is_ascii_digit()) {
            project_id.to_string()
        } else {
            self.resolve_slug_to_id(project_id).await?
        };

        let mut all_files = Vec::new();
        let mut index = 0;
        let page_size = 50;

        // CF uses specific IDs for loaders
        let mod_loader_type = loader.map(|l| match l.to_lowercase().as_str() {
            "forge" => 1,
            "fabric" => 4,
            "quilt" => 5,
            "neoforge" => 6,
            _ => 0,
        });

        // Fetch pages until we have all files
        // We use a reasonable limit of 20 pages (1000 files) to avoid extreme cases,
        // but this is much higher than the previous 200.
        for page_idx in 0..20 {
            let mut url = format!(
                "https://api.curseforge.com/v1/mods/{}/files?index={}&pageSize={}",
                numeric_id, index, page_size
            );

            if let Some(gv) = game_version {
                url.push_str(&format!("&gameVersion={}", gv));
            }
            if let Some(lt) = mod_loader_type {
                if lt > 0 {
                    url.push_str(&format!("&modLoaderType={}", lt));
                }
            }

            let response = self.http_get(&url)?.send().await?;
            if !response.status().is_success() {
                let status = response.status();
                let body = response.text().await.unwrap_or_default();
                return Err(anyhow!(
                    "CurseForge API error fetching versions ({}): {}",
                    status,
                    body
                ));
            }

            let res_data: CFFilesResponse = response.json().await.map_err(|e| {
                anyhow!(
                    "CurseForge versions JSON decode error: {}. Project: {}",
                    e,
                    project_id
                )
            })?;

            let count = res_data.data.len();
            all_files.extend(res_data.data);

            // Optimization: if we are filtering for a specific environment and got results, we likely don't need more
            if (game_version.is_some() || loader.is_some()) && count > 0 {
                break;
            }

            if count < page_size || (index + count as u32) >= res_data.pagination.total_count {
                break;
            }
            index += page_size as u32;

            // Small delay to be nice to the API if fetching many pages
            if page_idx > 5 {
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        }

        Ok(all_files
            .into_iter()
            .map(|file| {
                let sha1 = file
                    .hashes
                    .iter()
                    .find(|h| h.algo == 1)
                    .map(|h| h.value.clone())
                    .unwrap_or_default();

                // Extract loaders from gameVersions
                let (game_versions, loaders) = Self::split_game_versions(&file.game_versions);

                ResourceVersion {
                    name: None,
                    id: file.id.to_string(),
                    project_id: project_id.to_string(),
                    version_number: file.display_name,
                    game_versions,
                    loaders,
                    download_url: file.download_url.unwrap_or_else(|| {
                        // Fallback for hidden CF files (CDN pattern: id/1000/id%1000/filename)
                        let id = file.id;
                        let major = id / 1000;
                        let minor = id % 1000;
                        format!(
                            "https://edge.forgecdn.net/files/{}/{:03}/{}",
                            major, minor, file.file_name
                        )
                    }),
                    file_name: file.file_name,
                    release_type: match file.release_type {
                        1 => ReleaseType::Release,
                        2 => ReleaseType::Beta,
                        3 => ReleaseType::Alpha,
                        _ => ReleaseType::Release,
                    },
                    hash: sha1,
                    dependencies: file
                        .dependencies
                        .into_iter()
                        .map(|d| ResourceDependency {
                            project_id: d.mod_id.to_string(),
                            version_id: None,
                            file_name: None,
                            dependency_type: match d.relation_type {
                                2 => DependencyType::Optional,
                                3 => DependencyType::Required,
                                5 => DependencyType::Incompatible,
                                _ => DependencyType::Embedded, // Map 1 (Embedded), 4 (Tool), 6 (Include) to Embedded to skip resolution
                            },
                        })
                        .collect(),
                    download_count: file.download_count,
                    file_size: file.file_length,
                    published_at: Some(file.file_date),
                    files: Vec::new(),
                }
            })
            .collect())
    }

    async fn get_peer_versions(&self, project_id: &str) -> Result<Vec<ResourceVersion>> {
        // Peer discovery must not paginate up to 1000 files like the versions page.
        let numeric_id = project_id.parse::<u64>()?;
        let response = self
            .http_get(&format!(
                "https://api.curseforge.com/v1/mods/{numeric_id}/files?index=0&pageSize=3"
            ))?
            .send()
            .await?
            .error_for_status()?;
        let files: CFFilesResponse = response.json().await?;
        Ok(files
            .data
            .into_iter()
            .take(3)
            .map(|file| Self::map_file(file, project_id.to_string()))
            .collect())
    }

    async fn get_version(&self, project_id: &str, version_id: &str) -> Result<ResourceVersion> {
        // For CurseForge, `version_id` is the mod/file ID (CF API: /mods/{project}/files/{file_id}).
        let numeric_id = if project_id.is_empty() {
            String::new()
        } else if project_id.chars().all(|c| c.is_ascii_digit()) {
            project_id.to_string()
        } else {
            self.resolve_slug_to_id(project_id)
                .await
                .unwrap_or_else(|_| project_id.to_string())
        };

        let url = if numeric_id.is_empty() {
            format!("https://api.curseforge.com/v1/mods/files/{}", version_id)
        } else {
            format!(
                "https://api.curseforge.com/v1/mods/{}/files/{}",
                numeric_id, version_id
            )
        };
        let response = self.http_get(&url)?.send().await?;

        if !response.status().is_success() {
            return Err(anyhow!(
                "CurseForge version fetch failed: {}. URL: {}",
                response.status(),
                url
            ));
        }

        let res_data: CFFileResponse = response.json().await?;
        let file = res_data.data;
        let sha1 = file
            .hashes
            .iter()
            .find(|h| h.algo == 1)
            .map(|h| h.value.clone())
            .unwrap_or_default();

        let (game_versions, loaders) = Self::split_game_versions(&file.game_versions);

        let resolved_project_id = if project_id.is_empty() {
            file.mod_id.to_string()
        } else {
            project_id.to_string()
        };

        Ok(ResourceVersion {
            name: None,
            id: file.id.to_string(),
            project_id: resolved_project_id,
            version_number: file.display_name,
            game_versions,
            loaders,
            download_url: file.download_url.unwrap_or_else(|| {
                let id = file.id;
                let major = id / 1000;
                let minor = id % 1000;
                format!(
                    "https://edge.forgecdn.net/files/{}/{:03}/{}",
                    major, minor, file.file_name
                )
            }),
            file_name: file.file_name,
            release_type: match file.release_type {
                1 => ReleaseType::Release,
                2 => ReleaseType::Beta,
                3 => ReleaseType::Alpha,
                _ => ReleaseType::Release,
            },
            hash: sha1,
            dependencies: file
                .dependencies
                .into_iter()
                .map(|d| ResourceDependency {
                    project_id: d.mod_id.to_string(),
                    version_id: None,
                    file_name: None,
                    dependency_type: match d.relation_type {
                        2 => DependencyType::Optional,
                        3 => DependencyType::Required,
                        5 => DependencyType::Incompatible,
                        _ => DependencyType::Embedded,
                    },
                })
                .collect(),
            download_count: file.download_count,
            file_size: file.file_length,
            published_at: Some(file.file_date),
            files: Vec::new(),
        })
    }

    async fn get_version_details(
        &self,
        project_id: &str,
        version_id: &str,
    ) -> Result<ResourceVersionDetails> {
        let version = self.get_version(project_id, version_id).await?;
        let numeric_id = if project_id.chars().all(|c| c.is_ascii_digit()) {
            project_id.to_string()
        } else {
            self.resolve_slug_to_id(project_id).await?
        };
        let url = format!(
            "https://api.curseforge.com/v1/mods/{}/files/{}/changelog",
            numeric_id, version_id
        );

        let (changelog, changelog_status) = match self.http_get(&url)?.send().await {
            Ok(response) if response.status().is_success() => {
                match response.json::<CFDescriptionResponse>().await {
                    Ok(payload) => {
                        let changelog = Some(payload.data).filter(|value| !value.trim().is_empty());
                        let status = if changelog.is_some() {
                            ResourceChangelogStatus::Available
                        } else {
                            ResourceChangelogStatus::Empty
                        };
                        (changelog, status)
                    }
                    Err(error) => {
                        log::warn!(
                            "[CurseForge] Failed to decode changelog for {}/{}: {}",
                            numeric_id,
                            version_id,
                            error
                        );
                        (None, ResourceChangelogStatus::Unavailable)
                    }
                }
            }
            Ok(response) if response.status().as_u16() == 404 => {
                (None, ResourceChangelogStatus::Empty)
            }
            Ok(response) => {
                log::warn!(
                    "[CurseForge] Changelog unavailable for {}/{}: {}",
                    numeric_id,
                    version_id,
                    response.status()
                );
                (None, ResourceChangelogStatus::Unavailable)
            }
            Err(error) => {
                log::warn!(
                    "[CurseForge] Changelog request failed for {}/{}: {}",
                    numeric_id,
                    version_id,
                    error
                );
                (None, ResourceChangelogStatus::Unavailable)
            }
        };

        Ok(Self::map_version_details(
            version,
            changelog,
            changelog_status,
        ))
    }

    async fn get_by_hash(&self, hash: &str) -> Result<(ResourceProject, ResourceVersion)> {
        let fingerprint = hash
            .parse::<u32>()
            .map_err(|_| anyhow!("Invalid fingerprint: {}", hash))?;

        let url = "https://api.curseforge.com/v1/fingerprints";
        let body = serde_json::json!({
            "fingerprints": [fingerprint]
        });

        let response = self.http_post(url)?.json(&body).send().await?;

        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(anyhow!(
                "CurseForge fingerprint lookup failed ({}): {}",
                status,
                body
            ));
        }

        let result: CFFingerprintResponse = response.json().await.map_err(|e| {
            anyhow!(
                "CurseForge fingerprint JSON decode error: {}. Hash: {}",
                e,
                hash
            )
        })?;

        let match_item = result
            .data
            .exact_matches
            .first()
            .ok_or_else(|| anyhow!("No match found for fingerprint"))?;

        let project = self.get_project(&match_item.id.to_string()).await?;

        // Map CFFile to ResourceVersion
        let file = &match_item.file;
        let sha1 = file
            .hashes
            .iter()
            .find(|h| h.algo == 1)
            .map(|h| h.value.clone())
            .unwrap_or_default();
        let (game_versions, loaders) = Self::split_game_versions(&file.game_versions);

        let version = ResourceVersion {
            name: None,
            id: file.id.to_string(),
            project_id: project.id.clone(),
            version_number: file.display_name.clone(),
            game_versions,
            loaders,
            download_url: file.download_url.clone().unwrap_or_else(|| {
                // Fallback for hidden CF files
                let id = file.id;
                let major = id / 1000;
                let minor = id % 1000;
                format!(
                    "https://edge.forgecdn.net/files/{}/{:03}/{}",
                    major, minor, file.file_name
                )
            }),
            file_name: file.file_name.clone(),
            release_type: match file.release_type {
                1 => ReleaseType::Release,
                2 => ReleaseType::Beta,
                3 => ReleaseType::Alpha,
                _ => ReleaseType::Release,
            },
            hash: sha1,
            dependencies: file
                .dependencies
                .iter()
                .map(|d| ResourceDependency {
                    project_id: d.mod_id.to_string(),
                    version_id: None,
                    file_name: None,
                    dependency_type: match d.relation_type {
                        2 => DependencyType::Optional,
                        3 => DependencyType::Required,
                        5 => DependencyType::Incompatible,
                        _ => DependencyType::Embedded,
                    },
                })
                .collect(),
            download_count: file.download_count,
            file_size: file.file_length,
            published_at: Some(file.file_date.clone()),
            files: Vec::new(),
        };

        Ok((project, version))
    }

    async fn get_by_hashes(
        &self,
        hashes: &[String],
    ) -> Result<HashMap<String, (ResourceProject, ResourceVersion)>> {
        if hashes.is_empty() {
            return Ok(HashMap::new());
        }

        let fingerprints = hashes
            .iter()
            .filter_map(|hash| hash.parse::<u32>().ok())
            .collect::<Vec<_>>();
        if fingerprints.is_empty() {
            return Ok(HashMap::new());
        }

        let response = self
            .http_post("https://api.curseforge.com/v1/fingerprints")?
            .json(&serde_json::json!({ "fingerprints": fingerprints }))
            .send()
            .await?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(anyhow!(
                "CurseForge batch fingerprint lookup failed ({}): {}",
                status,
                body
            ));
        }

        let response: CFFingerprintResponse = response.json().await?;
        let project_ids = response
            .data
            .exact_matches
            .iter()
            .map(|matched| matched.id.to_string())
            .collect::<Vec<_>>();
        let projects = self.get_projects(&project_ids).await?;
        let projects_by_id = projects
            .into_iter()
            .map(|project| (project.id.clone(), project))
            .collect::<HashMap<_, _>>();

        let mut matches = HashMap::new();
        for matched in response.data.exact_matches {
            let project_id = matched.id.to_string();
            let fingerprint = matched.file.file_fingerprint.to_string();
            let Some(project) = projects_by_id.get(&project_id).cloned() else {
                continue;
            };
            matches.insert(
                fingerprint,
                (project, Self::map_file(matched.file, project_id)),
            );
        }
        Ok(matches)
    }

    fn identification_batch_size(&self) -> usize {
        1_000
    }

    fn identification_concurrency(&self) -> usize {
        2
    }

    fn platform(&self) -> SourcePlatform {
        SourcePlatform::CurseForge
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn plugin_class_and_loader_labels_are_first_class() {
        use crate::models::resource::ResourceType;
        assert_eq!(
            super::CurseForgeSource::map_class_id_to_type(5),
            ResourceType::Plugin
        );
        assert_eq!(
            super::CurseForgeSource::map_type_to_class_id(ResourceType::Plugin),
            5
        );
        let (games, loaders) = super::CurseForgeSource::split_game_versions(&[
            "1.21.4".into(),
            "Paper".into(),
            "Folia".into(),
        ]);
        assert_eq!(games, vec!["1.21.4"]);
        assert_eq!(loaders, vec!["Paper", "Folia"]);
    }
    use super::{CFFile, CurseForgeSource};
    use crate::models::resource::{
        DependencyType, ResourceChangelogFormat, ResourceChangelogStatus,
    };

    fn file_fixture() -> CFFile {
        serde_json::from_value(serde_json::json!({
            "id": 123,
            "modId": 456,
            "displayName": "Release 1.2.3",
            "fileName": "release.jar",
            "releaseType": 1,
            "gameVersions": ["1.21.1", "Fabric", "Client", "Server"],
            "hashes": [{ "value": "abc123", "algo": 1 }],
            "fileDate": "2026-08-01T00:00:00Z",
            "fileLength": 8192,
            "downloadCount": 84,
            "downloadUrl": "https://example.invalid/release.jar",
            "dependencies": [{ "modId": 789, "relationType": 3 }],
            "fileFingerprint": 12345
        }))
        .unwrap()
    }

    #[test]
    fn maps_file_statistics_and_dependencies() {
        let version = CurseForgeSource::map_file(file_fixture(), "fallback".into());

        assert_eq!(
            version.published_at.as_deref(),
            Some("2026-08-01T00:00:00Z")
        );
        assert_eq!(version.download_count, Some(84));
        assert_eq!(version.file_size, Some(8192));
        assert_eq!(version.loaders, vec!["Fabric"]);
        assert_eq!(version.game_versions, vec!["1.21.1"]);
        assert_eq!(
            version.dependencies[0].dependency_type,
            DependencyType::Required
        );
    }

    #[test]
    fn unavailable_changelog_preserves_file_metadata() {
        let version = CurseForgeSource::map_file(file_fixture(), "fallback".into());
        let details = CurseForgeSource::map_version_details(
            version,
            None,
            ResourceChangelogStatus::Unavailable,
        );

        assert_eq!(details.version.file_size, Some(8192));
        assert_eq!(details.version.download_count, Some(84));
        assert_eq!(details.changelog, None);
        assert_eq!(details.changelog_format, ResourceChangelogFormat::Html);
        assert_eq!(
            details.changelog_status,
            ResourceChangelogStatus::Unavailable
        );
    }
}
