use crate::game::installer::types::ProgressReporter;
use crate::utils::paths::check_pack_destination;
use anyhow::{Context, Result};
use reqwest::Client;
use sha1::{Digest, Sha1};
use sha2::Sha512;
use std::path::Path;
use tokio::fs::{create_dir_all, File};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
// TODO: Re-add settings imports when centralized config is restored.
use std::time::Instant;

// NOTE: Retry delay is a base value; we apply a simple linear backoff (delay * attempt).

/// Download a file to a path with progress reporting, SHA1 validation, and retry logic
pub async fn download_to_path(
    client: &Client,
    url: &str,
    path: &Path,
    expected_sha1: Option<&str>,
    reporter: &dyn ProgressReporter,
) -> Result<()> {
    let expected = ExpectedHash::from_checksums(expected_sha1, None);
    download_to_destination(client, url, path, expected, reporter, None).await
}

#[derive(Clone, Copy)]
pub(crate) enum ExpectedHash<'a> {
    Sha1(&'a str),
    Sha512(&'a str),
}

impl<'a> ExpectedHash<'a> {
    pub(crate) fn from_checksums(sha1: Option<&'a str>, sha512: Option<&'a str>) -> Option<Self> {
        sha512.map(Self::Sha512).or_else(|| sha1.map(Self::Sha1))
    }

    fn hasher(self) -> DownloadHasher {
        match self {
            Self::Sha1(_) => DownloadHasher::Sha1(Sha1::new()),
            Self::Sha512(_) => DownloadHasher::Sha512(Sha512::new()),
        }
    }
}

enum DownloadHasher {
    Sha1(Sha1),
    Sha512(Sha512),
}

impl DownloadHasher {
    fn update(&mut self, bytes: &[u8]) {
        match self {
            Self::Sha1(hasher) => hasher.update(bytes),
            Self::Sha512(hasher) => hasher.update(bytes),
        }
    }

    fn verify(self, expected: ExpectedHash<'_>) -> Result<()> {
        let (algorithm, computed, expected) = match (self, expected) {
            (Self::Sha1(hasher), ExpectedHash::Sha1(expected)) => {
                ("SHA1", format!("{:x}", hasher.finalize()), expected)
            }
            (Self::Sha512(hasher), ExpectedHash::Sha512(expected)) => {
                ("SHA512", format!("{:x}", hasher.finalize()), expected)
            }
            _ => anyhow::bail!("Download checksum algorithm changed"),
        };
        anyhow::ensure!(
            computed.eq_ignore_ascii_case(expected),
            "{algorithm} mismatch"
        );
        Ok(())
    }
}

async fn hash_existing(path: &Path, expected: ExpectedHash<'_>) -> std::io::Result<DownloadHasher> {
    let mut file = File::open(path).await?;
    let mut hasher = expected.hasher();
    let mut buffer = [0; 8192];
    loop {
        let count = file.read(&mut buffer).await?;
        if count == 0 {
            return Ok(hasher);
        }
        hasher.update(&buffer[..count]);
    }
}

pub(crate) async fn download_to_destination(
    client: &Client,
    url: &str,
    path: &Path,
    expected: Option<ExpectedHash<'_>>,
    reporter: &dyn ProgressReporter,
    instance_root: Option<&Path>,
) -> Result<()> {
    if let Some(root) = instance_root {
        check_pack_destination(root, path)?;
        anyhow::ensure!(
            !path.is_dir(),
            "Download destination is a directory: {}",
            path.display()
        );
    }
    log::debug!("Downloading: {} -> {:?}", url, path);

    if reporter.is_dry_run() {
        log::info!("[Dry-Run] Would download {} to {:?}", url, path);
        reporter.set_message(&format!("[Dry-Run] Would download {} to {:?}", url, path));
        return Ok(());
    }

    // Check if file exists
    if path.exists() {
        if let Some(expected) = expected {
            match hash_existing(path, expected).await {
                Ok(hasher) => {
                    if hasher.verify(expected).is_ok() {
                        log::debug!("File exists and hash matches, skipping: {:?}", path);
                        return Ok(());
                    }
                    log::info!(
                        "File exists but checksum mismatches, re-downloading: {:?}",
                        path
                    );
                }
                Err(e) => {
                    // On Windows, files may be locked by a running process (sharing violation).
                    // If we can't read it, we can't overwrite it either, so treat it as
                    // valid and skip rather than failing the entire install.
                    if matches!(expected, ExpectedHash::Sha1(_)) && is_sharing_violation(&e) {
                        log::warn!(
                            "File is locked by another process, assuming valid and skipping: {:?}",
                            path
                        );
                        return Ok(());
                    }
                    return Err(e.into());
                }
            }
        } else {
            log::debug!(
                "File exists and no hash provided, assuming valid and skipping: {:?}",
                path
            );
            return Ok(());
        }
    }

    // Ensure parent directory exists
    if let Some(parent) = path.parent() {
        create_dir_all(parent).await?;
    }

    let mut retries = 0;
    loop {
        match download_with_validation(client, url, path, expected, reporter, instance_root).await {
            Ok(()) => {
                log::debug!("Download complete: {:?}", path);
                return Ok(());
            }
            Err(e) => {
                retries += 1;
                if retries >= 3 {
                    // TODO: Restore config value
                    log::error!("Download failed after {} retries: {}", 3, e);
                    return Err(e)
                        .context(format!("Failed to download {} after {} retries", url, 3));
                }
                log::warn!(
                    "Download failed (attempt {}/{}) : {}. Retrying...",
                    retries,
                    3,
                    e
                );
                tokio::time::sleep(tokio::time::Duration::from_millis(1000 * retries as u64)) // TODO: Restore config value
                    .await;
            }
        }
    }
}

async fn download_with_validation(
    _client: &Client,
    url: &str,
    path: &Path,
    expected: Option<ExpectedHash<'_>>,
    reporter: &dyn ProgressReporter,
    instance_root: Option<&Path>,
) -> Result<()> {
    let start = Instant::now();
    let response = crate::artifact_http::get(url).await?;

    if !response.status().is_success() {
        anyhow::bail!("HTTP error {}: {}", response.status(), url);
    }

    let total_size = response.content_length();
    log::debug!("Download size: {:?} bytes", total_size);

    // Write to a temporary file first, then atomically rename to the final path.
    // This prevents leaving partial files at the destination if the download fails.
    let parent = path
        .parent()
        .context("Download destination has no parent")?;
    if let Some(root) = instance_root {
        check_pack_destination(root, path)?;
    }
    let (file, tmp_path) = tempfile::NamedTempFile::new_in(parent)?.into_parts();
    let mut file = File::from_std(file);
    let mut downloaded: u64 = 0;
    let mut chunk_count: u64 = 0;
    let mut hasher = expected.map(ExpectedHash::hasher);

    let mut stream = response.bytes_stream();
    use futures::StreamExt;

    while let Some(chunk_result) = stream.next().await {
        if reporter.is_cancelled() {
            log::warn!("Download cancelled: {:?}", path);
            anyhow::bail!("Download cancelled by user");
        }

        // Handle pause
        while reporter.is_paused() {
            if reporter.is_cancelled() {
                anyhow::bail!("Download cancelled by user");
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }

        let chunk = chunk_result?;
        file.write_all(&chunk).await?;
        if let Some(hasher) = &mut hasher {
            hasher.update(&chunk);
        }

        downloaded += chunk.len() as u64;
        chunk_count += 1;
        reporter.update_bytes(downloaded, total_size);
    }
    file.flush().await?;
    drop(file);

    commit_download(tmp_path, path, hasher.zip(expected), instance_root)?;

    let elapsed = start.elapsed();
    if downloaded > 0 {
        let secs = elapsed.as_secs_f64();
        let throughput = (downloaded as f64 / 1024.0 / 1024.0) / secs.max(0.001); // MB/s
        log::info!(
            "Download stats: url={}, size={} bytes, chunks={}, time={:.2}s, throughput={:.2} MB/s",
            url,
            downloaded,
            chunk_count,
            secs,
            throughput
        );
    } else {
        log::info!(
            "Download completed but size reported as 0 bytes (url={}), elapsed={:.2}s",
            url,
            elapsed.as_secs_f64()
        );
    }

    Ok(())
}

fn commit_download(
    temporary: tempfile::TempPath,
    path: &Path,
    checksum: Option<(DownloadHasher, ExpectedHash<'_>)>,
    instance_root: Option<&Path>,
) -> Result<()> {
    if let Some((hasher, expected)) = checksum {
        hasher
            .verify(expected)
            .with_context(|| format!("Checking {}", path.display()))?;
    }
    if let Some(root) = instance_root {
        check_pack_destination(root, path)?;
    }
    temporary.persist(path)?;
    Ok(())
}

/// Download a file to memory and return the bytes
pub async fn download_to_memory(url: &str, expected_sha1: Option<&str>) -> Result<Vec<u8>> {
    download_to_memory_with_client(crate::client::shared_client(), url, expected_sha1, None).await
}

/// Download a file to memory using an existing Client and return the bytes
pub async fn download_to_memory_with_client(
    client: &Client,
    url: &str,
    expected_sha1: Option<&str>,
    reporter: Option<&dyn ProgressReporter>,
) -> Result<Vec<u8>> {
    let mut retries = 0;
    loop {
        match download_to_memory_internal(client, url, expected_sha1, reporter).await {
            Ok(bytes) => return Ok(bytes),
            Err(e) => {
                retries += 1;
                if retries >= 3 {
                    return Err(e)
                        .context(format!("Failed to download {} after {} retries", url, 3));
                }
                log::warn!(
                    "Download failed (attempt {}/3): {}. Retrying...",
                    retries,
                    e
                );
                tokio::time::sleep(tokio::time::Duration::from_millis(1000 * retries as u64)).await;
            }
        }
    }
}

async fn download_to_memory_internal(
    _client: &Client,
    url: &str,
    expected_sha1: Option<&str>,
    reporter: Option<&dyn ProgressReporter>,
) -> Result<Vec<u8>> {
    log::debug!("Downloading to memory (public artifact transport): {}", url);

    let response = crate::artifact_http::get(url).await?;

    if !response.status().is_success() {
        anyhow::bail!("HTTP error {}: {}", response.status(), url);
    }

    let total_size = response.content_length();
    let mut bytes = Vec::with_capacity(total_size.unwrap_or(0) as usize);
    let mut downloaded: u64 = 0;
    let mut hasher = Sha1::new();

    let mut stream = response.bytes_stream();
    use futures::StreamExt;

    while let Some(chunk_result) = stream.next().await {
        if let Some(rep) = reporter {
            if rep.is_cancelled() {
                anyhow::bail!("Download cancelled by user");
            }

            while rep.is_paused() {
                if rep.is_cancelled() {
                    anyhow::bail!("Download cancelled by user");
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        }

        let chunk = chunk_result?;
        bytes.extend_from_slice(&chunk);
        hasher.update(&chunk);

        downloaded += chunk.len() as u64;
        if let Some(rep) = reporter {
            rep.update_bytes(downloaded, total_size);
        }
    }

    // Validate SHA1 if provided
    if let Some(expected) = expected_sha1 {
        let computed = format!("{:x}", hasher.finalize());

        if computed.to_lowercase() != expected.to_lowercase() {
            anyhow::bail!(
                "SHA1 mismatch for {}: expected {}, got {}",
                url,
                expected,
                computed
            );
        }
    }

    Ok(bytes)
}

/// Download JSON and deserialize
pub async fn download_json<T: serde::de::DeserializeOwned>(url: &str) -> Result<T> {
    download_json_with_client(crate::client::shared_client(), url).await
}

/// Download JSON using an existing Client and deserialize
pub async fn download_json_with_client<T: serde::de::DeserializeOwned>(
    _client: &Client,
    url: &str,
) -> Result<T> {
    log::debug!("Downloading JSON (reused client): {}", url);
    let response = crate::artifact_http::get(url).await?;

    if !response.status().is_success() {
        anyhow::bail!("HTTP error {}: {}", response.status(), url);
    }

    let data = response.json().await?;
    Ok(data)
}

/// Extract a zip archive to a directory (runs on blocking thread pool)
pub async fn extract_zip(zip_bytes: Vec<u8>, dest_dir: &Path) -> Result<()> {
    use std::io::Cursor;

    log::debug!("Extracting zip to: {:?}", dest_dir);

    create_dir_all(dest_dir).await?;

    let dest_dir = dest_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let cursor = Cursor::new(zip_bytes);
        let mut archive = zip::ZipArchive::new(cursor)?;

        for i in 0..archive.len() {
            let mut file = archive.by_index(i)?;
            let name = file.name()?;
            if name.starts_with('/') || name.contains("..") || name.starts_with('\\') {
                anyhow::bail!("Zip entry escapes destination: {}", name);
            }
            let outpath = dest_dir.join(name.as_ref());

            if name.ends_with('/') {
                std::fs::create_dir_all(&outpath)?;
            } else {
                if let Some(p) = outpath.parent() {
                    if !p.exists() {
                        std::fs::create_dir_all(p)?;
                    }
                }
                let mut outfile = std::fs::File::create(&outpath)?;
                std::io::copy(&mut file, &mut outfile)?;
            }

            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if let Some(mode) = file.unix_mode() {
                    std::fs::set_permissions(&outpath, std::fs::Permissions::from_mode(mode))?;
                }
            }
        }

        log::debug!("Zip extraction complete");
        Ok(())
    })
    .await
    .map_err(|e| anyhow::anyhow!("Zip extraction failed: {}", e))?
}

/// Ensure there's a client JAR available for a loader-installed variant
/// by copying the vanilla client jar into the installed-version folder or
/// downloading the client again into the installed folder when necessary.
pub async fn ensure_installed_client(
    spec: &crate::game::installer::types::InstallSpec,
    installed_id: &str,
    client: &Client,
    reporter: Option<&dyn crate::game::installer::types::ProgressReporter>,
) -> Result<()> {
    // Paths
    let installed_dir = spec.versions_dir().join(installed_id);
    tokio::fs::create_dir_all(&installed_dir).await?;

    let installed_jar = installed_dir.join(format!("{}.jar", installed_id));
    if installed_jar.exists() {
        log::debug!("Installed jar already present: {:?}", installed_jar);
        return Ok(());
    }

    let vanilla_jar = spec
        .versions_dir()
        .join(&spec.version_id)
        .join(format!("{}.jar", spec.version_id));

    // Try copy if vanilla jar exists
    if vanilla_jar.exists() {
        log::info!(
            "Copying vanilla jar {:?} -> {:?}",
            vanilla_jar,
            installed_jar
        );
        tokio::fs::copy(&vanilla_jar, &installed_jar).await?;
        return Ok(());
    }

    // Fallback: try to read vanilla version.json and download client URL into installed dir
    let version_json = spec
        .versions_dir()
        .join(&spec.version_id)
        .join(format!("{}.json", spec.version_id));

    if !version_json.exists() {
        anyhow::bail!(
            "Neither vanilla jar nor version.json found for {}",
            spec.version_id
        );
    }

    let contents = tokio::fs::read_to_string(&version_json).await?;
    let parsed: serde_json::Value = serde_json::from_str(&contents)?;

    let client_url = parsed
        .get("downloads")
        .and_then(|d| d.get("client"))
        .and_then(|c| c.get("url"))
        .and_then(|u| u.as_str())
        .ok_or_else(|| {
            anyhow::anyhow!(
                "Client download URL not present in version.json for {}",
                spec.version_id
            )
        })?;

    // optional sha1
    let sha1 = parsed
        .get("downloads")
        .and_then(|d| d.get("client"))
        .and_then(|c| c.get("sha1"))
        .and_then(|s| s.as_str());

    log::info!(
        "Downloading client jar for {} into installed dir: {}",
        spec.version_id,
        installed_jar.display()
    );

    // If we were passed a reporter, use it to provide progress; otherwise create a noop reporter
    let rep: &dyn crate::game::installer::types::ProgressReporter = match reporter {
        Some(r) => r,
        None => &NoopReporter {},
    };

    // Use existing download_to_path helper
    download_to_path(client, client_url, &installed_jar, sha1, rep).await?;

    Ok(())
}

// Minimal no-op reporter used when callers don't pass a ProgressReporter
struct NoopReporter {}

impl crate::game::installer::types::ProgressReporter for NoopReporter {
    fn start_step(&self, _name: &str, _total_steps: Option<u32>) {}
    fn update_bytes(&self, _transferred: u64, _total: Option<u64>) {}
    fn set_percent(&self, _percent: i32) {}
    fn set_message(&self, _message: &str) {}
    fn set_step_count(&self, _current: u32, _total: Option<u32>) {}
    fn set_substep(&self, _name: Option<&str>, _current: Option<u32>, _total: Option<u32>) {}
    fn set_actions(
        &self,
        _actions: Option<Vec<crate::game::installer::types::NotificationActionSpec>>,
    ) {
    }
    fn done(&self, _success: bool, _message: Option<&str>) {}
    fn is_cancelled(&self) -> bool {
        false
    }
    fn is_paused(&self) -> bool {
        false
    }
}

/// Detect whether an I/O error is caused by a file sharing violation (Windows).
/// On Windows, files locked by running processes return ERROR_SHARING_VIOLATION (32).
/// On other platforms this always returns false since file locking is advisory.
fn is_sharing_violation(error: &std::io::Error) -> bool {
    #[cfg(windows)]
    {
        error.raw_os_error() == Some(32) // ERROR_SHARING_VIOLATION
    }
    #[cfg(not(windows))]
    {
        let _ = error;
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::installer::types::{InstallSpec, ModloaderType};
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn sha512_mismatch_preserves_the_previous_download() {
        let directory = tempdir().unwrap();
        let destination = directory.path().join("mod.jar");
        std::fs::write(&destination, b"previous").unwrap();
        let mut temporary = tempfile::NamedTempFile::new_in(directory.path()).unwrap();
        let contents = b"downloaded";
        temporary.write_all(contents).unwrap();
        let sha1 = format!("{:x}", Sha1::digest(contents));
        let sha512 = format!("{:x}", Sha512::digest(b"expected artifact"));
        let expected = ExpectedHash::from_checksums(Some(&sha1), Some(&sha512)).unwrap();
        let mut hasher = expected.hasher();
        hasher.update(contents);

        let error = commit_download(
            temporary.into_temp_path(),
            &destination,
            Some((hasher, expected)),
            Some(directory.path()),
        )
        .unwrap_err();

        assert!(format!("{error:#}").contains("SHA512 mismatch"));
        assert_eq!(std::fs::read(destination).unwrap(), b"previous");
        assert_eq!(directory.path().read_dir().unwrap().count(), 1);
    }

    #[tokio::test]
    async fn ensure_installed_client_copies_vanilla_jar() {
        let tmp = tempdir().unwrap();
        let data_dir = tmp.path().join("data");
        let versions_dir = data_dir.join("versions");

        // create vanilla version folder with jar
        let vanilla_dir = versions_dir.join("1.20.1");
        std::fs::create_dir_all(&vanilla_dir).unwrap();
        let vanilla_jar = vanilla_dir.join("1.20.1.jar");
        {
            let mut f = std::fs::File::create(&vanilla_jar).unwrap();
            write!(f, "vanilla-jar-content").unwrap();
        }

        let spec = InstallSpec {
            version_id: "1.20.1".to_string(),
            modloader: Some(ModloaderType::Forge),
            modloader_version: Some("47.2.0".to_string()),
            data_dir: data_dir.clone(),
            game_dir: tmp.path().join("game"),
            java_path: None,
            dry_run: false,
            concurrency: 8,
            artifact_cache_max_bytes:
                crate::game::installer::types::DEFAULT_ARTIFACT_CACHE_MAX_BYTES,
            force_overwrite_configs: false,
            repair_scope: crate::game::installer::types::RepairScope::Full,
            remediation_policy: crate::game::installer::types::RemediationPolicy::RepairIfNeeded,
            finalize_reporter: true,
        };

        let installed_id = "forge-loader-47.2.0-1.20.1";

        // Call helper
        ensure_installed_client(&spec, installed_id, crate::client::shared_client(), None)
            .await
            .unwrap();

        let installed_jar = versions_dir
            .join(installed_id)
            .join(format!("{}.jar", installed_id));
        assert!(installed_jar.exists());

        let contents = std::fs::read_to_string(installed_jar).unwrap();
        assert_eq!(contents, "vanilla-jar-content");
    }

    #[tokio::test]
    async fn ensure_installed_client_idempotent_when_target_exists() {
        let tmp = tempdir().unwrap();
        let data_dir = tmp.path().join("data");
        let versions_dir = data_dir.join("versions");

        let vanilla_dir = versions_dir.join("1.20.1");
        std::fs::create_dir_all(&vanilla_dir).unwrap();
        let vanilla_jar = vanilla_dir.join("1.20.1.jar");
        std::fs::write(&vanilla_jar, "content").unwrap();

        let installed_dir = versions_dir.join("forge-loader-47.2.0-1.20.1");
        std::fs::create_dir_all(&installed_dir).unwrap();
        let installed_jar = installed_dir.join("forge-loader-47.2.0-1.20.1.jar");
        std::fs::write(&installed_jar, "existing").unwrap();

        let spec = InstallSpec {
            version_id: "1.20.1".to_string(),
            modloader: Some(ModloaderType::Forge),
            modloader_version: Some("47.2.0".to_string()),
            data_dir: data_dir.clone(),
            game_dir: tmp.path().join("game"),
            java_path: None,
            dry_run: false,
            concurrency: 8,
            artifact_cache_max_bytes:
                crate::game::installer::types::DEFAULT_ARTIFACT_CACHE_MAX_BYTES,
            force_overwrite_configs: false,
            repair_scope: crate::game::installer::types::RepairScope::Full,
            remediation_policy: crate::game::installer::types::RemediationPolicy::RepairIfNeeded,
            finalize_reporter: true,
        };

        let installed_id = "forge-loader-47.2.0-1.20.1";
        // Should not overwrite existing file
        ensure_installed_client(&spec, installed_id, crate::client::shared_client(), None)
            .await
            .unwrap();
        let contents = std::fs::read_to_string(installed_jar).unwrap();
        assert_eq!(contents, "existing");
    }
}
