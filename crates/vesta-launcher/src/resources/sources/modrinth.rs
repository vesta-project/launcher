use crate::models::resource::{
    DependencyType, ReleaseType, ResourceAuthor, ResourceCategory, ResourceChangelogFormat,
    ResourceChangelogStatus, ResourceCreatorFilter, ResourceCreatorKind, ResourceDependency,
    ResourceEnvironment, ResourceOrganization, ResourceProject, ResourceProjectLink, ResourceType,
    ResourceVersion, ResourceVersionDetails, SearchQuery, SearchResponse, SourcePlatform,
};
use crate::resources::sources::ResourceSource;
use anyhow::anyhow;
use anyhow::Result;
use async_trait::async_trait;
use reqwest::{Client, RequestBuilder, StatusCode};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use std::collections::HashMap;
use std::time::Duration;

const MODRINTH_API_V3: &str = "https://api.modrinth.com/v3";
#[path = "modrinth_search.rs"]
mod search_filters;
// v3 does not currently expose hash lookup endpoints. Keep these calls visibly
// isolated so the remaining v2 dependency can be removed independently.
const MODRINTH_LEGACY_API_V2: &str = "https://api.modrinth.com/v2";

#[derive(Deserialize)]
struct ModrinthCategory {
    icon: String,
    name: String,
    project_type: String,
    header: String,
}

#[derive(Deserialize)]
struct ModrinthSearchResult {
    hits: Vec<ModrinthProjectHit>,
    total_hits: u64,
}

#[derive(Deserialize)]
struct ModrinthProjectHit {
    minecraft_java_server: Option<serde_json::Value>,
    minecraft_server: Option<serde_json::Value>,
    project_id: String,
    name: String,
    #[serde(default)]
    summary: String,
    icon_url: Option<String>,
    #[serde(default)]
    author: String,
    #[serde(default)]
    author_id: String,
    organization: Option<String>,
    organization_id: Option<String>,
    downloads: u64,
    categories: Option<Vec<String>>,
    project_types: Vec<String>,
    slug: String,
    #[serde(rename = "date_created")]
    published: Option<String>,
    #[serde(rename = "date_modified")]
    updated: Option<String>,
    #[serde(default)]
    follows: u64,
    gallery: Option<Vec<String>>,
    featured_gallery: Option<String>,
    #[serde(default)]
    environment: Vec<String>,
}

#[derive(Deserialize)]
struct ModrinthProject {
    minecraft_java_server: Option<serde_json::Value>,
    minecraft_server: Option<serde_json::Value>,
    id: String,
    name: String,
    summary: String,
    description: String,
    icon_url: Option<String>,
    downloads: u64,
    categories: Vec<String>,
    project_types: Vec<String>,
    slug: String,
    gallery: Option<Vec<ModrinthGalleryItem>>,
    published: String,
    updated: String,
    followers: u64,
    team_id: String,
    organization: Option<String>,
    #[serde(default)]
    environment: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    link_urls: HashMap<String, ModrinthProjectLink>,
}

#[derive(Deserialize)]
struct ModrinthProjectLink {
    platform: String,
    #[serde(default)]
    donation: bool,
    url: String,
}

#[derive(Deserialize)]
struct ModrinthTeamMember {
    team_id: String,
    user: ModrinthUser,
    role: String,
    #[serde(default)]
    is_owner: bool,
    #[serde(default)]
    accepted: bool,
    #[serde(default)]
    ordering: i64,
}

#[derive(Deserialize)]
struct ModrinthUser {
    id: String,
    username: String,
    avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct ModrinthOrganization {
    id: String,
    slug: String,
    name: String,
    icon_url: Option<String>,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct ModrinthGalleryItem {
    url: String,
    featured: Option<bool>,
    title: Option<String>,
    description: Option<String>,
    raw_url: Option<String>,
}

#[derive(Deserialize)]
struct ModrinthVersion {
    id: String,
    project_id: String,
    version_number: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    mrpack_loaders: Vec<String>,
    #[serde(default)]
    project_loader_fields: HashMap<String, serde_json::Value>,
    files: Vec<ModrinthFile>,
    version_type: String,
    dependencies: Vec<ModrinthDependency>,
    date_published: String,
    #[serde(default)]
    downloads: Option<u64>,
    changelog: Option<String>,
}

#[derive(Deserialize)]
struct ModrinthDependency {
    version_id: Option<String>,
    project_id: Option<String>,
    file_name: Option<String>,
    dependency_type: String,
}

#[derive(Deserialize)]
struct ModrinthFile {
    url: String,
    filename: String,
    hashes: ModrinthHashes,
    primary: bool,
    #[serde(default)]
    size: Option<u64>,
}

#[derive(Deserialize)]
struct ModrinthHashes {
    sha1: String,
    sha512: Option<String>,
}

pub struct ModrinthSource {
    client: Client,
}

fn project_type_filter(resource_type: ResourceType) -> &'static str {
    if resource_type == ResourceType::DataPack {
        "all_project_types"
    } else {
        "project_types"
    }
}

fn supports_loader_filter(resource_type: ResourceType) -> bool {
    matches!(
        resource_type,
        ResourceType::Mod | ResourceType::Modpack | ResourceType::Plugin | ResourceType::Server
    )
}

fn resource_type(value: &str) -> ResourceType {
    match value {
        "plugin" => ResourceType::Plugin,
        "resourcepack" => ResourceType::ResourcePack,
        "shader" => ResourceType::Shader,
        "datapack" => ResourceType::DataPack,
        "modpack" => ResourceType::Modpack,
        "world" => ResourceType::World,
        "minecraft_java_server" => ResourceType::Server,
        _ => ResourceType::Mod,
    }
}

fn matches_resource_type(value: &str, expected: ResourceType) -> bool {
    matches!(
        (value, expected),
        ("mod", ResourceType::Mod)
            | ("plugin", ResourceType::Plugin)
            | ("resourcepack", ResourceType::ResourcePack)
            | ("shader", ResourceType::Shader)
            | ("datapack", ResourceType::DataPack)
            | ("modpack", ResourceType::Modpack)
            | ("world", ResourceType::World)
            | ("minecraft_java_server", ResourceType::Server)
    )
}

fn project_web_path(project_type: &str) -> &str {
    match project_type {
        "minecraft_java_server" => "server",
        other => other,
    }
}

fn primary_project_type(project_types: &[String]) -> &str {
    if project_types.iter().any(|p| p == "minecraft_java_server") {
        "minecraft_java_server"
    } else {
        project_types.first().map(String::as_str).unwrap_or("mod")
    }
}

fn map_project_types(project_types: &[String]) -> Vec<ResourceType> {
    project_types
        .iter()
        .map(|value| resource_type(value))
        .collect()
}

fn map_authors(mut members: Vec<ModrinthTeamMember>) -> Vec<ResourceAuthor> {
    members.retain(|member| member.accepted);
    members.sort_by_key(|member| (member.ordering, !member.is_owner));
    members
        .into_iter()
        .map(|member| ResourceAuthor {
            id: member.user.id,
            username: member.user.username.clone(),
            avatar_url: member.user.avatar_url,
            profile_url: Some(format!(
                "https://modrinth.com/user/{}",
                member.user.username
            )),
            role: member.role,
            ordering: member.ordering,
            is_owner: member.is_owner,
        })
        .collect()
}

fn map_environment(values: &[String]) -> Option<ResourceEnvironment> {
    let mut client = false;
    let mut server = false;
    for value in values {
        match value.as_str() {
            "client_only" | "singleplayer_only" => client = true,
            "server_only" | "dedicated_server_only" => server = true,
            "client_and_server"
            | "client_or_server"
            | "client_or_server_prefers_both"
            | "client_or_server_prefers_client"
            | "client_or_server_prefers_server"
            | "client_only_server_optional"
            | "server_only_client_optional" => {
                client = true;
                server = true;
            }
            _ => {}
        }
    }
    use crate::models::resource::SideRequirement::{self, Optional, Required, Unsupported};
    // A project with several builds (mod, datapack, plugin) lists one value per build. Each
    // side takes the most it is used anywhere, so a server-only datapack never hides the
    // mod build that also runs on clients.
    let rank = |side: SideRequirement| match side {
        Unsupported => 0,
        Optional => 1,
        Required => 2,
    };
    let widest = |a: SideRequirement, b: SideRequirement| if rank(b) > rank(a) { b } else { a };
    let mut requirements: Option<(SideRequirement, SideRequirement)> = None;
    for value in values {
        let sides = match value.as_str() {
            "client_and_server" => (Required, Required),
            "client_only" | "singleplayer_only" => (Required, Unsupported),
            "server_only" | "dedicated_server_only" => (Unsupported, Required),
            "client_only_server_optional" => (Required, Optional),
            "server_only_client_optional" => (Optional, Required),
            "client_or_server"
            | "client_or_server_prefers_both"
            | "client_or_server_prefers_client"
            | "client_or_server_prefers_server" => (Optional, Optional),
            _ => continue,
        };
        requirements = Some(match requirements {
            Some((client, server)) => (widest(client, sides.0), widest(server, sides.1)),
            None => sides,
        });
    }
    (client || server).then_some(ResourceEnvironment {
        client,
        server,
        client_requirement: requirements.map(|v| v.0),
        server_requirement: requirements.map(|v| v.1),
    })
}

fn link_label(kind: &str) -> String {
    match kind {
        "source" => "Source code".to_string(),
        "issues" => "Issue tracker".to_string(),
        "wiki" => "Wiki".to_string(),
        "discord" => "Discord".to_string(),
        "patreon" => "Patreon".to_string(),
        "ko-fi" => "Ko-fi".to_string(),
        other => other.replace(['-', '_'], " "),
    }
}

fn map_links(links: HashMap<String, ModrinthProjectLink>) -> Vec<ResourceProjectLink> {
    let mut links = links
        .into_iter()
        .filter_map(|(key, link)| {
            link.url
                .starts_with("https://")
                .then(|| ResourceProjectLink {
                    kind: link.platform,
                    label: link_label(&key),
                    url: link.url,
                    donation: link.donation,
                })
        })
        .collect::<Vec<_>>();
    links.sort_by(|a, b| (a.donation, &a.label).cmp(&(b.donation, &b.label)));
    links
}

fn map_organization(organization: ModrinthOrganization) -> ResourceOrganization {
    ResourceOrganization {
        id: organization.id,
        slug: organization.slug,
        name: organization.name,
        icon_url: organization.icon_url,
    }
}

impl Default for ModrinthSource {
    fn default() -> Self {
        Self::new()
    }
}

impl ModrinthSource {
    pub fn new() -> Self {
        Self {
            client: piston_lib::client::shared_client().clone(),
        }
    }

    pub(crate) async fn resolve_modpack_artifact(
        &self,
        version_id: &str,
        known_url: &str,
    ) -> Result<piston_lib::game::installer::core::modpack_installer::ModpackResolvedModrinth> {
        use piston_lib::game::installer::core::modpack_installer::ModpackResolvedModrinth;

        let version = self.fetch_version(version_id).await?;
        let file = if known_url.is_empty() {
            Self::select_file(&version, None)?
        } else {
            version
                .files
                .iter()
                .find(|file| file.url == known_url)
                .ok_or_else(|| anyhow!("Modrinth metadata has no matching download URL"))?
        };
        Ok(ModpackResolvedModrinth {
            url: file.url.clone(),
            sha1: (!file.hashes.sha1.is_empty()).then(|| file.hashes.sha1.clone()),
            sha512: file.hashes.sha512.clone(),
        })
    }

    async fn fetch_version(&self, version_id: &str) -> Result<ModrinthVersion> {
        let url = format!("{MODRINTH_API_V3}/version/{version_id}");
        self.request_json(self.client.get(&url), "fetch version")
            .await
    }

    async fn get_projects_at(&self, ids: &[String], api: &str) -> Result<Vec<ResourceProject>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let ids_json = serde_json::to_string(ids)?;
        let projects: Vec<ModrinthProject> = self
            .request_json(
                self.client
                    .get(format!("{api}/projects"))
                    .query(&[("ids", &ids_json)]),
                "fetch projects",
            )
            .await?;

        let mut team_ids = projects
            .iter()
            .map(|project| project.team_id.clone())
            .collect::<Vec<_>>();
        team_ids.sort();
        team_ids.dedup();
        let mut organization_ids = projects
            .iter()
            .filter_map(|project| project.organization.clone())
            .collect::<Vec<_>>();
        organization_ids.sort();
        organization_ids.dedup();
        let team_ids_json = serde_json::to_string(&team_ids)?;
        let organization_ids_json = serde_json::to_string(&organization_ids)?;
        // Attribution lookups depend on projects, but not on one another.
        let members = async {
            if team_ids.is_empty() {
                HashMap::new()
            } else {
                match self
                    .request_json::<Vec<Vec<ModrinthTeamMember>>>(
                        self.client
                            .get(format!("{api}/teams"))
                            .query(&[("ids", &team_ids_json)]),
                        "fetch project teams",
                    )
                    .await
                {
                    Ok(groups) => groups
                        .into_iter()
                        .filter_map(|members| {
                            let team_id = members.first()?.team_id.clone();
                            Some((team_id, map_authors(members)))
                        })
                        .collect(),
                    Err(error) => {
                        log::warn!("[Modrinth] Team enrichment failed: {error}");
                        HashMap::new()
                    }
                }
            }
        };

        let organizations = async {
            if organization_ids.is_empty() {
                HashMap::new()
            } else {
                match self
                    .request_json::<Vec<ModrinthOrganization>>(
                        self.client
                            .get(format!("{api}/organizations"))
                            .query(&[("ids", &organization_ids_json)]),
                        "fetch organizations",
                    )
                    .await
                {
                    Ok(organizations) => organizations
                        .into_iter()
                        .map(|organization| {
                            (organization.id.clone(), map_organization(organization))
                        })
                        .collect(),
                    Err(error) => {
                        log::warn!("[Modrinth] Organization enrichment failed: {error}");
                        HashMap::new()
                    }
                }
            }
        };
        let (members_by_team, organizations_by_id) = tokio::join!(members, organizations);

        Ok(projects
            .into_iter()
            .map(|p| {
                let primary_type = primary_project_type(&p.project_types).to_string();
                let author_details = members_by_team.get(&p.team_id).cloned().unwrap_or_default();
                let authors = author_details
                    .iter()
                    .map(|author| author.username.clone())
                    .collect::<Vec<_>>();
                let author = authors
                    .first()
                    .cloned()
                    .unwrap_or_else(|| "Unknown".to_string());
                let organization = p
                    .organization
                    .as_ref()
                    .and_then(|id| organizations_by_id.get(id))
                    .cloned();

                let featured_gallery = p
                    .gallery
                    .as_ref()
                    .and_then(|items| items.iter().find(|i| i.featured == Some(true)))
                    .and_then(|item| item.raw_url.clone().or_else(|| Some(item.url.clone())));

                ResourceProject {
                    server: map_server(
                        p.minecraft_java_server.as_ref(),
                        p.minecraft_server.as_ref(),
                    ),
                    id: p.id,
                    source: SourcePlatform::Modrinth,
                    resource_type: resource_type(&primary_type),
                    name: p.name,
                    summary: p.summary,
                    description: Some(p.description),
                    icon_url: p.icon_url,
                    author,
                    authors,
                    author_details,
                    organization,
                    project_types: map_project_types(&p.project_types),
                    download_count: p.downloads,
                    follower_count: p.followers,
                    categories: p.categories,
                    web_url: format!(
                        "https://modrinth.com/{}/{}",
                        project_web_path(&primary_type),
                        p.slug
                    ),
                    links: map_links(p.link_urls),
                    environment: map_environment(&p.environment),
                    external_ids: None,
                    gallery: p
                        .gallery
                        .unwrap_or_default()
                        .into_iter()
                        .map(|i| i.raw_url.unwrap_or(i.url))
                        .collect(),
                    featured_gallery,
                    published_at: Some(p.published),
                    updated_at: Some(p.updated),
                }
            })
            .collect())
    }

    fn map_versions(
        versions: Vec<ModrinthVersion>,
        game_version: Option<&str>,
        loader: Option<&str>,
    ) -> Result<Vec<ResourceVersion>> {
        let versions: Vec<ResourceVersion> = versions
            .into_iter()
            // Server listings can include a synthetic version with no artifact.
            // It is metadata, not an installable release.
            .filter(|version| !version.files.is_empty())
            .map(|version| Self::map_version(version, None))
            .collect::<Result<_>>()?;
        Ok(versions
            .into_iter()
            .filter(|version| {
                loader.is_none_or(|loader| {
                    version
                        .loaders
                        .iter()
                        .any(|value| value.eq_ignore_ascii_case(loader))
                }) && game_version
                    .is_none_or(|game| version.game_versions.iter().any(|value| value == game))
            })
            .collect())
    }

    async fn request_json<T: DeserializeOwned>(
        &self,
        request: RequestBuilder,
        operation: &str,
    ) -> Result<T> {
        // A stalled API call fails in seconds instead of holding Browse for the shared
        // client's two-minute download timeout.
        let request = request.timeout(Duration::from_secs(20));
        let retry = request.try_clone();
        let mut response = request.send().await?;

        if response.status() == StatusCode::TOO_MANY_REQUESTS {
            if let Some(retry) = retry {
                let retry_after = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .unwrap_or(1)
                    .min(30);
                tokio::time::sleep(Duration::from_secs(retry_after)).await;
                response = retry.send().await?;
            }
        }

        if !response.status().is_success() {
            let status = response.status();
            let retry_after = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .map(str::to_string);
            let body = response.text().await.unwrap_or_default();
            let description = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|value| {
                    value
                        .get("description")
                        .or_else(|| value.get("error"))
                        .and_then(|value| value.as_str())
                        .map(str::to_string)
                })
                .filter(|value| !value.is_empty())
                .unwrap_or(body);
            let retry_hint = retry_after
                .map(|seconds| format!("; retry after {seconds}s"))
                .unwrap_or_default();
            return Err(anyhow!(
                "Modrinth API {operation} failed ({status}{retry_hint}): {description}"
            ));
        }

        response
            .json()
            .await
            .map_err(|error| anyhow!("Modrinth API {operation} response was invalid: {error}"))
    }

    async fn fetch_search_url(&self, url: &str) -> Result<ModrinthSearchResult> {
        self.request_json(self.client.get(url), "search").await
    }

    fn select_file<'a>(
        v: &'a ModrinthVersion,
        preferred_hash: Option<&str>,
    ) -> Result<&'a ModrinthFile> {
        preferred_hash
            .and_then(|hash| v.files.iter().find(|file| file.hashes.sha1 == hash))
            .or_else(|| v.files.iter().find(|file| file.primary))
            .or_else(|| {
                v.files.iter().find(|file| {
                    let url = file.url.to_lowercase();
                    (url.ends_with(".mrpack") || url.ends_with(".jar") || url.ends_with(".zip"))
                        && !url.ends_with(".cosign-bundle.json")
                })
            })
            .or_else(|| v.files.first())
            .ok_or_else(|| anyhow!("Modrinth version {} has no files", v.id))
    }

    fn map_version(v: ModrinthVersion, preferred_hash: Option<&str>) -> Result<ResourceVersion> {
        let selected_file = Self::select_file(&v, preferred_hash)?;
        let download_url = selected_file.url.clone();
        let file_name = selected_file.filename.clone();
        let hash = selected_file.hashes.sha1.clone();
        let file_size = selected_file.size;
        let game_versions = if v.game_versions.is_empty() {
            v.project_loader_fields
                .get("game_versions")
                .and_then(|value| serde_json::from_value(value.clone()).ok())
                .unwrap_or_default()
        } else {
            v.game_versions
        };
        let mrpack_loaders: Vec<String> = if v.mrpack_loaders.is_empty() {
            v.project_loader_fields
                .get("mrpack_loaders")
                .and_then(|value| serde_json::from_value(value.clone()).ok())
                .unwrap_or_default()
        } else {
            v.mrpack_loaders
        };
        let loaders = if mrpack_loaders.is_empty() {
            v.loaders
        } else {
            mrpack_loaders
        };
        Ok(ResourceVersion {
            name: v.name,
            id: v.id,
            project_id: v.project_id,
            version_number: v.version_number,
            game_versions,
            loaders,
            download_url,
            file_name,
            release_type: match v.version_type.as_str() {
                "release" => ReleaseType::Release,
                "beta" => ReleaseType::Beta,
                "alpha" => ReleaseType::Alpha,
                _ => ReleaseType::Release,
            },
            hash,
            dependencies: v
                .dependencies
                .into_iter()
                .filter_map(|dependency| {
                    dependency.project_id.map(|project_id| ResourceDependency {
                        project_id,
                        version_id: dependency.version_id,
                        file_name: dependency.file_name,
                        dependency_type: match dependency.dependency_type.as_str() {
                            "required" => DependencyType::Required,
                            "optional" => DependencyType::Optional,
                            "incompatible" => DependencyType::Incompatible,
                            "embedded" => DependencyType::Embedded,
                            _ => DependencyType::Optional,
                        },
                    })
                })
                .collect(),
            published_at: Some(v.date_published),
            download_count: v.downloads,
            file_size,
            // Modrinth files are alternatives, not companion artifacts. Keep
            // installation on the selected file represented above.
            files: Vec::new(),
        })
    }

    fn map_version_details(mut version: ModrinthVersion) -> Result<ResourceVersionDetails> {
        let changelog = version
            .changelog
            .take()
            .filter(|value| !value.trim().is_empty());
        let changelog_status = if changelog.is_some() {
            ResourceChangelogStatus::Available
        } else {
            ResourceChangelogStatus::Empty
        };

        Ok(ResourceVersionDetails {
            version: Self::map_version(version, None)?,
            changelog,
            changelog_format: ResourceChangelogFormat::Markdown,
            changelog_status,
        })
    }

    async fn search_creator_projects(
        &self,
        query: &SearchQuery,
        creator: &ResourceCreatorFilter,
    ) -> Result<SearchResponse> {
        let route = match creator.kind {
            ResourceCreatorKind::Author => "user",
            ResourceCreatorKind::Organization => "organization",
        };
        let url = format!(
            "{MODRINTH_API_V3}/{route}/{}/projects",
            urlencoding::encode(&creator.id)
        );
        let mut projects: Vec<ModrinthProject> = self
            .request_json(self.client.get(url), "fetch creator projects")
            .await?;
        let text = query.text.as_deref().unwrap_or("").trim().to_lowercase();
        projects.retain(|project| {
            project
                .project_types
                .iter()
                .any(|value| matches_resource_type(value, query.resource_type))
                && (text.is_empty()
                    || project.name.to_lowercase().contains(&text)
                    || project.summary.to_lowercase().contains(&text))
                && query
                    .game_version
                    .as_ref()
                    .is_none_or(|version| project.game_versions.contains(version))
                && (!supports_loader_filter(query.resource_type)
                    || query.loader.as_ref().is_none_or(|loader| {
                        project.loaders.iter().any(|value| {
                            value.eq_ignore_ascii_case(loader)
                                || (loader.eq_ignore_ascii_case("quilt")
                                    && value.eq_ignore_ascii_case("fabric"))
                        })
                    }))
                && query.categories.as_ref().is_none_or(|categories| {
                    categories.iter().all(|category| {
                        project
                            .categories
                            .iter()
                            .any(|value| value.eq_ignore_ascii_case(category))
                    })
                })
                && (!(query.client || query.server)
                    || map_environment(&project.environment).is_some_and(|environment| {
                        (!query.client || environment.client)
                            && (!query.server || environment.server)
                    }))
        });

        match query.sort_by.as_deref().unwrap_or("relevance") {
            "downloads" => projects.sort_by_key(|project| std::cmp::Reverse(project.downloads)),
            "follows" => projects.sort_by_key(|project| std::cmp::Reverse(project.followers)),
            "newest" | "date_created" => projects.sort_by(|a, b| b.published.cmp(&a.published)),
            "updated" | "date_modified" => projects.sort_by(|a, b| b.updated.cmp(&a.updated)),
            _ if text.is_empty() => projects.sort_by(|a, b| a.name.cmp(&b.name)),
            _ => {}
        }
        if query.sort_order.as_deref() == Some("asc")
            && matches!(
                query.sort_by.as_deref(),
                Some(
                    "downloads"
                        | "follows"
                        | "newest"
                        | "date_created"
                        | "updated"
                        | "date_modified"
                )
            )
        {
            projects.reverse();
        }

        let total_hits = projects.len() as u64;
        let ids = projects
            .into_iter()
            .skip(query.offset as usize)
            .take(query.limit as usize)
            .map(|project| project.id)
            .collect::<Vec<_>>();
        let fetched = self.get_projects(&ids).await?;
        let mut by_id = fetched
            .into_iter()
            .map(|project| (project.id.clone(), project))
            .collect::<HashMap<_, _>>();
        let hits = ids.into_iter().filter_map(|id| by_id.remove(&id)).collect();
        Ok(SearchResponse { hits, total_hits })
    }
}

#[async_trait]
impl ResourceSource for ModrinthSource {
    async fn search(&self, query: SearchQuery) -> Result<SearchResponse> {
        if let Some(creator) = query.creator.clone() {
            return self.search_creator_projects(&query, &creator).await;
        }
        let mut url = format!(
            "{MODRINTH_API_V3}/search?query={}&limit={}&offset={}",
            urlencoding::encode(query.text.as_deref().unwrap_or("")),
            query.limit,
            query.offset
        );

        if let Some(sort) = &query.sort_by {
            url.push_str(&format!("&index={}", sort));
        }

        let mut filters = Vec::new();

        // Resource Type
        let mr_type = match query.resource_type {
            ResourceType::Plugin => "plugin",
            ResourceType::Mod => "mod",
            ResourceType::ResourcePack => "resourcepack",
            ResourceType::Shader => "shader",
            ResourceType::DataPack => "datapack",
            ResourceType::Modpack => "modpack",
            ResourceType::World => "world",
            ResourceType::Server => "minecraft_java_server",
        };
        // A Modrinth project can publish mod, plugin, and datapack versions
        // under one project. `all_project_types` searches those version-level
        // distributions while `project_type` only describes the project shell.
        let project_type_filter = project_type_filter(query.resource_type);
        filters.push(format!("{project_type_filter} IN [\"{mr_type}\"]"));

        if let Some(version) = query.game_version {
            filters.push(format!(
                "game_versions IN [\"{}\"]",
                version.replace('"', "\\\"")
            ));
        }

        if let Some(loader) = query.loader {
            if let Some(filter) = search_filters::loader_filter(mr_type, &loader) {
                filters.push(filter);
            }
        }

        let environment_values = match (query.client, query.server) {
            (true, true) => Some(vec![
                "client_and_server",
                "client_or_server",
                "client_or_server_prefers_both",
                "client_or_server_prefers_client",
                "client_or_server_prefers_server",
                "client_only_server_optional",
                "server_only_client_optional",
            ]),
            (true, false) => Some(vec![
                "client_only",
                "singleplayer_only",
                "client_and_server",
                "client_or_server",
                "client_or_server_prefers_both",
                "client_or_server_prefers_client",
                "client_or_server_prefers_server",
                "client_only_server_optional",
                "server_only_client_optional",
            ]),
            (false, true) => Some(vec![
                "server_only",
                "dedicated_server_only",
                "client_and_server",
                "client_or_server",
                "client_or_server_prefers_both",
                "client_or_server_prefers_client",
                "client_or_server_prefers_server",
                "client_only_server_optional",
                "server_only_client_optional",
            ]),
            (false, false) => None,
        };
        if let Some(values) =
            environment_values.filter(|_| query.resource_type != ResourceType::Server)
        {
            filters.push(format!(
                "environment IN [{}]",
                values
                    .into_iter()
                    .map(|value| format!("\"{value}\""))
                    .collect::<Vec<_>>()
                    .join(",")
            ));
        }

        if let Some(categories) = &query.categories {
            for category in categories {
                filters.push(format!(
                    "categories IN [\"{}\"]",
                    category.replace('"', "\\\"")
                ));
            }
        }

        if let Some(q_facets) = &query.facets {
            for facet in q_facets {
                filters.push(facet.clone());
            }
        }

        if !filters.is_empty() {
            url.push_str(&format!(
                "&new_filters={}",
                urlencoding::encode(&filters.join(" AND "))
            ));
        }

        let result = self.fetch_search_url(&url).await?;

        let hits: Vec<ResourceProject> = result
            .hits
            .into_iter()
            .map(|hit| {
                let author = if hit.author.is_empty() {
                    "Unknown".to_string()
                } else {
                    hit.author.clone()
                };
                ResourceProject {
                    server: map_server(
                        hit.minecraft_java_server.as_ref(),
                        hit.minecraft_server.as_ref(),
                    ),
                    id: hit.project_id,
                    source: SourcePlatform::Modrinth,
                    resource_type: query.resource_type,
                    name: hit.name,
                    summary: hit.summary,
                    description: None,
                    icon_url: hit.icon_url,
                    author: author.clone(),
                    authors: vec![author],
                    author_details: if hit.author_id.is_empty() {
                        Vec::new()
                    } else {
                        vec![ResourceAuthor {
                            id: hit.author_id,
                            username: hit.author.clone(),
                            avatar_url: None,
                            profile_url: Some(format!("https://modrinth.com/user/{}", hit.author)),
                            role: "Owner".to_string(),
                            ordering: 0,
                            is_owner: true,
                        }]
                    },
                    organization: match (hit.organization_id, hit.organization) {
                        (Some(id), Some(name)) => Some(ResourceOrganization {
                            id,
                            slug: String::new(),
                            name,
                            icon_url: None,
                        }),
                        _ => None,
                    },
                    project_types: map_project_types(&hit.project_types),
                    download_count: hit.downloads,
                    follower_count: hit.follows,
                    categories: hit.categories.unwrap_or_default(),
                    web_url: format!(
                        "https://modrinth.com/{}/{}",
                        project_web_path(primary_project_type(&hit.project_types)),
                        hit.slug
                    ),
                    links: Vec::new(),
                    environment: map_environment(&hit.environment),
                    external_ids: None,
                    gallery: hit.gallery.unwrap_or_default(),
                    featured_gallery: hit.featured_gallery,
                    published_at: hit.published,
                    updated_at: hit.updated,
                }
            })
            .collect();

        Ok(SearchResponse {
            hits,
            total_hits: result.total_hits,
        })
    }

    async fn get_project(&self, id: &str) -> Result<ResourceProject> {
        let url = format!("{MODRINTH_API_V3}/project/{id}");
        let project: ModrinthProject = self
            .request_json(self.client.get(&url), "fetch project")
            .await?;

        // Attribution is enrichment: a temporary team/organization failure must
        // not make an otherwise installable project disappear.
        let team_url = format!("{MODRINTH_API_V3}/project/{}/members", project.id);
        let author_details = self
            .request_json(self.client.get(&team_url), "fetch project members")
            .await
            .map(map_authors)
            .unwrap_or_default();

        let author_name = author_details
            .first()
            .map(|author| author.username.clone())
            .unwrap_or_else(|| "Unknown".to_string());
        let authors_list = if author_details.is_empty() {
            vec!["Unknown".to_string()]
        } else {
            author_details
                .iter()
                .map(|author| author.username.clone())
                .collect()
        };

        let organization = if let Some(organization_id) = project.organization.as_deref() {
            let url = format!("{MODRINTH_API_V3}/organization/{organization_id}");
            self.request_json(self.client.get(url), "fetch organization")
                .await
                .ok()
                .map(map_organization)
        } else {
            None
        };

        let primary_type = primary_project_type(&project.project_types).to_string();

        let featured_gallery = project
            .gallery
            .as_ref()
            .and_then(|items| items.iter().find(|i| i.featured == Some(true)))
            .and_then(|item| item.raw_url.clone().or_else(|| Some(item.url.clone())));

        Ok(ResourceProject {
            server: map_server(
                project.minecraft_java_server.as_ref(),
                project.minecraft_server.as_ref(),
            ),
            id: project.id,
            source: SourcePlatform::Modrinth,
            resource_type: resource_type(&primary_type),
            name: project.name,
            summary: project.summary,
            description: Some(project.description),
            icon_url: project.icon_url,
            author: author_name,
            authors: authors_list,
            author_details,
            organization,
            project_types: map_project_types(&project.project_types),
            download_count: project.downloads,
            follower_count: project.followers,
            categories: project.categories,
            web_url: format!(
                "https://modrinth.com/{}/{}",
                project_web_path(&primary_type),
                project.slug
            ),
            links: map_links(project.link_urls),
            environment: map_environment(&project.environment),
            external_ids: None,
            gallery: project
                .gallery
                .unwrap_or_default()
                .into_iter()
                .map(|i| i.raw_url.unwrap_or(i.url))
                .collect(),
            featured_gallery,
            published_at: Some(project.published),
            updated_at: Some(project.updated),
        })
    }

    async fn get_projects(&self, ids: &[String]) -> Result<Vec<ResourceProject>> {
        self.get_projects_at(ids, MODRINTH_API_V3).await
    }

    async fn get_versions(
        &self,
        project_id: &str,
        game_version: Option<&str>,
        loader: Option<&str>,
    ) -> Result<Vec<ResourceVersion>> {
        let url = format!("{MODRINTH_API_V3}/project/{project_id}/version");

        let mut params = Vec::new();
        if let Some(gv) = game_version {
            params.push((
                "loader_fields",
                serde_json::json!({ "game_versions": [gv] }).to_string(),
            ));
        }
        // v3 modpacks use loaders=["mrpack"], with the runtime loader in
        // mrpack_loaders. Filtering loaders=neoforge at the API drops those
        // releases. Apply the requested loader after normalizing each version.

        let versions: Vec<ModrinthVersion> = self
            .request_json(
                self.client.get(&url).query(&params),
                "fetch project versions",
            )
            .await?;

        Self::map_versions(versions, game_version, loader)
    }

    async fn get_version(&self, _project_id: &str, version_id: &str) -> Result<ResourceVersion> {
        Self::map_version(self.fetch_version(version_id).await?, None)
    }

    async fn get_version_details(
        &self,
        _project_id: &str,
        version_id: &str,
    ) -> Result<ResourceVersionDetails> {
        let url = format!("{MODRINTH_API_V3}/version/{version_id}");
        let version = self
            .request_json(self.client.get(&url), "fetch version details")
            .await?;
        Self::map_version_details(version)
    }

    async fn get_by_hash(&self, hash: &str) -> Result<(ResourceProject, ResourceVersion)> {
        let url = format!("{MODRINTH_LEGACY_API_V2}/version_file/{hash}?algorithm=sha1");
        let v: ModrinthVersion = self
            .request_json(self.client.get(&url), "look up version by hash")
            .await?;

        let project = self.get_project(&v.project_id).await?;
        let version = Self::map_version(v, Some(hash))?;

        log::info!(
            "[Modrinth] get_by_hash: Selected project {} version {}, file: {}",
            project.name,
            version.version_number,
            version.file_name
        );

        Ok((project, version))
    }

    async fn get_by_hashes(
        &self,
        hashes: &[String],
    ) -> Result<HashMap<String, (ResourceProject, ResourceVersion)>> {
        if hashes.is_empty() {
            return Ok(HashMap::new());
        }

        let versions: HashMap<String, ModrinthVersion> = self
            .request_json(
                self.client
                    .post(format!("{MODRINTH_LEGACY_API_V2}/version_files"))
                    .json(&serde_json::json!({
                        "hashes": hashes,
                        "algorithm": "sha1"
                    })),
                "look up versions by hash",
            )
            .await?;
        let project_ids = versions
            .values()
            .map(|version| version.project_id.clone())
            .collect::<Vec<_>>();
        let projects = self.get_projects(&project_ids).await?;
        let projects_by_id = projects
            .into_iter()
            .map(|project| (project.id.clone(), project))
            .collect::<HashMap<_, _>>();

        let mut matches = HashMap::new();
        for (hash, version) in versions {
            let project_id = version.project_id.clone();
            let Some(project) = projects_by_id.get(&project_id).cloned() else {
                continue;
            };
            matches.insert(
                hash.clone(),
                (project, Self::map_version(version, Some(&hash))?),
            );
        }
        Ok(matches)
    }

    fn identification_batch_size(&self) -> usize {
        100
    }

    fn identification_concurrency(&self) -> usize {
        3
    }

    async fn get_categories(&self) -> Result<Vec<ResourceCategory>> {
        let url = format!("{MODRINTH_API_V3}/tag/category");
        let cats: Vec<ModrinthCategory> = self
            .request_json(self.client.get(url), "fetch categories")
            .await?;
        Ok(cats
            .into_iter()
            .filter(|c| {
                let name = c.name.to_lowercase();
                // Filter out loader types and categories that are served as loaders
                if matches!(
                    name.as_str(),
                    "fabric"
                        | "forge"
                        | "quilt"
                        | "neoforge"
                        | "liteloader"
                        | "rift"
                        | "categories"
                ) {
                    return false;
                }

                // Only include categories that match our supported project types
                matches!(
                    c.project_type.as_str(),
                    "mod"
                        | "modpack"
                        | "resourcepack"
                        | "shader"
                        | "datapack"
                        | "minecraft_java_server"
                )
            })
            .map(|c| ResourceCategory {
                id: c.name.to_lowercase(),
                name: c.name,
                icon_url: Some(c.icon), // Modrinth icon is SVG string (raw SVG)
                parent_id: Some(c.header),
                display_index: None,
                project_type: match c.project_type.as_str() {
                    "mod" => Some(ResourceType::Mod),
                    "plugin" => Some(ResourceType::Plugin),
                    "modpack" => Some(ResourceType::Modpack),
                    "resourcepack" => Some(ResourceType::ResourcePack),
                    "shader" => Some(ResourceType::Shader),
                    "datapack" => Some(ResourceType::DataPack),
                    "minecraft_java_server" => Some(ResourceType::Server),
                    _ => None,
                },
            })
            .collect())
    }

    fn platform(&self) -> SourcePlatform {
        SourcePlatform::Modrinth
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn aero_versions_skip_synthetic_and_preserve_runtime_compatibility() {
        for fixture in [
            include_str!("fixtures/aero-versions-v2.json"),
            include_str!("fixtures/aero-versions-v3.json"),
        ] {
            let versions: Vec<super::ModrinthVersion> =
                serde_json::from_str(fixture.trim_start_matches('\u{feff}')).unwrap();
            assert_eq!(versions.len(), 2);
            let installable =
                super::ModrinthSource::map_versions(versions, Some("1.21.1"), Some("NeoForge"))
                    .unwrap();
            assert_eq!(installable.len(), 1);
            assert_eq!(installable[0].game_versions, ["1.21.1"]);
            assert_eq!(installable[0].loaders, ["neoforge"]);
            assert!(installable[0].file_name.ends_with(".mrpack"));
        }
    }

    #[test]
    fn v3_project_loader_fields_supply_missing_compatibility() {
        let mut payload: serde_json::Value = serde_json::from_str(
            include_str!("fixtures/aero-versions-v3.json").trim_start_matches('\u{feff}'),
        )
        .unwrap();
        let version = payload[0].as_object_mut().unwrap();
        let games = version.remove("game_versions").unwrap();
        let loaders = version.remove("mrpack_loaders").unwrap();
        version.remove("loaders");
        version.insert(
            "project_loader_fields".into(),
            serde_json::json!({"game_versions":games,"mrpack_loaders":loaders}),
        );
        let version = super::ModrinthSource::map_version(
            serde_json::from_value(payload[0].clone()).unwrap(),
            None,
        )
        .unwrap();
        assert_eq!(version.game_versions, ["1.21.1"]);
        assert_eq!(version.loaders, ["neoforge"]);
    }
    #[test]
    fn keeps_the_release_title() {
        let payload: serde_json::Value = serde_json::from_str(
            include_str!("fixtures/aero-versions-v3.json").trim_start_matches('\u{feff}'),
        )
        .unwrap();
        let version = super::ModrinthSource::map_version(
            serde_json::from_value(payload[0].clone()).unwrap(),
            None,
        )
        .unwrap();
        assert_eq!(version.name.as_deref(), Some("Aero SMP"));
    }
    use super::{
        map_authors, map_environment, map_links, matches_resource_type, project_type_filter,
        supports_loader_filter, ModrinthProjectLink, ModrinthSource, ModrinthTeamMember,
        ModrinthVersion,
    };
    use crate::models::resource::{
        DependencyType, ResourceChangelogFormat, ResourceChangelogStatus, ResourceType,
    };

    #[test]
    fn datapack_searches_include_mixed_modrinth_projects() {
        assert_eq!(
            project_type_filter(ResourceType::DataPack),
            "all_project_types"
        );
        assert_eq!(project_type_filter(ResourceType::Mod), "project_types");
    }

    #[test]
    fn loader_filters_only_apply_to_mods_and_modpacks() {
        assert!(supports_loader_filter(ResourceType::Mod));
        assert!(supports_loader_filter(ResourceType::Modpack));
        assert!(!supports_loader_filter(ResourceType::DataPack));
        assert!(!supports_loader_filter(ResourceType::ResourcePack));
        assert!(!supports_loader_filter(ResourceType::Shader));
        assert!(!supports_loader_filter(ResourceType::World));
    }

    #[test]
    fn accepted_authors_are_ordered_with_owner_first_on_ties() {
        let members: Vec<ModrinthTeamMember> = serde_json::from_value(serde_json::json!([
            {"team_id":"team","user":{"id":"member","username":"Member","avatar_url":null},"role":"Developer","is_owner":false,"accepted":true,"ordering":0},
            {"team_id":"team","user":{"id":"pending","username":"Pending","avatar_url":null},"role":"Member","is_owner":false,"accepted":false,"ordering":-1},
            {"team_id":"team","user":{"id":"owner","username":"Owner","avatar_url":null},"role":"Owner","is_owner":true,"accepted":true,"ordering":0}
        ])).unwrap();

        let authors = map_authors(members);

        assert_eq!(authors.len(), 2);
        assert_eq!(authors[0].username, "Owner");
        assert!(authors[0].is_owner);
        assert_eq!(authors[1].username, "Member");
    }

    #[test]
    fn environment_values_normalize_to_supported_sides() {
        use crate::models::resource::SideRequirement::{Optional, Required, Unsupported};
        let sides = map_environment(&["server_only_client_optional".into()]).unwrap();
        assert_eq!(sides.client_requirement, Some(Optional));
        assert_eq!(sides.server_requirement, Some(Required));
        let sides = map_environment(&["client_only".into()]).unwrap();
        assert_eq!(sides.server_requirement, Some(Unsupported));
        let client = map_environment(&["client_only".to_string()]).unwrap();
        assert!(client.client);
        assert!(!client.server);

        let both = map_environment(&["client_and_server".to_string()]).unwrap();
        assert!(both.client);
        assert!(both.server);

        let singleplayer = map_environment(&["singleplayer_only".to_string()]).unwrap();
        assert!(singleplayer.client);
        assert!(!singleplayer.server);

        let optional = map_environment(&["server_only_client_optional".to_string()]).unwrap();
        assert!(optional.client);
        assert!(optional.server);
        assert!(map_environment(&["unknown".to_string()]).is_none());
    }

    #[test]
    fn several_builds_combine_their_sides() {
        use crate::models::resource::SideRequirement::{Optional, Required};
        // VeinMiner: a server-only datapack, a mod clients may add, and a plugin.
        let sides = map_environment(&[
            "server_only".into(),
            "server_only_client_optional".into(),
            "unknown".into(),
        ])
        .unwrap();
        assert_eq!(sides.client_requirement, Some(Optional));
        assert_eq!(sides.server_requirement, Some(Required));
        assert!(sides.client && sides.server);
    }

    #[test]
    fn creator_project_types_do_not_treat_plugins_as_mods() {
        assert!(matches_resource_type("plugin", ResourceType::Plugin));
        assert!(supports_loader_filter(ResourceType::Plugin));
        assert!(matches_resource_type("mod", ResourceType::Mod));
        assert!(!matches_resource_type("plugin", ResourceType::Mod));
        assert!(matches_resource_type("modpack", ResourceType::Modpack));
    }

    #[test]
    fn links_keep_secure_urls_and_donation_metadata() {
        let links = map_links(std::collections::HashMap::from([
            (
                "source".to_string(),
                ModrinthProjectLink {
                    platform: "source".to_string(),
                    donation: false,
                    url: "https://example.invalid/source".to_string(),
                },
            ),
            (
                "tip".to_string(),
                ModrinthProjectLink {
                    platform: "other".to_string(),
                    donation: true,
                    url: "http://example.invalid/tip".to_string(),
                },
            ),
        ]));
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].label, "Source code");
    }

    #[test]
    fn maps_version_details_fixture() {
        let payload: ModrinthVersion = serde_json::from_value(serde_json::json!({
            "id": "version-1",
            "project_id": "project-1",
            "version_number": "1.2.3",
            "game_versions": ["1.21.1"],
            "loaders": ["fabric"],
            "files": [
                {
                    "url": "https://example.invalid/file.jar",
                    "filename": "file.jar",
                    "hashes": { "sha1": "abc123" },
                    "primary": true,
                    "size": 4096
                },
                {
                    "url": "https://example.invalid/file-sources.jar",
                    "filename": "file-sources.jar",
                    "hashes": { "sha1": "def456" },
                    "primary": false,
                    "size": 2048
                }
            ],
            "version_type": "release",
            "dependencies": [{
                "version_id": "dependency-version",
                "project_id": "dependency-project",
                "file_name": null,
                "dependency_type": "required"
            }],
            "date_published": "2026-08-01T00:00:00Z",
            "downloads": 42,
            "changelog": "## Changes\n\n- Faster"
        }))
        .unwrap();

        let details = ModrinthSource::map_version_details(payload).unwrap();

        assert_eq!(
            details.version.published_at.as_deref(),
            Some("2026-08-01T00:00:00Z")
        );
        assert_eq!(details.version.download_count, Some(42));
        assert_eq!(details.version.file_size, Some(4096));
        assert!(details.version.files.is_empty());
        assert_eq!(
            details.version.dependencies[0].dependency_type,
            DependencyType::Required
        );
        assert_eq!(details.changelog.as_deref(), Some("## Changes\n\n- Faster"));
        assert_eq!(details.changelog_format, ResourceChangelogFormat::Markdown);
        assert_eq!(details.changelog_status, ResourceChangelogStatus::Available);
    }

    #[test]
    fn version_without_files_returns_an_error() {
        let payload: ModrinthVersion = serde_json::from_value(serde_json::json!({
            "id": "empty-version",
            "project_id": "project-1",
            "version_number": "1.0.0",
            "game_versions": [],
            "loaders": [],
            "files": [],
            "version_type": "release",
            "dependencies": [],
            "date_published": "2026-08-01T00:00:00Z",
            "downloads": 0,
            "changelog": null
        }))
        .unwrap();

        let error = ModrinthSource::map_version(payload, None).unwrap_err();

        assert!(error.to_string().contains("has no files"));
    }
}

fn map_server(
    java: Option<&serde_json::Value>,
    meta: Option<&serde_json::Value>,
) -> Option<crate::models::resource::ServerListing> {
    use crate::models::resource::{ServerContent, ServerListing, ServerListingPing};
    let java = java?;
    let content = &java["content"];
    let content = match content["kind"].as_str()? {
        "vanilla" => ServerContent::Vanilla {
            game_versions: serde_json::from_value(content["supported_game_versions"].clone())
                .ok()?,
            recommended_version: content["recommended_game_version"]
                .as_str()
                .map(str::to_owned),
        },
        "modpack" => ServerContent::Modpack {
            project_id: content["project_id"].as_str()?.into(),
            version_id: content["version_id"].as_str()?.into(),
            project_name: content["project_name"].as_str().map(str::to_owned),
            project_icon: content["project_icon"].as_str().map(str::to_owned),
        },
        _ => return None,
    };
    let ping = (|| {
        let p = &java["ping"];
        let data = &p["data"];
        let latency = &data["latency"];
        Some(ServerListingPing {
            at: p["when"].as_str()?.into(),
            online: data["players_online"].as_u64()?,
            max: data["players_max"].as_u64()?,
            version_name: data["version_name"].as_str().map(str::to_owned),
            latency_ms: latency.as_f64().or_else(|| {
                Some(latency["secs"].as_f64()? * 1000.0 + latency["nanos"].as_f64()? / 1_000_000.0)
            }),
        })
    })();
    Some(ServerListing {
        address: java["address"].as_str()?.into(),
        content,
        ping,
        region: meta.and_then(|m| m["region"].as_str()).map(str::to_owned),
        languages: meta
            .and_then(|m| serde_json::from_value(m["languages"].clone()).ok())
            .unwrap_or_default(),
        plays2w: java["verified_plays_2w"].as_u64(),
    })
}
#[cfg(test)]
mod server_tests {
    use super::*;
    #[tokio::test]
    #[ignore = "uses the live public Modrinth API"]
    async fn live_server_search_and_pack_resolution() {
        let source = ModrinthSource::new();
        let result = source
            .search(SearchQuery {
                resource_type: ResourceType::Server,
                text: Some("Aero".into()),
                limit: 5,
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(result.total_hits > 0);
        assert!(result
            .hits
            .iter()
            .all(|p| p.resource_type == ResourceType::Server && p.server.is_some()));
        let project = source.get_project("aero-server").await.unwrap();
        let crate::models::resource::ServerContent::Modpack {
            project_id,
            version_id,
            ..
        } = project.server.unwrap().content
        else {
            panic!("expected pack")
        };
        let version = source.get_version(&project_id, &version_id).await.unwrap();
        assert_eq!(version.project_id, project_id);
        assert!(version.file_name.ends_with(".mrpack"));
    }
    #[test]
    fn real_server_payloads() {
        for (raw, vanilla) in [
            (include_str!("fixtures/aero-server.json"), false),
            (include_str!("fixtures/donutsmp.json"), true),
        ] {
            let p: ModrinthProject =
                serde_json::from_str(raw.trim_start_matches('\u{feff}')).unwrap();
            let s = map_server(
                p.minecraft_java_server.as_ref(),
                p.minecraft_server.as_ref(),
            )
            .unwrap();
            assert_eq!(
                matches!(
                    s.content,
                    crate::models::resource::ServerContent::Vanilla { .. }
                ),
                vanilla
            );
            assert!(!s.address.is_empty());
            assert!(s.ping.unwrap().latency_ms.unwrap() > 0.0);
            assert!(serde_json::to_value(&s.content)
                .unwrap()
                .get(if vanilla { "gameVersions" } else { "versionId" })
                .is_some());
        }
    }
}

#[cfg(test)]
#[path = "modrinth_batch_tests.rs"]
mod batch_tests;
