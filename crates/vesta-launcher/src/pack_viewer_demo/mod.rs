//! DEMO (VES-241): Tauri commands for the dev-only resource pack viewer.
//! Self-contained: delete this folder and its three lines in lib.rs to remove it.

mod reader;

use anyhow::anyhow;
use anyhow_tauri::TAResult as Result;
use reader::{OpenPack, PackSummary, MAX_FILE_BYTES};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

/// An open pack plus, when found, the instance's client jar as a read-only vanilla base layer
/// (models need vanilla parents and textures to render).
struct Session {
    pack: OpenPack,
    vanilla: Option<OpenPack>,
}

static SESSIONS: LazyLock<Mutex<HashMap<u64, Arc<Session>>>> = LazyLock::new(Default::default);
static NEXT_SESSION: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOpened {
    session: u64,
    name: String,
    /// Minecraft version whose client jar backs vanilla lookups, if it is installed.
    vanilla_version: Option<String>,
    #[serde(flatten)]
    summary: PackSummary,
}

/// Opens an instance's installed resource pack read-only. Dev builds only.
#[tauri::command]
pub async fn pack_demo_open(instance_id: i32, resource_id: i32) -> Result<PackOpened> {
    if !cfg!(debug_assertions) {
        return Err(anyhow!("The resource pack viewer demo is only available in dev builds").into());
    }
    let opened = tokio::task::spawn_blocking(move || -> anyhow::Result<PackOpened> {
        let resource = crate::resources::ledger::get_resource(instance_id, resource_id)?;
        if !resource.resource_type.eq_ignore_ascii_case("resourcepack") {
            anyhow::bail!("Not a resource pack");
        }
        let (pack, summary) = OpenPack::open(std::path::Path::new(&resource.local_path))?;
        let vanilla = vanilla_jar(instance_id).and_then(|(version, jar)| OpenPack::open(&jar).ok().map(|(open, _)| (version, open)));
        let vanilla_version = vanilla.as_ref().map(|(version, _)| version.clone());
        let session = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
        let state = Session { pack, vanilla: vanilla.map(|(_, open)| open) };
        SESSIONS.lock().map_err(|_| anyhow!("Pack sessions poisoned"))?.insert(session, Arc::new(state));
        Ok(PackOpened { session, name: resource.display_name, vanilla_version, summary })
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(opened)
}

/// `<profile>/data/versions/<mc>/<mc>.jar` for the instance, when it exists.
fn vanilla_jar(instance_id: i32) -> Option<(String, std::path::PathBuf)> {
    let version = crate::commands::instances::get_instance(instance_id).ok()?.minecraft_version;
    let versions = crate::utils::db_manager::get_app_config_dir().ok()?.join("data").join("versions");
    let jar = versions.join(&version).join(format!("{version}.jar"));
    if jar.is_file() {
        return Some((version, jar));
    }
    // Loader installs (e.g. fabric-loader-0.20.1-1.21.1) keep a copy of the client jar under their own id.
    std::fs::read_dir(&versions).ok()?.flatten().find_map(|entry| {
        let id = entry.file_name().to_string_lossy().to_string();
        let jar = entry.path().join(format!("{id}.jar"));
        (id.ends_with(&format!("-{version}")) && jar.is_file()).then(|| (id, jar))
    })
}

fn session(id: u64) -> anyhow::Result<Arc<Session>> {
    SESSIONS.lock().map_err(|_| anyhow!("Pack sessions poisoned"))?.get(&id).cloned().ok_or_else(|| anyhow!("Pack is no longer open"))
}

/// Returns one file's raw bytes (an ArrayBuffer in JS). Only indexed paths are readable.
/// `vanilla: true` reads from the client jar instead, limited to `assets/`.
#[tauri::command]
pub async fn pack_demo_read(session: u64, path: String, vanilla: Option<bool>) -> Result<tauri::ipc::Response> {
    let state = self::session(session)?;
    let bytes = tokio::task::spawn_blocking(move || {
        if vanilla.unwrap_or(false) {
            if !path.starts_with("assets/") {
                anyhow::bail!("Only vanilla assets are readable");
            }
            state.vanilla.as_ref().ok_or_else(|| anyhow!("No client jar for this instance"))?.read(&path, MAX_FILE_BYTES)
        } else {
            state.pack.read(&path, MAX_FILE_BYTES)
        }
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn pack_demo_close(session: u64) {
    if let Ok(mut sessions) = SESSIONS.lock() {
        sessions.remove(&session);
    }
}
