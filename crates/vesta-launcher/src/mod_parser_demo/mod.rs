//! DEMO (VES-242): dev-only mod content parser. Reads a mod jar's metadata (every loader
//! format), nested jars, and what it adds under assets/ and data/; scans a whole instance for
//! totals, collisions and warnings. Read-only. Self-contained: delete this folder and its
//! lines in lib.rs to remove it. Assets are browsed through the pack viewer demo's sessions.

mod content;
mod instance;
mod jar;
mod meta;
mod toml_lite;
mod versions;

use anyhow::anyhow;
use anyhow_tauri::TAResult as Result;
use content::ContentIndex;
use jar::{Jar, MAX_ENTRY_BYTES};
use meta::ModMeta;
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Instant;

/// How deep jar-in-jar is followed (Fabric API: mod -> fabric-api -> modules).
const MAX_NESTING: usize = 3;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JarReport {
    /// File name for a top-level jar, path inside the parent for a nested one.
    pub file: String,
    pub size: u64,
    pub metas: Vec<ModMeta>,
    pub nested: Vec<JarReport>,
    pub content: ContentIndex,
    pub error: Option<String>,
    pub millis: u64,
}

/// A parsed jar plus the jars whose assets it carries (itself first, then nested jars that
/// have assets/ or data/), for icon and reference lookups.
pub struct Indexed {
    pub report: JarReport,
    pub jars: Vec<Arc<Jar>>,
}

static INDEXED: LazyLock<Mutex<HashMap<PathBuf, ((std::time::SystemTime, u64), Arc<Indexed>)>>> = LazyLock::new(Default::default);

/// Parses a jar on disk (cached by path, mtime and size).
pub fn index_file(path: &Path) -> anyhow::Result<Arc<Indexed>> {
    let stamp = jar::stamp(path)?;
    if let Some((_, hit)) = INDEXED.lock().ok().and_then(|c| c.get(path).filter(|(s, _)| *s == stamp).cloned()) {
        return Ok(hit);
    }
    let jar = Jar::open(path)?;
    let file = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let mut jars = vec![jar.clone()];
    let report = index_jar(&jar, file, stamp.1, 0, &mut jars);
    let indexed = Arc::new(Indexed { report, jars });
    if let Ok(mut cache) = INDEXED.lock() {
        cache.insert(path.to_path_buf(), (stamp, indexed.clone()));
    }
    Ok(indexed)
}

fn index_jar(jar: &Arc<Jar>, file: String, size: u64, depth: usize, keep: &mut Vec<Arc<Jar>>) -> JarReport {
    let started = Instant::now();
    let mut session = jar.reader();
    let metas = meta::read_all(&mut session, &|p| jar.contains(p));
    let content = content::index(jar);
    let mut nested = Vec::new();
    if depth < MAX_NESTING {
        for path in nested_paths(jar, &metas, &mut session) {
            let report = match session.read(&path, MAX_ENTRY_BYTES).and_then(Jar::from_bytes) {
                Ok(inner) => {
                    let inner = Arc::new(inner);
                    let has_content = inner.paths().any(|p| p.starts_with("assets/") || p.starts_with("data/"));
                    if has_content {
                        keep.push(inner.clone());
                    }
                    index_jar(&inner, path.clone(), jar.files.get(&path).map(|f| f.1).unwrap_or(0), depth + 1, keep)
                }
                Err(error) => JarReport { file: path.clone(), size: 0, metas: vec![], nested: vec![], content: ContentIndex::default(), error: Some(format!("{error:#}")), millis: 0 },
            };
            nested.push(report);
        }
    }
    let error = (metas.is_empty() && !jar.paths().any(|p| p.ends_with(".class"))).then(|| "No mod metadata and no classes: probably not a mod".to_string());
    JarReport { file, size, metas, nested, content, error, millis: started.elapsed().as_millis() as u64 }
}

/// Jar-in-jar from Fabric/Quilt `jars`, Forge/NeoForge `META-INF/jarjar/metadata.json`, and
/// any jar under META-INF/jars or META-INF/jarjar that neither lists.
fn nested_paths(jar: &Jar, metas: &[ModMeta], session: &mut jar::JarSession) -> Vec<String> {
    let mut out = BTreeSet::new();
    for meta in metas {
        out.extend(meta.jars.iter().map(|j| j.trim_start_matches('/').to_string()));
    }
    if jar.contains("META-INF/jarjar/metadata.json") {
        if let Ok(json) = session.json("META-INF/jarjar/metadata.json") {
            for entry in json.get("jars").and_then(|j| j.as_array()).into_iter().flatten() {
                if let Some(path) = entry.get("path").and_then(|p| p.as_str()) {
                    out.insert(path.trim_start_matches('/').to_string());
                }
            }
        }
    }
    out.extend(jar.paths().filter(|p| (p.starts_with("META-INF/jars/") || p.starts_with("META-INF/jarjar/")) && p.ends_with(".jar")).map(str::to_string));
    out.into_iter().filter(|p| jar.contains(p)).collect()
}

// ---- Sessions: one per open viewer ----

struct ModSession {
    instance_id: i32,
    indexed: Arc<Indexed>,
    vanilla: Option<Arc<Jar>>,
}

static SESSIONS: LazyLock<Mutex<HashMap<u64, Arc<ModSession>>>> = LazyLock::new(Default::default);
static NEXT: AtomicU64 = AtomicU64::new(1);

fn session(id: u64) -> anyhow::Result<Arc<ModSession>> {
    SESSIONS.lock().map_err(|_| anyhow!("poisoned"))?.get(&id).cloned().ok_or_else(|| anyhow!("Mod is no longer open"))
}

fn dev_only() -> anyhow::Result<()> {
    if cfg!(debug_assertions) { Ok(()) } else { Err(anyhow!("The mod parser demo is only available in dev builds")) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceInfo {
    id: i32,
    name: String,
    minecraft_version: String,
    loader: Option<String>,
    loader_version: Option<String>,
}

fn instance_info(instance_id: i32) -> anyhow::Result<(InstanceInfo, Option<PathBuf>)> {
    let instance = crate::commands::instances::get_instance(instance_id).map_err(|e| anyhow!(e))?;
    let dir = instance.game_directory.clone().map(PathBuf::from);
    Ok((
        InstanceInfo { id: instance.id, name: instance.name, minecraft_version: instance.minecraft_version, loader: instance.modloader.map(|l| l.to_ascii_lowercase()), loader_version: instance.modloader_version },
        dir,
    ))
}

/// The instance's client jar (a loader install's copy counts), parsed.
fn vanilla_for(version: &str) -> Option<Arc<Jar>> {
    let (_, path) = crate::pack_viewer_demo::vanilla_jar(version)?;
    Jar::open(&path).ok()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModOpened {
    handle: u64,
    /// The jar as a pack viewer session, for textures, models and the 3D preview.
    pack: crate::pack_viewer_demo::PackOpened,
    report: JarReport,
    instance: InstanceInfo,
    /// The jar is disabled in the instance (`.disabled`).
    disabled: bool,
    open_millis: u64,
}

#[tauri::command]
pub async fn mod_demo_open(window: tauri::WebviewWindow, instance_id: i32, resource_id: i32) -> Result<ModOpened> {
    dev_only()?;
    let window_label = window.label().to_string();
    let opened = tokio::task::spawn_blocking(move || -> anyhow::Result<ModOpened> {
        let started = Instant::now();
        let resource = crate::resources::ledger::get_resource(instance_id, resource_id)?;
        if !resource.resource_type.eq_ignore_ascii_case("mod") {
            anyhow::bail!("Not a mod");
        }
        let path = PathBuf::from(&resource.local_path);
        let (info, _) = instance_info(instance_id)?;
        let indexed = index_file(&path)?;
        let pack = crate::pack_viewer_demo::open_session(&path, resource.display_name.clone(), Some(info.minecraft_version.clone()), instance_id, window_label.clone())?;
        let vanilla = vanilla_for(&info.minecraft_version);
        let handle = NEXT.fetch_add(1, Ordering::Relaxed);
        let report = indexed.report.clone();
        SESSIONS.lock().map_err(|_| anyhow!("poisoned"))?.insert(handle, Arc::new(ModSession { instance_id, indexed, vanilla }));
        Ok(ModOpened { handle, pack, report, instance: info, disabled: resource.local_path.ends_with(".disabled"), open_millis: started.elapsed().as_millis() as u64 })
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(opened)
}

#[tauri::command]
pub fn mod_demo_close(handle: u64) {
    if let Ok(mut sessions) = SESSIONS.lock() {
        sessions.remove(&handle);
    }
}

/// Item icons for recipe cards and the item grid, resolved through item definitions or item
/// models (else the blockstate's first model), their parents and a texture variable, across
/// this jar, the client jar and (once the instance is indexed) the other mods. Same binary
/// layout as the pack viewer's thumbnails: u32 width, u32 height, RGBA; 0x0 = no icon.
#[tauri::command]
pub async fn mod_demo_icons(handle: u64, ids: Vec<String>, max: u32) -> Result<tauri::ipc::Response> {
    let state = session(handle)?;
    let max = max.clamp(16, 128);
    let bytes = tokio::task::spawn_blocking(move || {
        let resolver = instance::Resolver::new(&state.indexed.jars, state.vanilla.clone(), instance::cached_world(state.instance_id));
        let mut out = Vec::new();
        for id in ids.iter().take(256) {
            match resolver.icon(id).and_then(|(jar, path)| thumbnail(&jar, &path, max).ok()) {
                Some((w, h, rgba)) => {
                    out.extend(w.to_le_bytes());
                    out.extend(h.to_le_bytes());
                    out.extend(rgba);
                }
                None => out.extend([0u8; 8]),
            }
        }
        out
    })
    .await
    .map_err(|error| anyhow!(error))?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn thumbnail(jar: &Jar, path: &str, max: u32) -> anyhow::Result<(u32, u32, Vec<u8>)> {
    let bytes = jar.read(path, 8 * 1024 * 1024)?;
    let mut image = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)?.to_rgba8();
    // Animated strips: first square frame.
    if image.height() > image.width() && image.height() % image.width() == 0 {
        let side = image.width();
        image = image::imageops::crop_imm(&image, 0, 0, side, side).to_image();
    }
    let (w, h) = image.dimensions();
    if w.max(h) > max {
        let factor = w.max(h).div_ceil(max);
        image = image::imageops::resize(&image, (w / factor).max(1), (h / factor).max(1), image::imageops::FilterType::Nearest);
    }
    let (w, h) = image.dimensions();
    Ok((w, h, image.into_raw()))
}

/// Reads a file from a nested jar (by its path chain) for the raw view. Top-level files go
/// through the pack session instead.
#[tauri::command]
pub async fn mod_demo_read_nested(handle: u64, chain: Vec<String>, path: String) -> Result<tauri::ipc::Response> {
    let state = session(handle)?;
    let bytes = tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<u8>> {
        let mut jar = state.indexed.jars[0].clone();
        for link in chain.iter().take(MAX_NESTING) {
            jar = Arc::new(Jar::from_bytes(jar.read(link, MAX_ENTRY_BYTES)?)?);
        }
        jar.read(&path, jar::MAX_TEXT_BYTES)
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Per-mod warnings. Uses the instance index when it has been built; otherwise references
/// to other mods are counted as unverified.
#[tauri::command]
pub async fn mod_demo_warnings(handle: u64) -> Result<instance::Warnings> {
    let state = session(handle)?;
    let warnings = tokio::task::spawn_blocking(move || -> anyhow::Result<instance::Warnings> {
        let (info, _) = instance_info(state.instance_id)?;
        let world = instance::cached_world(state.instance_id);
        Ok(instance::warnings_for(&state.indexed, &info.loader, &info.minecraft_version, state.vanilla.as_ref(), world.as_deref()))
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(warnings)
}

// ---- Instance-wide ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceJar {
    file: String,
    size: u64,
    enabled: bool,
    /// Already parsed (in the in-memory cache, unchanged on disk).
    cached: bool,
}

fn mods_dir(instance_id: i32) -> anyhow::Result<PathBuf> {
    let (_, dir) = instance_info(instance_id)?;
    Ok(dir.ok_or_else(|| anyhow!("Instance has no game directory"))?.join("mods"))
}

/// Jars in the instance's mods folder (top level, `.jar` and `.jar.disabled`).
#[tauri::command]
pub async fn mod_demo_instance_list(instance_id: i32) -> Result<Vec<InstanceJar>> {
    dev_only()?;
    let list = tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<InstanceJar>> {
        let dir = mods_dir(instance_id)?;
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&dir)?.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let lower = name.to_ascii_lowercase();
            if !(lower.ends_with(".jar") || lower.ends_with(".jar.disabled")) || !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                continue;
            }
            let path = entry.path();
            let stamp = jar::stamp(&path).ok();
            let cached = INDEXED.lock().ok().is_some_and(|c| c.get(&path).is_some_and(|(s, _)| Some(*s) == stamp));
            out.push(InstanceJar { size: stamp.map(|s| s.1).unwrap_or(0), enabled: lower.ends_with(".jar"), file: name, cached });
        }
        out.sort_by(|a, b| a.file.to_ascii_lowercase().cmp(&b.file.to_ascii_lowercase()));
        Ok(out)
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(list)
}

/// Parses a batch of the instance's jars (in parallel) into the cache. The UI calls this in
/// small batches so it can show progress and stay responsive.
#[tauri::command]
pub async fn mod_demo_instance_index(instance_id: i32, files: Vec<String>) -> Result<instance::BatchResult> {
    dev_only()?;
    let result = tokio::task::spawn_blocking(move || -> anyhow::Result<instance::BatchResult> {
        use rayon::prelude::*;
        let started = Instant::now();
        let dir = mods_dir(instance_id)?;
        let errors: Vec<(String, String)> = files
            .par_iter()
            .filter_map(|file| {
                // File names only: nothing outside the mods folder can be opened.
                if file.contains(['/', '\\']) || file.contains("..") {
                    return Some((file.clone(), "Refused file name".into()));
                }
                index_file(&dir.join(file)).err().map(|e| (file.clone(), format!("{e:#}")))
            })
            .collect();
        Ok(instance::BatchResult { indexed: files.len(), errors, millis: started.elapsed().as_millis() as u64 })
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(result)
}

/// The whole-instance report, from the cache (jars not indexed yet are parsed now).
#[tauri::command]
pub async fn mod_demo_instance_report(instance_id: i32) -> Result<instance::InstanceReport> {
    dev_only()?;
    let report = tokio::task::spawn_blocking(move || -> anyhow::Result<instance::InstanceReport> {
        let (info, _) = instance_info(instance_id)?;
        let dir = mods_dir(instance_id)?;
        instance::report(instance_id, &dir, &info.loader, &info.minecraft_version)
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(report)
}
