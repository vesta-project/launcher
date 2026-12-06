use diesel::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Default)]
#[serde(rename_all = "lowercase")]
pub enum ResourceType {
    #[default]
    Mod,
    Plugin,
    ResourcePack,
    Shader,
    DataPack,
    Modpack,
    World,
    Server,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum SourcePlatform {
    Modrinth,
    CurseForge,
    Smithed,
}

impl SourcePlatform {
    pub const ALL: [SourcePlatform; 3] = [
        SourcePlatform::Modrinth,
        SourcePlatform::CurseForge,
        SourcePlatform::Smithed,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            SourcePlatform::Modrinth => "modrinth",
            SourcePlatform::CurseForge => "curseforge",
            SourcePlatform::Smithed => "smithed",
        }
    }

    pub fn from_str_id(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "modrinth" => Some(SourcePlatform::Modrinth),
            "curseforge" => Some(SourcePlatform::CurseForge),
            "smithed" => Some(SourcePlatform::Smithed),
            _ => None,
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            SourcePlatform::Modrinth => "Modrinth",
            SourcePlatform::CurseForge => "CurseForge",
            SourcePlatform::Smithed => "Smithed",
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Queryable, Insertable)]
#[diesel(table_name = crate::schema::vesta::resource_metadata_cache)]
pub struct ResourceMetadataCacheRecord {
    pub id: Option<i32>,
    pub source: String,
    pub remote_id: String,
    pub project_data: String,
    pub versions_data: Option<String>,
    pub last_updated: String,
    pub expires_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceAuthor {
    pub id: String,
    pub username: String,
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub profile_url: Option<String>,
    pub role: String,
    pub ordering: i64,
    #[serde(default)]
    pub is_owner: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceOrganization {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub icon_url: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct ResourceProjectLink {
    pub kind: String,
    pub label: String,
    pub url: String,
    #[serde(default)]
    pub donation: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
pub struct ResourceEnvironment {
    pub client: bool,
    pub server: bool,
    #[serde(default)]
    pub client_requirement: Option<SideRequirement>,
    #[serde(default)]
    pub server_requirement: Option<SideRequirement>,
}
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SideRequirement {
    Required,
    Optional,
    Unsupported,
}
impl ResourceEnvironment {
    pub fn server_only() -> Self {
        Self {
            client: false,
            server: true,
            client_requirement: Some(SideRequirement::Unsupported),
            server_requirement: Some(SideRequirement::Required),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ResourceCreatorKind {
    Author,
    Organization,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceCreatorFilter {
    pub kind: ResourceCreatorKind,
    pub id: String,
    pub name: String,
    pub icon_url: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceProject {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<ServerListing>,
    pub id: String,
    pub source: SourcePlatform,
    pub resource_type: ResourceType,
    pub name: String,
    pub summary: String,
    pub description: Option<String>,
    pub icon_url: Option<String>,
    pub author: String,
    pub authors: Vec<String>,
    #[serde(default)]
    pub author_details: Vec<ResourceAuthor>,
    #[serde(default)]
    pub organization: Option<ResourceOrganization>,
    #[serde(default)]
    pub project_types: Vec<ResourceType>,
    pub download_count: u64,
    pub follower_count: u64,
    pub categories: Vec<String>,
    pub web_url: String,
    #[serde(default)]
    pub links: Vec<ResourceProjectLink>,
    #[serde(default)]
    pub environment: Option<ResourceEnvironment>,
    pub external_ids: Option<std::collections::HashMap<String, String>>,
    pub gallery: Vec<String>,
    pub featured_gallery: Option<String>,
    pub published_at: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ReleaseType {
    Release,
    Beta,
    Alpha,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DependencyType {
    Required,
    Optional,
    Incompatible,
    Embedded,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceDependency {
    pub project_id: String,
    pub version_id: Option<String>,
    pub file_name: Option<String>,
    pub dependency_type: DependencyType,
}

/// Extra downloadable artifact on a version (companion packs, alternate files).
/// Primary install still uses [`ResourceVersion::download_url`] until multi-file
/// install is wired for all sources.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct ResourceVersionFile {
    pub url: String,
    pub file_name: String,
    #[serde(default)]
    pub hash: String,
    #[serde(default)]
    pub file_size: Option<u64>,
    /// Semantic role such as `primary`, `datapack`, or `resourcepack`.
    pub role: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceVersion {
    pub id: String,
    pub project_id: String,
    pub version_number: String,
    /// The release's own title where the source has one (Modrinth). It tells apart releases
    /// that reuse a version number, like a "3.1.0 hotfix" re-upload.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub download_url: String,
    pub file_name: String,
    pub release_type: ReleaseType,
    pub hash: String, // SHA1
    pub dependencies: Vec<ResourceDependency>,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub download_count: Option<u64>,
    #[serde(default)]
    pub file_size: Option<u64>,
    /// All known artifacts for this version. Empty for legacy cache rows.
    #[serde(default)]
    pub files: Vec<ResourceVersionFile>,
}

impl ResourceVersion {
    pub fn file_for_role(&self, role: &str) -> Option<&ResourceVersionFile> {
        self.files.iter().find(|file| file.role == role)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ResourceChangelogFormat {
    Markdown,
    Html,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ResourceChangelogStatus {
    Available,
    Empty,
    Unavailable,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceVersionDetails {
    pub version: ResourceVersion,
    pub changelog: Option<String>,
    pub changelog_format: ResourceChangelogFormat,
    pub changelog_status: ResourceChangelogStatus,
}

#[derive(Debug, Serialize, Deserialize, Clone, Queryable, Insertable, AsChangeset)]
#[diesel(table_name = crate::schema::vesta::resource_project)]
pub struct ResourceProjectRecord {
    pub id: String,
    pub source: String,
    pub name: String,
    pub summary: String,
    pub description: Option<String>,
    pub icon_url: Option<String>,
    pub icon_data: Option<Vec<u8>>,
    pub project_type: String,
    pub last_updated: String,
    pub metadata_synced_at: Option<String>,
    pub icon_synced_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Queryable, Insertable, AsChangeset)]
#[diesel(table_name = crate::schema::vesta::resource_project_peer)]
pub struct ResourceProjectPeerRecord {
    pub source: String,
    pub project_id: String,
    pub peer_source: String,
    pub peer_project_id: String,
    pub evidence: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct ResourceProjectRef {
    pub platform: SourcePlatform,
    pub id: String,
}

/// A provider-neutral reference used for cache-only lookups. Unlike
/// `ResourceProjectRef`, this does not imply that Vesta can query the provider
/// over the network in this build.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct CachedResourceProjectRef {
    pub platform: String,
    pub id: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
pub struct SearchQuery {
    pub text: Option<String>,
    pub resource_type: ResourceType,
    pub game_version: Option<String>,
    pub loader: Option<String>,
    pub categories: Option<Vec<String>>,
    #[serde(default)]
    pub client: bool,
    #[serde(default)]
    pub server: bool,
    #[serde(default)]
    pub creator: Option<ResourceCreatorFilter>,
    pub facets: Option<Vec<String>>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub offset: u32,
    pub limit: u32,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SearchResponse {
    pub hits: Vec<ResourceProject>,
    pub total_hits: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ResourceCategory {
    pub id: String,
    pub name: String,
    pub icon_url: Option<String>,
    pub project_type: Option<ResourceType>,
    pub parent_id: Option<String>,
    pub display_index: Option<i32>,
}

#[cfg(test)]
mod tests {
    use super::{ResourceProject, ResourceVersion, SourcePlatform};

    #[test]
    fn cached_resource_project_without_v3_attribution_still_deserializes() {
        let cached = r#"{
            "id":"project-1","source":"modrinth","resource_type":"mod",
            "name":"Example","summary":"Summary","description":null,
            "icon_url":null,"author":"Author","authors":["Author"],
            "download_count":1,"follower_count":2,"categories":[],
            "web_url":"https://example.invalid","external_ids":null,
            "gallery":[],"featured_gallery":null,"published_at":null,
            "updated_at":null
        }"#;

        let project: ResourceProject = serde_json::from_str(cached).unwrap();

        assert!(project.author_details.is_empty());
        assert!(project.organization.is_none());
        assert!(project.project_types.is_empty());
    }

    #[test]
    fn cached_resource_version_without_detail_stats_still_deserializes() {
        let cached = r#"{
            "id":"version-1",
            "project_id":"project-1",
            "version_number":"1.0.0",
            "game_versions":["1.21.1"],
            "loaders":["fabric"],
            "download_url":"https://example.invalid/file.jar",
            "file_name":"file.jar",
            "release_type":"release",
            "hash":"abc123",
            "dependencies":[]
        }"#;

        let version: ResourceVersion = serde_json::from_str(cached).unwrap();

        assert_eq!(version.published_at, None);
        assert_eq!(version.download_count, None);
        assert_eq!(version.file_size, None);
        assert!(version.files.is_empty());
    }

    #[test]
    fn source_platform_round_trips_stable_ids() {
        for platform in SourcePlatform::ALL {
            assert_eq!(
                SourcePlatform::from_str_id(platform.as_str()),
                Some(platform)
            );
        }
        assert_eq!(
            SourcePlatform::from_str_id("Smithed"),
            Some(SourcePlatform::Smithed)
        );
        assert_eq!(SourcePlatform::from_str_id("unknown"), None);
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerListing {
    pub address: String,
    pub content: ServerContent,
    pub ping: Option<ServerListingPing>,
    pub region: Option<String>,
    pub languages: Vec<String>,
    pub plays2w: Option<u64>,
}
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum ServerContent {
    Vanilla {
        game_versions: Vec<String>,
        recommended_version: Option<String>,
    },
    Modpack {
        project_id: String,
        version_id: String,
        project_name: Option<String>,
        project_icon: Option<String>,
    },
}
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerListingPing {
    pub at: String,
    pub online: u64,
    pub max: u64,
    pub version_name: Option<String>,
    pub latency_ms: Option<f64>,
}
