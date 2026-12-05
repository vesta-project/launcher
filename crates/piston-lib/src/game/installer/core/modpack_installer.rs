use crate::game::installer::core::batch::{BatchArtifact, BatchDownloader};
use crate::game::installer::install_instance;
use crate::game::installer::progress::ProgressRange;
use crate::game::installer::types::{
    InstallSpec, ModloaderType as InstallerModloaderType, ProgressReporter,
};
use crate::game::modpack::manifest::ModSource;
use crate::game::modpack::manifest::ModpackManifest;
use crate::game::modpack::parser::{
    extract_overrides_with_config_policy, get_modpack_metadata, hash_override_paths_from_zip,
};
use crate::game::modpack::types::ModpackMod;
use crate::utils::paths::{join_pack_destination, validate_pack_component};
use anyhow::{Context, Result};
use futures::stream::{self, StreamExt};
use std::path::Path;
use std::sync::Arc;
use tokio::task;

pub struct ModpackResolvedCF {
    pub url: String,
    pub filename: String,
    pub subfolder: String,
    pub sha1: Option<String>,
}

pub struct ModpackResolvedModrinth {
    pub url: String,
    pub sha1: Option<String>,
    pub sha512: Option<String>,
}

pub trait ModpackResolver: Send + Sync {
    /// Resolve a CurseForge mod to a download URL and filename
    fn resolve_curseforge(
        &self,
        project_id: Option<u32>,
        file_id: u32,
        hash: Option<String>,
    ) -> futures::future::BoxFuture<'static, Result<ModpackResolvedCF>>;

    /// Resolve checksums for the given Modrinth file, or the primary file when its URL is absent.
    fn resolve_modrinth(
        &self,
        _project_id: &str,
        _version_id: &str,
        _url: &str,
    ) -> futures::future::BoxFuture<'static, Result<ModpackResolvedModrinth>> {
        Box::pin(async { Err(anyhow::anyhow!("Modrinth resolver not configured")) })
    }
}

/// Installer for local ZIP modpacks
pub struct ModpackInstaller;

impl ModpackInstaller {
    /// Install a modpack from a local ZIP file.
    pub async fn install_from_zip(
        zip_path: &Path,
        game_dir: &Path,
        data_dir: &Path,
        reporter: Arc<dyn ProgressReporter>,
        resolver: Option<Arc<dyn ModpackResolver>>,
        java_path: Option<std::path::PathBuf>,
    ) -> Result<(
        crate::game::modpack::types::ModpackMetadata,
        Vec<std::path::PathBuf>,
    )> {
        Self::install_from_zip_with_metadata(
            zip_path, None, game_dir, data_dir, reporter, resolver, java_path,
        )
        .await
    }

    pub async fn install_from_zip_with_metadata(
        zip_path: &Path,
        metadata: Option<crate::game::modpack::types::ModpackMetadata>,
        game_dir: &Path,
        data_dir: &Path,
        reporter: Arc<dyn ProgressReporter>,
        resolver: Option<Arc<dyn ModpackResolver>>,
        java_path: Option<std::path::PathBuf>,
    ) -> Result<(
        crate::game::modpack::types::ModpackMetadata,
        Vec<std::path::PathBuf>,
    )> {
        log::info!("Installing modpack from ZIP: {:?}", zip_path);

        // Overall stage weights are work estimates, independent of bytes/time.
        reporter.set_overall_percent(0);
        // Step 1: Parse metadata
        let metadata = if let Some(meta) = metadata {
            log::info!("Using pre-interpreted modpack metadata for {}", meta.name);
            meta
        } else {
            reporter.set_stage("analyzing");
            reporter.start_step("Analyzing modpack ZIP", None);
            let zip_path = zip_path.to_path_buf();
            task::spawn_blocking(move || get_modpack_metadata(&zip_path))
                .await
                .context("metadata parse worker panicked")?
                .context("Failed to parse modpack metadata from ZIP")?
        };

        for entry in &metadata.mods {
            if let ModpackMod::Modrinth {
                path, urls, hashes, ..
            } = entry
            {
                join_pack_destination(game_dir, path)?;
                anyhow::ensure!(
                    !urls.is_empty() || !hashes.contains_key("sha512"),
                    "No download URL for checksummed modpack file: {path}"
                );
            }
        }
        for version in std::iter::once(metadata.minecraft_version.as_str())
            .chain(metadata.modloader_version.as_deref())
        {
            validate_pack_component(version).context("Invalid modpack version identifier")?;
        }

        log::info!(
            "Installing modpack: {} v{}",
            metadata.name,
            metadata.version
        );
        reporter.set_message(&format!("Preparing to install {}...", metadata.name));

        // Step 2: Prepare InstallSpec
        let modloader = match metadata.modloader_type.to_lowercase().as_str() {
            "fabric" => Some(InstallerModloaderType::Fabric),
            "quilt" => Some(InstallerModloaderType::Quilt),
            "forge" => Some(InstallerModloaderType::Forge),
            "neoforge" => Some(InstallerModloaderType::NeoForge),
            _ => None,
        };

        let mut spec = InstallSpec::new(
            metadata.minecraft_version.clone(),
            data_dir.to_path_buf(),
            game_dir.to_path_buf(),
        );
        spec.modloader = modloader;
        spec.modloader_version = metadata.modloader_version.clone();
        spec.dry_run = reporter.is_dry_run();
        spec.java_path = java_path;
        spec.finalize_reporter = false;
        let force_overwrite_configs = spec.force_overwrite_configs;

        // Step 3: Install base Minecraft + Modloader
        log::info!(
            "[ModpackInstaller] Installing base engine: MC {}, Loader {:?}, Version {:?}",
            metadata.minecraft_version,
            spec.modloader,
            spec.modloader_version
        );
        install_instance(spec, ProgressRange::operation(reporter.clone(), 5, 50)).await?;

        // Step 4: Extract overrides with config preservation
        reporter.set_overall_percent(50);
        reporter.set_stage("extracting");
        reporter.start_step("Extracting files", None);
        log::info!(
            "[ModpackInstaller] Extracting overrides with prefix: {:?}",
            metadata.root_prefix
        );
        let mut override_files = Vec::new();
        let mut skipped_configs: Vec<String> = Vec::new();
        if !reporter.is_dry_run() {
            let zip_path = zip_path.to_path_buf();
            let game_dir = game_dir.to_path_buf();
            let format = metadata.format;
            let root_prefix = metadata.root_prefix.clone();
            let (extracted, skipped) = task::spawn_blocking(move || {
                extract_overrides_with_config_policy(
                    zip_path,
                    game_dir,
                    format,
                    root_prefix,
                    force_overwrite_configs,
                )
            })
            .await
            .context("override extraction worker panicked")?
            .context("Failed to extract modpack overrides")?;
            override_files = extracted;
            skipped_configs = skipped;
            if !skipped_configs.is_empty() {
                log::info!(
                    "[ModpackInstaller] Preserved {} config files from override",
                    skipped_configs.len()
                );
            }
        }

        reporter.set_overall_percent(55);
        // Step 5: Download additional mods
        if !metadata.mods.is_empty() {
            reporter.set_stage("downloading_resources");
            reporter.start_step("Downloading resources", Some(metadata.mods.len() as u32));
            let downloader = BatchDownloader::for_modpack(
                crate::client::shared_client().clone(),
                crate::game::installer::core::batch::MODPACK_DOWNLOAD_CONCURRENCY,
                game_dir,
            );

            let mut artifacts = Vec::new();
            let mut curseforge_jobs: Vec<(Option<u32>, u32, Option<String>)> = Vec::new();
            for mod_entry in &metadata.mods {
                match mod_entry {
                    ModpackMod::Modrinth {
                        ref path,
                        urls,
                        ref hashes,
                        size: _,
                    } => {
                        if !urls.is_empty() {
                            let sha1 = hashes.get("sha1").cloned();
                            let target_path = join_pack_destination(game_dir, path)?;
                            artifacts.push(BatchArtifact {
                                name: target_path
                                    .file_name()
                                    .and_then(|n| n.to_str())
                                    .unwrap_or("unknown")
                                    .to_string(),
                                label: format!("mod-modrinth-{}", urls[0]),
                                urls: urls.clone(),
                                path: target_path,
                                sha1,
                                sha512: hashes.get("sha512").cloned(),
                            });
                        }
                    }
                    ModpackMod::CurseForge {
                        ref project_id,
                        file_id,
                        required: _,
                        ref hash,
                    } => {
                        curseforge_jobs.push((*project_id, *file_id, hash.clone()));
                    }
                }
            }

            if !curseforge_jobs.is_empty() {
                if let Some(resolver) = &resolver {
                    let resolved = stream::iter(curseforge_jobs)
                        .map(|(project_id, file_id, hash)| {
                            let resolver = resolver.clone();
                            async move {
                                let result =
                                    resolver.resolve_curseforge(project_id, file_id, hash).await;
                                (project_id, file_id, result)
                            }
                        })
                        .buffer_unordered(12)
                        .collect::<Vec<_>>()
                        .await;

                    for (project_id, file_id, result) in resolved {
                        match result {
                            Ok(resolved) => {
                                let target_path = join_pack_destination(
                                    game_dir,
                                    &format!("{}/{}", resolved.subfolder, resolved.filename),
                                )?;
                                let pid_str = project_id
                                    .map(|id| id.to_string())
                                    .unwrap_or_else(|| "unknown".to_string());
                                artifacts.push(BatchArtifact {
                                    name: target_path
                                        .file_name()
                                        .and_then(|n| n.to_str())
                                        .unwrap_or("unknown")
                                        .to_string(),
                                    label: format!("mod-cf-{}-{}", pid_str, file_id),
                                    urls: vec![resolved.url],
                                    path: target_path,
                                    sha1: resolved.sha1,
                                    sha512: None,
                                });
                            }
                            Err(e) => {
                                log::error!(
                                    "Failed to resolve CurseForge mod {:?} {}: {}",
                                    project_id,
                                    file_id,
                                    e
                                );
                            }
                        }
                    }
                } else {
                    log::warn!(
                        "Skipping {} CurseForge mods - no resolver provided",
                        curseforge_jobs.len()
                    );
                }
            }

            // Collect CurseForge artifact metadata before passing to download_all
            // (artifacts is moved into download_all, so we extract what we need first)
            let cf_resolved: Vec<(String, String, Option<String>, Option<String>)> = artifacts
                .iter()
                .filter(|a| a.label.starts_with("mod-cf-"))
                .map(|a| {
                    let relative_path = a
                        .path
                        .strip_prefix(game_dir)
                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                        .unwrap_or_default();
                    (
                        a.label.clone(),
                        relative_path,
                        a.sha1.clone(),
                        a.urls.first().cloned(),
                    )
                })
                .collect();

            if !artifacts.is_empty() {
                downloader
                    .download_all(
                        artifacts,
                        ProgressRange::stage(reporter.clone(), 55, 95),
                        0,
                        100.0,
                    )
                    .await?;
            }

            reporter.set_overall_percent(95);
            // Step 6: Persist modpack manifest for future repair
            if !reporter.is_dry_run() {
                if cf_resolved.is_empty() {
                    reporter.set_stage("finalizing");
                    reporter.start_step("Saving modpack manifest", None);
                } else {
                    reporter.set_stage("downloading_resources");
                    reporter.start_step(
                        "Recording downloaded resources",
                        Some(cf_resolved.len() as u32),
                    );
                }
                let mut manifest = ModpackManifest::from_install(
                    &metadata,
                    &override_files,
                    &skipped_configs,
                    Some(zip_path.to_path_buf()),
                    None,
                );

                // Update CurseForge manifest entries with resolved data + file size from disk
                let report_interval = (cf_resolved.len() / 20).max(1);
                for (index, (label, relative_path, sha1, download_url)) in
                    cf_resolved.iter().enumerate()
                {
                    for mod_entry in &mut manifest.mods {
                        if let ModSource::CurseForge {
                            project_id,
                            file_id,
                            ref mut url,
                        } = &mut mod_entry.source
                        {
                            let pid_str = project_id
                                .map(|id| id.to_string())
                                .unwrap_or_else(|| "unknown".to_string());
                            let expected_label = format!("mod-cf-{}-{}", pid_str, file_id);
                            if label == &expected_label {
                                mod_entry.path = relative_path.clone();
                                mod_entry.sha1 = sha1.clone();
                                *url = download_url.clone().unwrap_or_default();
                                // Grab file size from disk after download
                                let gd = game_dir.to_path_buf();
                                let rp = relative_path.clone();
                                mod_entry.size = task::spawn_blocking(move || {
                                    std::fs::metadata(gd.join(&rp)).ok().map(|m| m.len())
                                })
                                .await
                                .context("spawn_blocking panicked")?;
                                break;
                            }
                        }
                    }
                    let processed = index + 1;
                    if processed == cf_resolved.len() || processed % report_interval == 0 {
                        reporter.set_step_count(processed as u32, Some(cf_resolved.len() as u32));
                    }
                }

                let override_path_strs: Vec<String> = override_files
                    .iter()
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .collect();
                let zip_path = zip_path.to_path_buf();
                let game_dir = game_dir.to_path_buf();
                let format = metadata.format;
                task::spawn_blocking(move || {
                    match hash_override_paths_from_zip(&zip_path, format, &override_path_strs) {
                        Ok(hashes) => manifest.overrides.hashes = hashes,
                        Err(e) => log::warn!(
                            "[ModpackInstaller] Failed to hash overrides from ZIP: {}",
                            e
                        ),
                    }
                    manifest.backfill_mod_sha1(&game_dir);
                    manifest.backfill_override_hashes(&game_dir);

                    if let Err(e) = manifest.persist(&game_dir) {
                        log::warn!(
                            "[ModpackInstaller] Failed to persist modpack manifest: {}",
                            e
                        );
                    }
                })
                .await
                .context("manifest finalization worker panicked")?;
            }
        }

        reporter.set_overall_percent(100);
        reporter.done(true, Some("Modpack installation complete"));
        Ok((metadata, override_files))
    }

    /// Verify modpack completeness against the persisted manifest.
    pub fn verify_modpack_completeness(
        game_dir: &Path,
    ) -> Result<Vec<crate::game::installer::types::VerificationIssue>> {
        let manifest_path = game_dir.join(ModpackManifest::FILE_NAME);
        if !manifest_path.exists() {
            return Ok(vec![]);
        }

        let manifest =
            ModpackManifest::load(game_dir).context("Failed to load modpack manifest")?;
        let diff = manifest.diff(game_dir);

        let mut issues = Vec::new();
        for m in &diff.resources_to_fix {
            issues.push(crate::game::installer::types::VerificationIssue {
                kind: crate::game::installer::types::VerificationIssueKind::Missing,
                artifact_class: "modpack-resource".to_string(),
                path: game_dir.join(&m.path).to_string_lossy().to_string(),
                detail: format!("Modpack resource missing or hash mismatch: {}", m.path),
            });
        }
        for ov in &diff.overrides_to_fix {
            issues.push(crate::game::installer::types::VerificationIssue {
                kind: crate::game::installer::types::VerificationIssueKind::Missing,
                artifact_class: "modpack-override".to_string(),
                path: game_dir.join(ov).to_string_lossy().to_string(),
                detail: format!("Modpack override file missing: {}", ov),
            });
        }
        if !diff.configs_would_overwrite.is_empty() {
            log::info!(
                "[ModpackInstaller] {} config files would be overwritten (preserved)",
                diff.configs_would_overwrite.len()
            );
        }
        Ok(issues)
    }

    /// Repair a modpack instance by re-extracting missing files from the ZIP
    /// and re-downloading missing mods from their original sources.
    pub async fn repair_modpack(
        game_dir: &Path,
        force_overwrite_configs: bool,
        reporter: Arc<dyn ProgressReporter>,
        resolver: Option<Arc<dyn ModpackResolver>>,
    ) -> Result<ModpackManifest> {
        let mut manifest = ModpackManifest::load(game_dir)
            .context("Failed to load modpack manifest for repair")?;
        for entry in &manifest.mods {
            join_pack_destination(game_dir, &entry.path)?;
        }

        let zip_path = manifest.source_zip_path.clone().ok_or_else(|| {
            anyhow::anyhow!("Cannot repair modpack: original ZIP path not available in manifest")
        })?;

        if !zip_path.exists() {
            return Err(anyhow::anyhow!(
                "Cannot repair modpack: original ZIP file no longer exists at {:?}",
                zip_path
            ));
        }

        if manifest.source == crate::game::modpack::types::ModpackFormat::Modrinth
            && manifest.mods.iter().any(|entry| entry.sha512.is_none())
        {
            let source = zip_path.clone();
            let metadata = task::spawn_blocking(move || get_modpack_metadata(source))
                .await
                .context("metadata parse worker panicked")?
                .context("Reading checksums from the original modpack")?;
            let hashes = metadata
                .mods
                .into_iter()
                .filter_map(|entry| match entry {
                    ModpackMod::Modrinth { path, hashes, .. } => {
                        Some((path.replace('\\', "/"), hashes))
                    }
                    ModpackMod::CurseForge { .. } => None,
                })
                .collect::<std::collections::HashMap<_, _>>();
            for entry in &mut manifest.mods {
                if entry.sha512.is_none() {
                    entry.sha512 = hashes
                        .get(&entry.path.replace('\\', "/"))
                        .and_then(|hashes| hashes.get("sha512").cloned());
                }
            }
        }

        manifest.prepare_for_repair(game_dir);
        enrich_platform_mod_hashes(&mut manifest, resolver.as_deref()).await;
        for entry in &manifest.mods {
            join_pack_destination(game_dir, &entry.path)?;
        }

        let diff = manifest.diff(game_dir);
        if diff.resources_to_fix.is_empty() && diff.overrides_to_fix.is_empty() {
            if let Err(e) = manifest.persist(game_dir) {
                log::warn!(
                    "[ModpackInstaller::repair] Failed to persist backfilled manifest: {}",
                    e
                );
            }
            reporter.set_message("Modpack files are already up to date");
            return Ok(manifest);
        }

        // Step A: Re-extract overrides from ZIP for missing override files
        if !diff.overrides_to_fix.is_empty() {
            reporter.set_stage("extracting");
            reporter.start_step("Re-extracting modpack overrides", None);
            let (_extracted, skipped_configs) = extract_overrides_with_config_policy(
                zip_path,
                game_dir,
                manifest.source,
                None,
                force_overwrite_configs,
            )
            .context("Failed to re-extract modpack overrides during repair")?;

            if !skipped_configs.is_empty() {
                log::info!(
                    "[ModpackInstaller::repair] Preserved {} config files",
                    skipped_configs.len()
                );
            }
        }

        // Step B: Re-download missing/corrupt resources from their sources
        if !diff.resources_to_fix.is_empty() {
            reporter.set_stage("downloading_resources");
            reporter.start_step(
                "Downloading missing resources",
                Some(diff.resources_to_fix.len() as u32),
            );

            let downloader = BatchDownloader::for_modpack(
                crate::client::shared_client().clone(),
                crate::game::installer::core::batch::MODPACK_DOWNLOAD_CONCURRENCY,
                game_dir,
            );
            let mut artifacts = Vec::new();
            let mut curseforge_jobs: Vec<(Option<u32>, u32, Option<String>)> = Vec::new();

            for m in &diff.resources_to_fix {
                match &m.source {
                    crate::game::modpack::manifest::ModSource::Modrinth { url, .. } => {
                        anyhow::ensure!(
                            !url.is_empty() || m.sha512.is_none(),
                            "No download URL for checksummed modpack file: {}",
                            m.path
                        );
                        if !url.is_empty() {
                            let Ok(target_path) =
                                crate::game::modpack::manifest::mod_repair_target_path(
                                    game_dir, &m.path,
                                )
                            else {
                                log::warn!(
                                    "[ModpackInstaller::repair] Skipping unsafe mod path: {}",
                                    m.path
                                );
                                continue;
                            };
                            artifacts.push(BatchArtifact {
                                name: m.path.clone(),
                                label: format!("repair-modrinth-{}", m.path),
                                urls: vec![url.clone()],
                                path: target_path,
                                sha1: m.sha1.clone(),
                                sha512: m.sha512.clone(),
                            });
                        }
                    }
                    crate::game::modpack::manifest::ModSource::CurseForge {
                        project_id,
                        file_id,
                        ..
                    } => {
                        curseforge_jobs.push((*project_id, *file_id, m.sha1.clone()));
                    }
                }
            }

            // Resolve CurseForge mods via the resolver
            if !curseforge_jobs.is_empty() {
                if let Some(resolver) = &resolver {
                    let resolved = stream::iter(curseforge_jobs)
                        .map(|(project_id, file_id, hash)| {
                            let resolver = resolver.clone();
                            async move {
                                let result =
                                    resolver.resolve_curseforge(project_id, file_id, hash).await;
                                (project_id, file_id, result)
                            }
                        })
                        .buffer_unordered(12)
                        .collect::<Vec<_>>()
                        .await;

                    for (project_id, file_id, result) in resolved {
                        match result {
                            Ok(resolved_cf) => {
                                let manifest_path = diff
                                    .resources_to_fix
                                    .iter()
                                    .find(|m| {
                                        matches!(
                                            &m.source,
                                            ModSource::CurseForge {
                                                project_id: pid,
                                                file_id: fid,
                                                ..
                                            } if *pid == project_id && *fid == file_id
                                        )
                                    })
                                    .map(|m| m.path.clone())
                                    .unwrap_or_else(|| {
                                        format!(
                                            "{}/{}",
                                            resolved_cf.subfolder, resolved_cf.filename
                                        )
                                    });
                                let Ok(target_path) =
                                    crate::game::modpack::manifest::mod_repair_target_path(
                                        game_dir,
                                        &manifest_path,
                                    )
                                else {
                                    log::warn!(
                                        "[ModpackInstaller::repair] Skipping unsafe mod path: {}",
                                        manifest_path
                                    );
                                    continue;
                                };
                                let pid_str = project_id
                                    .map(|id| id.to_string())
                                    .unwrap_or_else(|| "unknown".to_string());
                                artifacts.push(BatchArtifact {
                                    name: resolved_cf.filename.clone(),
                                    label: format!("repair-cf-{}-{}", pid_str, file_id),
                                    urls: vec![resolved_cf.url],
                                    path: target_path,
                                    sha1: resolved_cf.sha1,
                                    sha512: None,
                                });
                            }
                            Err(e) => {
                                log::error!(
                                    "[ModpackInstaller::repair] Failed to resolve CF mod {:?}/{}: {}",
                                    project_id,
                                    file_id,
                                    e
                                );
                            }
                        }
                    }
                } else {
                    log::warn!(
                        "[ModpackInstaller::repair] {} CurseForge mods need re-download but no resolver provided",
                        curseforge_jobs.len()
                    );
                }
            }

            // Collect CurseForge artifact metadata before passing to download_all
            let cf_repaired: Vec<(String, String, Option<String>, Option<String>)> = artifacts
                .iter()
                .filter(|a| a.label.starts_with("repair-cf-"))
                .map(|a| {
                    let relative_path = a
                        .path
                        .strip_prefix(game_dir)
                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                        .unwrap_or_default();
                    (
                        a.label.clone(),
                        relative_path,
                        a.sha1.clone(),
                        a.urls.first().cloned(),
                    )
                })
                .collect();

            if !artifacts.is_empty() {
                downloader
                    .download_all(artifacts, reporter.clone(), 0, 100.0)
                    .await?;
            }

            // Update CurseForge manifest entries with resolved filenames, SHA1s, and URLs
            for (label, relative_path, sha1, download_url) in &cf_repaired {
                // Labels are "repair-cf-{pid}-{fid}" — extract pid and fid
                let label_body = label.strip_prefix("repair-cf-").unwrap_or(label);
                for mod_entry in &mut manifest.mods {
                    if let ModSource::CurseForge {
                        project_id,
                        file_id,
                        ref mut url,
                    } = &mut mod_entry.source
                    {
                        let pid_str = project_id
                            .map(|id| id.to_string())
                            .unwrap_or_else(|| "unknown".to_string());
                        let expected = format!("{}-{}", pid_str, file_id);
                        if label_body == expected {
                            mod_entry.path = relative_path.clone();
                            mod_entry.sha1 = sha1.clone();
                            *url = download_url.clone().unwrap_or_default();
                            let gd = game_dir.to_path_buf();
                            let rp = relative_path.clone();
                            mod_entry.size = task::spawn_blocking(move || {
                                std::fs::metadata(gd.join(&rp)).ok().map(|m| m.len())
                            })
                            .await
                            .context("spawn_blocking panicked")?;
                            break;
                        }
                    }
                }
            }
        }

        manifest.prepare_for_repair(game_dir);

        // Persist the updated manifest so resolved CurseForge data is saved
        if let Err(e) = manifest.persist(game_dir) {
            log::warn!(
                "[ModpackInstaller::repair] Failed to persist modpack manifest: {}",
                e
            );
        }
        reporter.done(true, Some("Modpack repair complete"));
        Ok(manifest)
    }
}

#[cfg(test)]
mod destination_tests {
    use super::*;
    use crate::game::installer::types::SilentProgressReporter;
    use crate::game::modpack::parser::metadata_from_manifest;

    #[tokio::test]
    async fn modrinth_pack_rejects_parent_destination_before_installing() {
        let workspace = tempfile::tempdir().unwrap();
        let game_dir = workspace.path().join("instance");
        let data_dir = workspace.path().join("data");
        let metadata = metadata_from_manifest(
            "modrinth.index.json",
            br#"{"name":"Test pack","versionId":"test","files":[{"path":"../outside.jar"}]}"#,
        )
        .unwrap();

        let error = ModpackInstaller::install_from_zip_with_metadata(
            &workspace.path().join("unused.mrpack"),
            Some(metadata),
            &game_dir,
            &data_dir,
            Arc::new(SilentProgressReporter),
            None,
            None,
        )
        .await
        .unwrap_err();

        assert!(error.to_string().contains("Path traversal"), "{error:#}");
        assert_eq!(workspace.path().read_dir().unwrap().count(), 0);
    }

    struct NoLookups;
    impl ModpackResolver for NoLookups {
        fn resolve_curseforge(
            &self,
            _project_id: Option<u32>,
            _file_id: u32,
            _hash: Option<String>,
        ) -> futures::future::BoxFuture<'static, Result<ModpackResolvedCF>> {
            Box::pin(async { Err(anyhow::anyhow!("not used")) })
        }
    }

    fn manifest_with_mods(count: usize) -> ModpackManifest {
        let mods: Vec<_> = (0..count)
            .map(|index| serde_json::json!({
                "source": { "source": "modrinth", "project_id": format!("p{index}"), "version_id": "v", "url": "https://example.invalid/a.jar" },
                "path": format!("mods/{index}.jar"), "sha1": "aa", "sha512": "bb", "size": 1
            }))
            .collect();
        serde_json::from_value(serde_json::json!({
            "source": "Modrinth", "name": "Pack", "version": "1", "installed_at": "", "minecraft_version": "1.21.1",
            "modloader": { "type": "fabric", "version": null }, "mods": mods,
            "overrides": { "extracted": [] }
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn enrichment_progress_ends_at_the_total() {
        let calls = std::sync::Mutex::new(Vec::new());
        let record = |done, total| calls.lock().unwrap().push((done, total));
        let mut manifest = manifest_with_mods(3);
        enrich_platform_mod_hashes_with_progress(&mut manifest, Some(&NoLookups), &record).await;
        assert_eq!(*calls.lock().unwrap(), vec![(0, 3), (1, 3), (2, 3), (3, 3)]);

        calls.lock().unwrap().clear();
        enrich_platform_mod_hashes_with_progress(&mut manifest, None, &record).await;
        assert!(calls.lock().unwrap().is_empty());
    }
}

/// Fill missing sha1/url from each mod's origin platform API (after disk backfill).
/// Local override files are not in `mods` and are handled by `prepare_for_repair` only.
pub async fn enrich_platform_mod_hashes(
    manifest: &mut ModpackManifest,
    resolver: Option<&dyn ModpackResolver>,
) {
    enrich_platform_mod_hashes_with_progress(manifest, resolver, &|_, _| {}).await;
}

/// Same as [`enrich_platform_mod_hashes`], reporting `(done, total)` mod entries as it goes.
pub async fn enrich_platform_mod_hashes_with_progress(
    manifest: &mut ModpackManifest,
    resolver: Option<&dyn ModpackResolver>,
    on_progress: &(dyn Fn(usize, usize) + Sync),
) {
    let Some(resolver) = resolver else {
        return;
    };

    let total = manifest.mods.len();
    for (index, m) in manifest.mods.iter_mut().enumerate() {
        on_progress(index, total);
        match &mut m.source {
            ModSource::Modrinth {
                project_id,
                version_id,
                ref mut url,
            } => {
                let needs_hash = m.sha512.is_none();
                let needs_url = url.is_empty();
                if !needs_hash && !needs_url {
                    continue;
                }
                if project_id == "unknown" || version_id == "unknown" {
                    continue;
                }

                match resolver.resolve_modrinth(project_id, version_id, url).await {
                    Ok(resolved) => {
                        if needs_hash {
                            m.sha512 = resolved.sha512;
                            if m.sha1.as_ref().is_none_or(|hash| hash.is_empty()) {
                                m.sha1 = resolved.sha1;
                            }
                        }
                        if needs_url {
                            *url = resolved.url;
                        }
                    }
                    Err(e) => {
                        log::warn!(
                            "[ModpackInstaller::repair] Failed to enrich Modrinth mod {}/{}: {}",
                            project_id,
                            version_id,
                            e
                        );
                    }
                }
            }
            ModSource::CurseForge {
                project_id,
                file_id,
                ref mut url,
            } => {
                let needs_hash = m.sha1.as_ref().is_none_or(|h| h.is_empty());
                let needs_url = url.is_empty();
                let needs_path = m.path == format!("mods/{}.jar", file_id);
                if !needs_hash && !needs_url && !needs_path {
                    continue;
                }

                match resolver
                    .resolve_curseforge(*project_id, *file_id, m.sha1.clone())
                    .await
                {
                    Ok(resolved) => {
                        if needs_hash {
                            m.sha1 = resolved.sha1.clone();
                        }
                        if needs_url {
                            *url = resolved.url;
                        }
                        if needs_path {
                            m.path = format!("{}/{}", resolved.subfolder, resolved.filename);
                        }
                    }
                    Err(e) => {
                        log::warn!(
                            "[ModpackInstaller::repair] Failed to enrich CurseForge mod {:?}/{}: {}",
                            project_id,
                            file_id,
                            e
                        );
                    }
                }
            }
        }
    }
    on_progress(total, total);
}
