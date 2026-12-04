use crate::metadata_cache::MetadataCache;
use crate::tasks::manager::TaskManager;
use crate::tasks::manifest::GenerateManifestTask;
use crate::utils::db_manager::get_app_config_dir;
use diesel::prelude::*;
use tauri::Manager;

pub fn register_and_warm(app: &mut tauri::App) {
    app.manage(MetadataCache::new());

    let app_handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let Ok(config_dir) = get_app_config_dir() else {
            log::warn!("Unable to locate config directory for manifest cache warmup");
            return;
        };
        let cache = piston_lib::game::manifest_cache::ManifestCache::new(
            config_dir.join("data").join("manifests"),
        );

        log::info!("[startup] Warming manifest cache in background...");
        cache.warm_up().await;
        log::info!("[startup] Manifest cache warmup complete");

        match cache.build_piston_metadata().await {
            Ok(metadata) => {
                let Some(memory_cache) = app_handle.try_state::<MetadataCache>() else {
                    log::warn!("MetadataCache unavailable after manifest warmup");
                    return;
                };
                memory_cache.set(&metadata);
                log::info!(
                    "[startup] MetadataCache populated with {} versions",
                    metadata.game_versions.len()
                );
            }
            Err(error) => log::warn!("Failed to build metadata after warmup: {}", error),
        }

        let data_dir = if config_dir.join("data").exists() {
            config_dir.join("data")
        } else {
            config_dir
        };
        match installed_minecraft_versions() {
            Ok(versions) => {
                if let Err(error) = cache.refresh_installed_versions(&data_dir, &versions).await {
                    log::warn!("Failed to refresh installed Minecraft metadata: {error:#}");
                }
            }
            Err(error) => log::warn!("Failed to list installed Minecraft versions: {error:#}"),
        }
    });
}

fn installed_minecraft_versions() -> anyhow::Result<Vec<String>> {
    use crate::schema::instance::dsl::{instance, minecraft_version};
    let mut conn = crate::utils::db::get_vesta_conn()?;
    Ok(instance
        .select(minecraft_version)
        .distinct()
        .load(&mut conn)?)
}

pub fn submit_manifest_generation(app_handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;

        log::info!("[startup] Submitting GenerateManifestTask");
        let task_manager = app_handle.state::<TaskManager>();
        match task_manager
            .submit(Box::new(GenerateManifestTask::new()))
            .await
        {
            Ok(()) => log::info!("[startup] GenerateManifestTask submitted"),
            Err(error) => log::error!("Failed to submit GenerateManifestTask: {}", error),
        }
    });
}
