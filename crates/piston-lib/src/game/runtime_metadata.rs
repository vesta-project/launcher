//! Revalidate the Modrinth version detail used by the installer. Keep the
//! installed manifest as the baseline for resolved loader profiles.

use super::{
    launcher::version_parser::VersionManifest, manifest_cache::CachedManifest,
    metadata::types::MODRINTH_BASE_URL,
};
use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use reqwest::{header, Client, StatusCode, Url};
use std::{
    io::Write,
    path::{Component, Path, PathBuf},
    time::Duration,
};

fn cache_path(data_dir: &Path, version: &str) -> Option<PathBuf> {
    let mut parts = Path::new(version).components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(name)), None) if name == version => Some(
            data_dir
                .join("manifests")
                .join("versions")
                .join(format!("{version}.json")),
        ),
        _ => None,
    }
}

pub(super) fn version_url(version: &str) -> Result<Url> {
    let mut url = Url::parse(MODRINTH_BASE_URL)?;
    url.path_segments_mut()
        .map_err(|_| anyhow::anyhow!("Invalid Modrinth metadata URL"))?
        .extend(["minecraft", "v0", "versions", &format!("{version}.json")]);
    Ok(url)
}

fn read_cache(path: &Path) -> Option<CachedManifest> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn revision(time: Option<&str>) -> Option<DateTime<chrono::FixedOffset>> {
    DateTime::parse_from_rfc3339(time?).ok()
}

fn cache_revision(entry: &CachedManifest) -> Option<DateTime<chrono::FixedOffset>> {
    // Modrinth's detail body can keep the original release time after a
    // republish. The HTTP revision describes the refreshed document.
    let modified = entry
        .last_modified
        .as_deref()
        .and_then(|time| DateTime::parse_from_rfc2822(time).ok());
    modified.max(revision(entry.data["time"].as_str()))
}

pub(super) fn refreshed_version(
    data_dir: &Path,
    installed: &VersionManifest,
) -> Option<VersionManifest> {
    let cached = read_cache(&cache_path(data_dir, &installed.id)?)?;
    if matches!((cache_revision(&cached), revision(installed.time.as_deref())),
        (Some(current), Some(installed)) if current < installed)
    {
        return None;
    }
    let version: VersionManifest = serde_json::from_value(cached.data).ok()?;
    (version.id == installed.id && version.inherits_from.is_none() && version.main_class.is_some())
        .then_some(version)
}

pub(super) async fn refresh(data_dir: &Path, version: &str, published: &str) -> Result<()> {
    let path = cache_path(data_dir, version).context("Invalid Minecraft version ID")?;
    let installed_path = data_dir
        .join("versions")
        .join(version)
        .join(format!("{version}.json"));
    let Ok(data) = tokio::fs::read(installed_path).await else {
        return Ok(());
    };
    let installed: VersionManifest = serde_json::from_slice(&data)?;
    let published = revision(Some(published)).context("Invalid published Minecraft revision")?;
    let cached = read_cache(&path);
    if [
        revision(installed.time.as_deref()),
        cached.as_ref().and_then(cache_revision),
    ]
    .into_iter()
    .flatten()
    .any(|time| time >= published)
    {
        return Ok(());
    }
    revalidate(
        &crate::client::shared_client(),
        version_url(version)?,
        &path,
        version,
    )
    .await
}

async fn revalidate(client: &Client, url: Url, path: &Path, version: &str) -> Result<()> {
    let cached = read_cache(path);
    if cached
        .as_ref()
        .is_some_and(|entry| (0..300).contains(&(Utc::now() - entry.fetched_at).num_seconds()))
    {
        return Ok(());
    }
    let mut request = client.get(url).timeout(Duration::from_secs(2));
    if let Some(entry) = &cached {
        if let Some(etag) = &entry.etag {
            request = request.header(header::IF_NONE_MATCH, etag);
        } else if let Some(last_modified) = &entry.last_modified {
            request = request.header(header::IF_MODIFIED_SINCE, last_modified);
        }
    }
    let response = request.send().await?;
    let mut entry = if response.status() == StatusCode::NOT_MODIFIED {
        cached.context("Received HTTP 304 without cached version metadata")?
    } else {
        let response = response.error_for_status()?;
        let read_header = |name| {
            response
                .headers()
                .get(name)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned)
        };
        let etag = read_header(header::ETAG);
        let last_modified = read_header(header::LAST_MODIFIED);
        let data: serde_json::Value = response.json().await?;
        let manifest: VersionManifest = serde_json::from_value(data.clone())?;
        anyhow::ensure!(
            manifest.id == version
                && manifest.inherits_from.is_none()
                && manifest.main_class.is_some(),
            "Modrinth returned invalid metadata for Minecraft {version}"
        );
        let fresh = CachedManifest {
            etag,
            last_modified,
            fetched_at: Utc::now(),
            data,
        };
        if let Some(previous) = cached.as_ref().and_then(cache_revision) {
            anyhow::ensure!(
                cache_revision(&fresh).is_some_and(|current| current >= previous),
                "Modrinth returned older or undated metadata for Minecraft {version}"
            );
        }
        fresh
    };
    entry.fetched_at = Utc::now();
    let parent = path
        .parent()
        .context("Version metadata cache must have a directory")?;
    std::fs::create_dir_all(parent)?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut temp, &entry)?;
    temp.flush()?;
    temp.persist(path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use wiremock::{
        matchers::{header as has_header, method},
        Mock, MockServer, ResponseTemplate,
    };

    #[tokio::test]
    async fn revalidation_keeps_last_good_version_detail() {
        let server = MockServer::start().await;
        let dir = tempfile::tempdir().unwrap();
        let path = cache_path(dir.path(), "test-version").unwrap();
        let url = Url::parse(&server.uri()).unwrap();
        let client = Client::new();
        Mock::given(method("GET"))
            .respond_with(
                ResponseTemplate::new(200)
                    .insert_header("etag", "\"first\"")
                    .set_body_json(serde_json::json!({
                        "id": "test-version",
                        "mainClass": "net.minecraft.client.main.Main",
                        "time": "2026-12-03T00:00:00Z"
                    })),
            )
            .expect(1)
            .mount(&server)
            .await;
        revalidate(&client, url.clone(), &path, "test-version")
            .await
            .unwrap();
        server.reset().await;

        let mut entry = read_cache(&path).unwrap();
        entry.fetched_at -= chrono::Duration::minutes(10);
        std::fs::write(&path, serde_json::to_vec(&entry).unwrap()).unwrap();
        Mock::given(method("GET"))
            .and(has_header("if-none-match", "\"first\""))
            .respond_with(ResponseTemplate::new(304))
            .expect(1)
            .mount(&server)
            .await;
        revalidate(&client, url.clone(), &path, "test-version")
            .await
            .unwrap();
        assert_eq!(read_cache(&path).unwrap().data, entry.data);
        assert!(read_cache(&path).unwrap().fetched_at > entry.fetched_at);
        server.reset().await;

        std::fs::write(&path, serde_json::to_vec(&entry).unwrap()).unwrap();
        Mock::given(method("GET"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "id": "different-version",
                "mainClass": "net.minecraft.client.main.Main"
            })))
            .expect(1)
            .mount(&server)
            .await;
        assert!(revalidate(&client, url, &path, "test-version")
            .await
            .is_err());
        assert_eq!(read_cache(&path).unwrap().data, entry.data);
    }
}
