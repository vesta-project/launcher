//! DEMO (VES-241): Tauri commands for the dev-only resource pack viewer.
//! Self-contained: delete this folder and its lines in lib.rs to remove it.

mod check;
mod reader;
mod stack;
pub(crate) use reader::safe_relative; // also used by the mod parser demo (VES-242)

use anyhow::anyhow;
use anyhow_tauri::TAResult as Result;
use reader::{OpenPack, PackEntry, PackSummary, MAX_FILE_BYTES};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Instant;

/// An open pack plus, when found, the instance's client jar as a read-only vanilla base layer
/// (models need vanilla parents and textures to render; the comparison needs its index).
struct Session {
    pack: OpenPack,
    vanilla: Option<OpenPack>,
    /// Entries as sent to the UI (with vanilla flags), kept for the reference check.
    entries: Vec<PackEntry>,
    instance_id: i32,
    path: std::path::PathBuf,
    /// The window that opened it; its sessions close with it.
    window: String,
}

static SESSIONS: LazyLock<Mutex<HashMap<u64, Arc<Session>>>> = LazyLock::new(Default::default);
static NEXT_SESSION: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOpened {
    session: u64,
    name: String,
    /// The instance's Minecraft version.
    minecraft_version: Option<String>,
    /// Version id whose client jar backs vanilla lookups, if it is installed.
    vanilla_version: Option<String>,
    /// Server-side time to open the pack and the jar, for the perf notes.
    open_millis: u64,
    #[serde(flatten)]
    summary: PackSummary,
}

/// Opens an instance's installed resource pack read-only. Dev builds only.
#[tauri::command]
pub async fn pack_demo_open(window: tauri::WebviewWindow, instance_id: i32, resource_id: i32) -> Result<PackOpened> {
    let window = window.label().to_string();
    if !cfg!(debug_assertions) {
        return Err(anyhow!("The resource pack viewer demo is only available in dev builds").into());
    }
    let opened = tokio::task::spawn_blocking(move || -> anyhow::Result<PackOpened> {
        let resource = crate::resources::ledger::get_resource(instance_id, resource_id)?;
        if !resource.resource_type.eq_ignore_ascii_case("resourcepack") {
            anyhow::bail!("Not a resource pack");
        }
        let minecraft_version = crate::commands::instances::get_instance(instance_id).ok().map(|i| i.minecraft_version);
        open_session(std::path::Path::new(&resource.local_path), resource.display_name, minecraft_version, instance_id, window)
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(opened)
}

/// Opens any zip or folder as a viewer session, with the instance's client jar as the vanilla
/// layer. Also used by the mod parser demo (VES-242) to browse a mod jar's assets.
pub(crate) fn open_session(path: &std::path::Path, name: String, minecraft_version: Option<String>, instance_id: i32, window: String) -> anyhow::Result<PackOpened> {
        let started = Instant::now();
        let (pack, mut summary) = OpenPack::open(path)?;
        let vanilla = minecraft_version
            .as_deref()
            .and_then(vanilla_jar)
            .and_then(|(version, jar)| OpenPack::open(&jar).ok().map(|(open, _)| (version, open)));
        if let Some((_, jar)) = &vanilla {
            compare_with_vanilla(&mut summary.entries, jar);
        }
        let vanilla_version = vanilla.as_ref().map(|(version, _)| version.clone());
        let session = NEXT_SESSION.fetch_add(1, Ordering::Relaxed);
        let state = Session { pack, vanilla: vanilla.map(|(_, open)| open), entries: summary.entries.clone(), instance_id, path: path.to_path_buf(), window };
        SESSIONS.lock().map_err(|_| anyhow!("Pack sessions poisoned"))?.insert(session, Arc::new(state));
        let open_millis = started.elapsed().as_millis() as u64;
        Ok(PackOpened { session, name, minecraft_version, vanilla_version, open_millis, summary })
}

/// Flags each `assets/` file as identical to, overriding, or absent from the client jar.
/// Zip CRCs make "identical" free; folder packs have no CRC, so a same-size file there counts
/// as an override.
fn compare_with_vanilla(entries: &mut [PackEntry], jar: &OpenPack) {
    for entry in entries {
        let inner = entry.inner();
        if !inner.starts_with("assets/") {
            continue;
        }
        entry.vanilla = Some(match jar.stat(inner) {
            None => "new",
            Some((size, crc)) if size == entry.size && crc.is_some() && crc == entry.crc => "same",
            Some(_) => "changed",
        });
    }
}

/// `<profile>/data/versions/<mc>/<mc>.jar` for the instance, when it exists.
pub(crate) fn vanilla_jar(version: &str) -> Option<(String, std::path::PathBuf)> {
    let versions = crate::utils::db_manager::get_app_config_dir().ok()?.join("data").join("versions");
    let jar = versions.join(version).join(format!("{version}.jar"));
    if jar.is_file() {
        return Some((version.to_string(), jar));
    }
    // Loader installs (e.g. fabric-loader-0.20.1-1.21.1) keep a copy of the client jar under their own id.
    std::fs::read_dir(&versions).ok()?.flatten().find_map(|entry| {
        let id = entry.file_name().to_string_lossy().to_string();
        let jar = entry.path().join(format!("{id}.jar"));
        (id.ends_with(&format!("-{version}")) && jar.is_file()).then_some((id, jar))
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

/// Grid thumbnails for many textures in one call. For each path, in order: u32 width,
/// u32 height (little endian), then width*height RGBA bytes; 0x0 when it could not be decoded.
/// Animated strips keep their first square frame; anything larger than `max` is scaled down
/// by an integer factor (nearest neighbour, so pixel art stays crisp).
#[tauri::command]
pub async fn pack_demo_thumbs(session: u64, paths: Vec<String>, max: u32) -> Result<tauri::ipc::Response> {
    let state = self::session(session)?;
    let max = max.clamp(16, 512);
    let bytes = tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        for path in paths.iter().take(256) {
            match thumbnail(&state.pack, path, max) {
                Ok((width, height, rgba)) => {
                    out.extend(width.to_le_bytes());
                    out.extend(height.to_le_bytes());
                    out.extend(rgba);
                }
                Err(_) => out.extend([0u8; 8]),
            }
        }
        out
    })
    .await
    .map_err(|error| anyhow!(error))?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn thumbnail(pack: &OpenPack, path: &str, max: u32) -> anyhow::Result<(u32, u32, Vec<u8>)> {
    let bytes = pack.read(path, MAX_FILE_BYTES)?;
    let mut image = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)?.to_rgba8();
    if pack.contains(&format!("{path}.mcmeta")) && image.height() > image.width() {
        let side = image.width();
        image = image::imageops::crop_imm(&image, 0, 0, side, side).to_image();
    }
    let (width, height) = image.dimensions();
    let largest = width.max(height);
    if largest > max {
        let factor = largest.div_ceil(max);
        let (w, h) = ((width / factor).max(1), (height / factor).max(1));
        image = image::imageops::resize(&image, w, h, image::imageops::FilterType::Nearest);
    }
    let (width, height) = image.dimensions();
    Ok((width, height, image.into_raw()))
}

/// Model, blockstate and item definition references that resolve nowhere (overview warnings).
#[tauri::command]
pub async fn pack_demo_check(session: u64) -> Result<check::RefReport> {
    let state = self::session(session)?;
    let report = tokio::task::spawn_blocking(move || check::check(&state.pack, &state.entries, state.vanilla.as_ref()))
        .await
        .map_err(|error| anyhow!(error))?;
    Ok(report)
}

/// The instance's enabled resource pack stack (options.txt order) and what each layer wins.
#[tauri::command]
pub async fn pack_demo_stack(session: u64) -> Result<stack::StackReport> {
    let state = self::session(session)?;
    let report = tokio::task::spawn_blocking(move || -> anyhow::Result<stack::StackReport> {
        let instance = crate::commands::instances::get_instance(state.instance_id).map_err(|e| anyhow!(e))?;
        let game_dir = crate::commands::game_options::directory(&instance).map_err(|e| anyhow!(e))?;
        Ok(stack::stack(&game_dir, &state.path, state.vanilla.as_ref()))
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(report)
}

#[tauri::command]
pub fn pack_demo_close(session: u64) {
    if let Ok(mut sessions) = SESSIONS.lock() {
        sessions.remove(&session);
    }
}

/// Opens the viewer in its own window (one per pack; a second open focuses it). The page reads
/// `window.__VESTA_PACK_VIEWER__` and renders only the viewer. `page-viewer-` labels get the
/// mini-window capabilities and are skipped by the window-state plugin.
#[tauri::command]
pub async fn pack_demo_open_window(
    app: tauri::AppHandle,
    instance_id: i32,
    resource_id: i32,
    instance_name: String,
) -> Result<()> {
    if !cfg!(debug_assertions) {
        return Err(anyhow!("The resource pack viewer demo is only available in dev builds").into());
    }
    let label = format!("page-viewer-pack-{instance_id}-{resource_id}");
    let target = serde_json::json!({ "instanceId": instance_id, "resourceId": resource_id, "instanceName": instance_name });
    if let Some(window) = open_viewer_window(&app, &label, "Resource pack", "__VESTA_PACK_VIEWER__", &target)? {
        // A closed window can't run its page's cleanup, so its sessions are dropped here.
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Ok(mut sessions) = SESSIONS.lock() {
                    sessions.retain(|_, session| session.window != label);
                }
            }
        });
    }
    Ok(())
}

/// Drops every pack session opened by a window (it closed). Used by the mod inspector (VES-242).
pub(crate) fn close_window_sessions(label: &str) {
    if let Ok(mut sessions) = SESSIONS.lock() {
        sessions.retain(|_, session| session.window != label);
    }
}

/// Builds a hidden, undecorated viewer window whose page reads `window[global]` as its target,
/// or focuses the one already open with that label (then returns None). Shared with the mod
/// inspector (VES-242).
pub(crate) fn open_viewer_window(app: &tauri::AppHandle, label: &str, title: &str, global: &str, target: &serde_json::Value) -> anyhow::Result<Option<tauri::WebviewWindow>> {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        window.show()?;
        window.set_focus()?;
        return Ok(None);
    }
    let os = if cfg!(target_os = "macos") { "macos" } else if cfg!(target_os = "windows") { "windows" } else { "linux" };
    let config = crate::utils::config::get_app_config().unwrap_or_default();
    let appearance = crate::commands::author_themes::startup_appearance().ok();
    let bootstrap = serde_json::json!({ "os": os, "config": config, "appearance": appearance });
    let script = format!("window.__VESTA_OS__ = {}; window.__VESTA_BOOTSTRAP__ = {}; window.{global} = {};", serde_json::to_string(os)?, bootstrap, target);
    let builder = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App("index.html".into()))
        .initialization_script(&script)
        .title(title)
        .inner_size(1180_f64, 780_f64)
        .min_inner_size(640_f64, 480_f64)
        .disable_drag_drop_handler()
        .visible(false)
        .decorations(false);
    #[cfg(not(target_os = "windows"))]
    let builder = builder.background_color(tauri::webview::Color(20, 20, 20, 255));
    #[cfg(target_os = "macos")]
    let builder = builder.decorations(true).hidden_title(true).title_bar_style(tauri::TitleBarStyle::Overlay);
    Ok(Some(builder.build()?))
}
