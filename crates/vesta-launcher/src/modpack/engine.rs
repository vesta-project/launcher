use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::models::instance::Instance;
use crate::models::SourcePlatform;
use crate::resources::ResourceManager;
use crate::sync::action_tree::{ActionTree, FileSource, SkipReason, SyncAction};
use crate::sync::differ::ThreeWayDiffer;
use crate::sync::manifest;
use crate::sync::manifest_bootstrap::{self, TaskBootstrapProgress};
use crate::sync::merger::{merge_config, MergeResult};
use crate::sync::safeguards;
use crate::sync::staging::{RollbackRotation, RollbackSnapshot, StagingDir};
use crate::tasks::installers::modpack::enrich_manifest_platform_hashes_with_progress;
use crate::tasks::manager::TaskContext;
use piston_lib::game::modpack::manifest::ModpackManifest;
use piston_lib::game::modpack::parser::{read_zip_override_entry, read_zip_override_text};
use piston_lib::game::modpack::types::ModpackFormat;
use tauri::{Manager, State};

pub struct UpdatePlan {
    pub old_manifest: ModpackManifest,
    pub new_manifest: ModpackManifest,
    pub zip_path: PathBuf,
    pub format: ModpackFormat,
    pub actions: ActionTree,
    pub(crate) server_receipt: Option<Vec<u8>>,
    pub(crate) source: crate::tasks::update_modpack::UpdateSource,
}

pub struct AppliedUpdate {
    pub skipped_deletions: u32,
    pub preserved_worlds: u32,
    rollback: Option<RollbackSnapshot>,
}

impl AppliedUpdate {
    pub fn finalize(mut self) -> Result<(), String> {
        if let Some(rollback) = self.rollback.take() {
            rollback.finalize().map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    pub fn rollback(mut self) -> Result<(), String> {
        self.rollback
            .take()
            .map(|rollback| rollback.restore().map_err(|error| error.to_string()))
            .unwrap_or(Ok(()))
    }
}

impl Drop for AppliedUpdate {
    fn drop(&mut self) {
        if self.rollback.is_none() {
            return;
        }
        // Dropping the transaction restores tracked paths and rotations with
        // same-filesystem renames.
        self.rollback.take();
    }
}

pub(crate) async fn plan_source(
    app: &tauri::AppHandle,
    instance: &Instance,
    game_dir: &Path,
    target: &str,
    ctx: &TaskContext,
    source: &crate::tasks::update_modpack::UpdateSource,
) -> Result<UpdatePlan, String> {
    match source {
        crate::tasks::update_modpack::UpdateSource::Provider => {
            if instance.modpack_platform.as_deref() == Some("server")
                || app
                    .state::<std::sync::Arc<crate::servers::ServerManager>>()
                    .pack_link(instance.id)
                    .await
                    .map_err(|e| e.to_string())?
                    .is_some()
            {
                return Err("Server modpack review is required".into());
            }
            plan(app, instance, game_dir, target, ctx).await
        }
        crate::tasks::update_modpack::UpdateSource::Server { review, link_only } => {
            let manager = app.state::<std::sync::Arc<crate::servers::ServerManager>>();
            manager
                .validate_update_review(instance, review)
                .await
                .map_err(|e| crate::servers::pack_sync::install_error(&e))?;
            let mut plan = super::server_source::plan(game_dir, review, Some(ctx)).await?;
            plan.source = source.clone();
            if *link_only && !plan.actions.is_empty() {
                return Err("pack_existing_files_mismatch".into());
            }
            Ok(plan)
        }
    }
}

pub async fn plan(
    app_handle: &tauri::AppHandle,
    instance: &Instance,
    game_dir: &Path,
    target_version_id: &str,
    ctx: &TaskContext,
) -> Result<UpdatePlan, String> {
    ctx.set_stage("loading_metadata");
    ctx.update_overall_progress(5);
    ctx.update_full(5, "Loading old manifest...".to_string(), Some(0), Some(6));
    let progress = TaskBootstrapProgress(ctx);
    let mut old_manifest =
        manifest_bootstrap::ensure_old_manifest(app_handle, instance, game_dir, Some(&progress))
            .await
            .map_err(|error| format!("Cannot update: no modpack manifest found. {}", error))?;
    manifest::backfill_manifest_hashes(&mut old_manifest, game_dir, instance.id)
        .map_err(|error| format!("Failed to backfill old manifest hashes: {}", error))?;

    ctx.set_stage("loading_metadata");
    ctx.update_overall_progress(10);
    ctx.update_full(
        10,
        "Fetching new modpack version...".to_string(),
        Some(0),
        Some(6),
    );
    let (new_manifest, zip_path) =
        fetch_target_manifest(app_handle, instance, target_version_id, ctx).await?;
    let format = new_manifest.source;

    ctx.set_stage("verifying");
    ctx.update_overall_progress(15);
    ctx.update_full(
        15,
        "Scanning current files...".to_string(),
        Some(0),
        Some(6),
    );
    let scan_started = std::time::Instant::now();
    let current_hashes = manifest::hash_current_directory(game_dir, &old_manifest);
    log::info!(
        "[modpack-update] Current-file audit: {} paths in {:?}",
        current_hashes.len(),
        scan_started.elapsed()
    );

    ctx.set_stage("analyzing");
    ctx.update_overall_progress(20);
    ctx.update_full(
        20,
        "Computing update plan (three-way diff)...".to_string(),
        Some(0),
        Some(6),
    );
    let actions = ThreeWayDiffer::diff(&old_manifest, &current_hashes, &new_manifest);

    Ok(UpdatePlan {
        old_manifest,
        new_manifest,
        zip_path,
        format,
        actions,
        server_receipt: None,
        source: crate::tasks::update_modpack::UpdateSource::Provider,
    })
}

pub async fn apply(
    app_handle: &tauri::AppHandle,
    game_dir: &Path,
    instance_id: i32,
    plan: &mut UpdatePlan,
    ctx: &TaskContext,
) -> Result<AppliedUpdate, String> {
    ctx.set_stage("analyzing");
    ctx.update_overall_progress(25);
    ctx.update_full(
        25,
        "Evaluating conflicts and merging configs...".to_string(),
        Some(1),
        Some(6),
    );
    resolve_merges(
        &mut plan.actions,
        game_dir,
        &plan.old_manifest,
        &plan.zip_path,
        plan.format,
    );
    resolve_missing_zip_overrides(&mut plan.actions, game_dir, &plan.zip_path, plan.format);

    ctx.set_stage("copying_files");
    ctx.update_overall_progress(30);
    ctx.update_full(
        30,
        "Preparing update staging area...".to_string(),
        Some(2),
        Some(6),
    );
    let staging = StagingDir::new(game_dir).map_err(|error| error.to_string())?;
    let stage_count = plan
        .actions
        .actions
        .iter()
        .filter(|action| {
            matches!(
                action,
                SyncAction::Add { .. } | SyncAction::Update { .. } | SyncAction::Merge { .. }
            )
        })
        .count();
    let mut staged = 0usize;

    for action in &plan.actions.actions {
        tokio::task::yield_now().await;
        if *ctx.cancel_rx.borrow() {
            staging.rollback();
            return Err("Update cancelled".to_string());
        }

        let stage_result = match action {
            SyncAction::Add { path, source, .. } | SyncAction::Update { path, source, .. } => {
                staged += 1;
                update_stage_progress(ctx, staged, stage_count, format!("Downloading: {}", path));
                tokio::select! {
                    biased;
                    _ = crate::tasks::manager::wait_for_cancellation(ctx.cancel_rx.clone()) => Err("Update cancelled".into()),
                    result = stage_file(
                    app_handle,
                    source,
                    path,
                    &staging,
                    &plan.zip_path,
                    plan.format,
                    ) => result.map_err(|error| format!("Failed to download {}: {}", path, error)),
                }
            }
            SyncAction::Merge {
                path,
                merged_content,
                ..
            } => {
                staged += 1;
                update_stage_progress(
                    ctx,
                    staged,
                    stage_count,
                    format!("Staging merged config: {}", path),
                );
                staging
                    .write_staged(path, merged_content.as_bytes())
                    .map_err(|error| format!("Failed to stage merged config {}: {}", path, error))
            }
            _ => Ok(()),
        };

        if let Err(error) = stage_result {
            staging.rollback();
            return Err(error);
        }
    }

    crate::settings_sync::pack_update::prepare(&staging, game_dir, instance_id).await?;
    let (removable_paths, skipped_deletions) =
        removable_paths(game_dir, &plan.actions).map_err(|error| error.to_string())?;
    let rotations = rollback_rotations(game_dir, &plan.actions)?;
    let preserved_worlds = plan
        .actions
        .world_collisions
        .iter()
        .filter(|(original, _)| {
            crate::sync::paths::join_validated(game_dir, original).is_ok_and(|path| path.exists())
        })
        .count() as u32;

    let mut paths = rollback_paths(game_dir, &plan.actions, &removable_paths);
    if let Some(receipt) = &plan.server_receipt {
        staging
            .write_staged(crate::servers::pack_sync::RECEIPT, receipt)
            .map_err(|e| e.to_string())?;
        paths.push(crate::servers::pack_sync::RECEIPT.into());
    }

    ctx.set_stage("copying_files");
    ctx.update_overall_progress(65);
    ctx.update_full(
        65,
        "Preserving existing world saves...".to_string(),
        Some(3),
        Some(6),
    );

    ctx.set_stage("removing_files");
    ctx.update_overall_progress(70);
    ctx.update_full(
        70,
        "Cleaning up removed files...".to_string(),
        Some(4),
        Some(6),
    );

    ctx.set_stage("applying");
    ctx.update_overall_progress(80);
    ctx.update_full(
        80,
        "Applying update (atomic swap)...".to_string(),
        Some(5),
        Some(6),
    );
    if let crate::tasks::update_modpack::UpdateSource::Server { review, .. } = &plan.source {
        app_handle
            .state::<std::sync::Arc<crate::servers::ServerManager>>()
            .validate_update_review(
                &crate::commands::instances::get_instance(instance_id)?,
                review,
            )
            .await
            .map_err(|e| crate::servers::pack_sync::install_error(&e))?;
        super::server_source::verify_baseline(game_dir, review)?;
        super::server_source::verify_staged(&staging, review)?;
    }
    if *ctx.cancel_rx.borrow() {
        staging.rollback();
        return Err("Update cancelled".into());
    }
    let rollback = commit_staged(game_dir, staging, paths, rotations)?;

    Ok(AppliedUpdate {
        skipped_deletions,
        preserved_worlds,
        rollback: Some(rollback),
    })
}

pub(crate) fn commit_staged(
    game_dir: &Path,
    staging: StagingDir,
    paths: Vec<String>,
    rotations: Vec<RollbackRotation>,
) -> Result<RollbackSnapshot, String> {
    let rollback =
        RollbackSnapshot::capture(game_dir, paths, rotations).map_err(|e| e.to_string())?;
    if let Err(error) = staging.commit() {
        return match rollback.restore() {
            Ok(()) => Err(format!(
                "Failed to commit update: {error}; previous files restored"
            )),
            Err(recovery) => Err(format!(
                "Failed to commit update: {error}; rollback incomplete: {recovery}"
            )),
        };
    }
    Ok(rollback)
}

fn rollback_paths(
    game_dir: &Path,
    actions: &ActionTree,
    removable_paths: &HashSet<String>,
) -> Vec<String> {
    let mut paths = Vec::new();
    for action in &actions.actions {
        match action {
            SyncAction::Add { path, .. } | SyncAction::Merge { path, .. } => {
                paths.push(path.clone())
            }
            SyncAction::Update { path, .. } => {
                paths.push(path.clone());
                // Hashing accepts the disabled path as C. Preserve that exact file
                // in the journal before installing N at the enabled path.
                if let Some(current) =
                    piston_lib::game::modpack::manifest::resolve_mod_path_on_disk(game_dir, path)
                {
                    if let Ok(relative) = current.strip_prefix(game_dir) {
                        let relative = relative.to_string_lossy().replace('\\', "/");
                        if relative != *path {
                            paths.push(relative);
                        }
                    }
                }
            }
            SyncAction::Remove { .. } => {}
            SyncAction::RotateWorld { .. } => {}
            SyncAction::Skip { .. } => {}
        }
    }
    paths.extend(removable_paths.iter().cloned());
    paths.push(ModpackManifest::FILE_NAME.to_string());
    paths
}

fn removable_paths(
    game_dir: &Path,
    actions: &ActionTree,
) -> Result<(HashSet<String>, u32), anyhow::Error> {
    let mut removable = HashSet::new();
    let mut skipped = 0u32;
    for action in &actions.actions {
        if let SyncAction::Remove {
            path, last_hash, ..
        } = action
        {
            let actual =
                piston_lib::game::modpack::manifest::resolve_mod_path_on_disk(game_dir, path)
                    .and_then(|current| {
                        current
                            .strip_prefix(game_dir)
                            .ok()
                            .map(|relative| relative.to_string_lossy().replace('\\', "/"))
                    })
                    .unwrap_or_else(|| path.clone());
            if safeguards::can_delete_if_unchanged(game_dir, &actual, last_hash.as_deref())? {
                removable.insert(actual);
            } else {
                skipped += 1;
            }
        }
    }
    Ok((removable, skipped))
}

fn rollback_rotations(
    game_dir: &Path,
    actions: &ActionTree,
) -> Result<Vec<RollbackRotation>, String> {
    let mut rotations = actions
        .world_collisions
        .iter()
        .map(|(original, preserved)| RollbackRotation::new(original.clone(), preserved.clone()))
        .collect::<Vec<_>>();

    let timestamp = chrono::Utc::now().format("%Y%m%d_%H%M%S").to_string();
    for path in &actions.corrupted_configs {
        let mut suffix = 0u32;
        let preserved = loop {
            let candidate = if suffix == 0 {
                format!("{}.corrupted_{}", path, timestamp)
            } else {
                format!("{}.corrupted_{}_{}", path, timestamp, suffix)
            };
            let candidate_path = crate::sync::paths::join_validated(game_dir, &candidate)
                .map_err(|error| error.to_string())?;
            if !candidate_path.exists() {
                break candidate;
            }
            suffix += 1;
        };
        rotations.push(RollbackRotation::new(path.clone(), preserved));
    }

    Ok(rotations)
}

fn update_stage_progress(ctx: &TaskContext, staged: usize, total: usize, message: String) {
    let progress = 30 + ((staged as f64 / total.max(1) as f64) * 30.0) as i32;
    ctx.update_items(staged as u64, Some(total as u64));
    ctx.update_overall_progress(progress);
    ctx.update_full(progress, message, Some(staged as i32), Some(total as i32));
}

fn resolve_merges(
    actions: &mut ActionTree,
    game_dir: &Path,
    old_manifest: &ModpackManifest,
    new_zip_path: &Path,
    new_format: ModpackFormat,
) {
    let old_format = old_manifest.source;
    let old_zip_path = old_manifest.source_zip_path.as_deref();
    let mut merge_updates = Vec::new();
    let mut unsupported_paths = Vec::new();

    for (index, action) in actions.actions.iter().enumerate() {
        let SyncAction::Merge { path, .. } = action else {
            continue;
        };
        let current = std::fs::read_to_string(game_dir.join(path)).ok();
        let new = read_zip_override_text(new_zip_path, new_format, path).ok();
        let old = old_zip_path.and_then(|zip| read_zip_override_text(zip, old_format, path).ok());

        match merge_config(path, old.as_deref(), current.as_deref(), new.as_deref()) {
            MergeResult::Merged(content) => merge_updates.push((index, content)),
            MergeResult::Corrupted(reason) => {
                log::warn!("[modpack-engine] Config {} is corrupted: {}", path, reason);
                unsupported_paths.push(path.clone());
            }
            MergeResult::Unsupported => unsupported_paths.push(path.clone()),
        }
    }

    for (index, content) in merge_updates {
        if let Some(SyncAction::Merge { merged_content, .. }) = actions.actions.get_mut(index) {
            *merged_content = content;
        }
    }
    actions.actions.retain(|action| {
        !matches!(action, SyncAction::Merge { path, .. } if unsupported_paths.contains(path))
    });
}

fn resolve_missing_zip_overrides(
    actions: &mut ActionTree,
    game_dir: &Path,
    new_zip_path: &Path,
    new_format: ModpackFormat,
) {
    let mut preserved = 0usize;
    for action in &mut actions.actions {
        let (path, source) = match action {
            SyncAction::Add { path, source, .. } | SyncAction::Update { path, source, .. } => {
                (path.as_str(), source)
            }
            _ => continue,
        };
        let FileSource::ZipOverride { relative_path } = source else {
            continue;
        };
        match read_zip_override_entry(new_zip_path, new_format, relative_path) {
            Ok(_) => continue,
            // Kept on disk below; say why, so a refused read never passes for a missing file.
            Err(error) => {
                log::info!("[modpack-engine] {relative_path} not read from the ZIP: {error:#}")
            }
        }

        let preserved_path = path.to_string();
        if !game_dir.join(&preserved_path).is_file() {
            log::info!(
                "[modpack-engine] {} is absent from both ZIP and disk",
                preserved_path
            );
        }
        *action = SyncAction::Skip {
            path: preserved_path,
            reason: SkipReason::NotInNewVersionZip,
        };
        preserved += 1;
    }
    actions.protected_count += preserved;
}

async fn stage_file(
    app_handle: &tauri::AppHandle,
    source: &FileSource,
    path: &str,
    staging: &StagingDir,
    zip_path: &Path,
    format: ModpackFormat,
) -> Result<(), String> {
    crate::sync::paths::validate_staged_relative_path(path).map_err(|error| error.to_string())?;
    let data = match source {
        FileSource::Modrinth { url, sha1, .. } => {
            if url.is_empty() {
                return Err("Empty Modrinth download URL".to_string());
            }
            download_bytes(url, sha1.as_deref()).await?
        }
        FileSource::CurseForge {
            url,
            project_id,
            file_id,
            sha1,
            ..
        } => {
            let (download_url, expected_hash) = if url.is_empty() {
                let project_id = project_id.map(|id| id.to_string()).unwrap_or_default();
                let version = app_handle
                    .state::<ResourceManager>()
                    .get_version(
                        SourcePlatform::CurseForge,
                        &project_id,
                        &file_id.to_string(),
                    )
                    .await
                    .map_err(|error| format!("Failed to resolve CurseForge URL: {}", error))?;
                let hash = sha1
                    .clone()
                    .or_else(|| (!version.hash.is_empty()).then_some(version.hash.clone()));
                (version.download_url, hash)
            } else {
                (url.clone(), sha1.clone())
            };
            download_bytes(&download_url, expected_hash.as_deref()).await?
        }
        FileSource::ZipOverride { relative_path } => {
            match read_zip_override_entry(zip_path, format, relative_path) {
                Ok(data) => data,
                Err(error) => {
                    log::warn!(
                        "[modpack-engine] Override {} missing during staging: {}",
                        path,
                        error
                    );
                    return Ok(());
                }
            }
        }
    };
    staging
        .write_staged(path, &data)
        .map_err(|error| error.to_string())
}

async fn download_bytes(url: &str, expected_sha1: Option<&str>) -> Result<Vec<u8>, String> {
    let response = piston_lib::artifact_http::get(url.as_ref())
        .await
        .map_err(|error| format!("Download failed: {}", error))?;
    if !response.status().is_success() {
        return Err(format!("Download returned status {}", response.status()));
    }
    let data = response
        .bytes()
        .await
        .map_err(|error| format!("Download read failed: {}", error))?;
    if let Some(expected) = expected_sha1 {
        let actual = crate::utils::hash::calculate_sha1_from_bytes(&data);
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(format!(
                "SHA1 mismatch for download: expected {}, got {}",
                expected, actual
            ));
        }
    }
    Ok(data.to_vec())
}

async fn fetch_target_manifest(
    app_handle: &tauri::AppHandle,
    instance: &Instance,
    target_version_id: &str,
    ctx: &TaskContext,
) -> Result<(ModpackManifest, PathBuf), String> {
    let resource_manager: State<'_, ResourceManager> = app_handle.state();
    let platform = match instance.modpack_platform.as_deref() {
        Some("modrinth") => SourcePlatform::Modrinth,
        _ => SourcePlatform::CurseForge,
    };
    let project_id = instance
        .modpack_id
        .as_deref()
        .ok_or("Instance is not linked to a modpack")?;
    let version = resource_manager
        .get_version(platform, project_id, target_version_id)
        .await
        .map_err(|error| format!("Failed to fetch modpack version info: {}", error))?;

    let modpacks_dir = app_handle
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("modpacks");
    let _ = std::fs::create_dir_all(&modpacks_dir);
    let file_stem = format!("{}-{}", project_id, target_version_id).replace(
        |character: char| !character.is_ascii_alphanumeric() && character != '-',
        "_",
    );
    let zip_path = modpacks_dir.join(format!("{}.zip", file_stem));

    if !zip_path.exists() {
        let url = reqwest::Url::parse(&version.download_url)
            .map_err(|error| format!("Invalid download URL: {}", error))?;
        let response = piston_lib::artifact_http::get(url.as_ref())
            .await
            .map_err(|error| format!("Download failed: {}", error))?;
        if !response.status().is_success() {
            return Err(format!(
                "Failed to download modpack: HTTP {}",
                response.status()
            ));
        }
        // Stream so the activity shows real bytes instead of sitting at "Loading metadata".
        ctx.set_stage("downloading");
        ctx.update_full(10, "Downloading modpack...".to_string(), Some(0), Some(6));
        let total = response.content_length();
        let mut response = response;
        let mut data = Vec::with_capacity(total.unwrap_or(0).min(512 * 1024 * 1024) as usize);
        let mut last_percent = -1;
        // Chunks can be a few KB; publishing each one floods the activity store and the UI.
        let mut last_bytes_report: Option<std::time::Instant> = None;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| format!("Download read failed: {}", error))?
        {
            data.extend_from_slice(&chunk);
            if last_bytes_report
                .is_none_or(|at| at.elapsed() >= std::time::Duration::from_millis(150))
            {
                last_bytes_report = Some(std::time::Instant::now());
                ctx.update_bytes(data.len() as u64, total);
            }
            if let Some(total) = total.filter(|total| *total > 0) {
                let percent = 10 + (data.len() as f64 / total as f64 * 3.0).min(3.0) as i32;
                if percent != last_percent {
                    last_percent = percent;
                    ctx.update_overall_progress(percent);
                }
            }
        }
        ctx.update_bytes(data.len() as u64, total);
        if !version.hash.is_empty() {
            let actual = crate::utils::hash::calculate_sha1_from_bytes(&data);
            if actual.to_lowercase() != version.hash.to_lowercase() {
                return Err(format!(
                    "Modpack ZIP hash mismatch: expected {}, got {}",
                    version.hash, actual
                ));
            }
        }
        std::fs::write(&zip_path, &data)
            .map_err(|error| format!("Failed to write modpack ZIP: {}", error))?;
    }

    let mut manifest = manifest::build_new_manifest(&zip_path, instance.modpack_id.clone())
        .map_err(|error| format!("Failed to parse new modpack manifest: {}", error))?;
    ctx.set_stage("locating_files");
    ctx.update_full(
        13,
        "Looking up modpack files...".to_string(),
        Some(0),
        Some(6),
    );
    let report = |done: usize, total: usize| {
        ctx.update_items(done as u64, Some(total as u64));
        ctx.update_overall_progress(13 + (done * 2 / total.max(1)) as i32);
    };
    enrich_manifest_platform_hashes_with_progress(app_handle, &mut manifest, &report).await;
    Ok((manifest, zip_path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removed_disabled_mod_is_journaled_only_if_unchanged() {
        let temp = tempfile::tempdir().unwrap();
        let game = temp.path();
        std::fs::create_dir(game.join("mods")).unwrap();
        let disabled = game.join("mods/a.jar.disabled");
        std::fs::write(&disabled, b"old").unwrap();
        let mut actions = ActionTree::default();
        actions.add_action(SyncAction::Remove {
            path: "mods/a.jar".into(),
            reason: crate::sync::action_tree::RemoveReason::AuthorRemoved,
            last_hash: Some(crate::sync::hash_util::hash_file_on_disk(&disabled).unwrap()),
        });
        let (removable, skipped) = removable_paths(game, &actions).unwrap();
        assert_eq!(skipped, 0);
        assert!(removable.contains("mods/a.jar.disabled"));
        let snapshot = RollbackSnapshot::capture(
            game,
            rollback_paths(game, &actions, &removable),
            Vec::<RollbackRotation>::new(),
        )
        .unwrap();
        assert!(!disabled.exists());
        snapshot.restore().unwrap();
        assert_eq!(std::fs::read(&disabled).unwrap(), b"old");
        std::fs::write(&disabled, b"user modified").unwrap();
        let (removable, skipped) = removable_paths(game, &actions).unwrap();
        assert_eq!(skipped, 1);
        assert!(removable.is_empty());
    }

    #[test]
    fn replacing_disabled_mod_journals_both_paths_for_commit_and_rollback() {
        for restore in [false, true] {
            let temp = tempfile::tempdir().unwrap();
            let game = temp.path();
            std::fs::create_dir(game.join("mods")).unwrap();
            std::fs::write(game.join("mods/a.jar.disabled"), b"old").unwrap();
            let mut actions = ActionTree::default();
            actions.add_action(SyncAction::Update {
                path: "mods/a.jar".into(),
                source: FileSource::ZipOverride {
                    relative_path: "mods/a.jar".into(),
                },
                old_hash: None,
                new_hash: None,
            });
            let staging = StagingDir::new(game).unwrap();
            staging.write_staged("mods/a.jar", b"new").unwrap();
            let snapshot = RollbackSnapshot::capture(
                game,
                rollback_paths(game, &actions, &HashSet::new()),
                Vec::<RollbackRotation>::new(),
            )
            .unwrap();
            staging.commit().unwrap();
            assert!(!game.join("mods/a.jar.disabled").exists());
            assert_eq!(std::fs::read(game.join("mods/a.jar")).unwrap(), b"new");
            if restore {
                snapshot.restore().unwrap();
                assert!(!game.join("mods/a.jar").exists());
                assert_eq!(
                    std::fs::read(game.join("mods/a.jar.disabled")).unwrap(),
                    b"old"
                );
            } else {
                snapshot.finalize().unwrap();
                assert!(!game.join("mods/a.jar.disabled").exists());
            }
        }
    }

    #[test]
    fn rollback_rotation_maps_world_paths_without_copying_them() {
        let temp = tempfile::tempdir().unwrap();
        let game_dir = temp.path();
        let original = game_dir.join("saves/world");
        let quarantine = game_dir.join("saves/world_user_backup");
        std::fs::create_dir_all(&original).unwrap();
        std::fs::write(original.join("level.dat"), b"user world").unwrap();

        let snapshot = RollbackSnapshot::capture(
            game_dir,
            Vec::<String>::new(),
            [RollbackRotation::new(
                "saves/world".to_string(),
                "saves/world_user_backup".to_string(),
            )],
        )
        .unwrap();
        assert!(quarantine.exists());
        std::fs::create_dir_all(&original).unwrap();
        std::fs::write(original.join("level.dat"), b"pack world").unwrap();
        snapshot.restore().unwrap();

        assert_eq!(
            std::fs::read(original.join("level.dat")).unwrap(),
            b"user world"
        );
        assert!(!quarantine.exists());
    }
}
