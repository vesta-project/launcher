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

static SESSIONS: LazyLock<Mutex<HashMap<u64, Arc<OpenPack>>>> = LazyLock::new(Default::default);
static NEXT_SESSION: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOpened {
    session: u64,
    name: String,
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
        let session = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
        SESSIONS.lock().map_err(|_| anyhow!("Pack sessions poisoned"))?.insert(session, Arc::new(pack));
        Ok(PackOpened { session, name: resource.display_name, summary })
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(opened)
}

/// Returns one file's raw bytes (an ArrayBuffer in JS). Only indexed paths are readable.
#[tauri::command]
pub async fn pack_demo_read(session: u64, path: String) -> Result<tauri::ipc::Response> {
    let pack = SESSIONS
        .lock()
        .map_err(|_| anyhow!("Pack sessions poisoned"))?
        .get(&session)
        .cloned()
        .ok_or_else(|| anyhow!("Pack is no longer open"))?;
    let bytes = tokio::task::spawn_blocking(move || pack.read(&path, MAX_FILE_BYTES))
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
