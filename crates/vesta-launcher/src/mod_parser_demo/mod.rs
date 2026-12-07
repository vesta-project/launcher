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
mod world;

use anyhow::anyhow;
use anyhow_tauri::TAResult as Result;
use content::ContentIndex;
use jar::{Jar, MAX_ENTRY_BYTES};
use meta::ModMeta;
use serde::Serialize;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, Weak};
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

/// A parsed jar: its report, the jar itself (central directory only, no bytes, no open file),
/// and the asset paths of nested jars that carry assets. Nested jars are not kept in memory;
/// lookups that land in one reopen it out of its parent for the duration of the call.
pub struct Indexed {
    pub report: JarReport,
    pub jar: Arc<Jar>,
    pub nested: Vec<NestedAssets>,
}

/// A nested jar's `assets/` paths and how to reach it (entry paths from the top-level jar down).
pub struct NestedAssets {
    pub chain: Vec<String>,
    pub assets: HashSet<String>,
}

impl Indexed {
    /// An asset path this jar or one of its nested jars ships.
    pub fn has_asset(&self, path: &str) -> bool {
        self.jar.contains(path) || self.nested.iter().any(|n| n.assets.contains(path))
    }
}

/// Parsed jars, alive only while an open session holds them: a second window on the same mod
/// (or a reopen while one is still open) reuses the parse; closing the last one frees it.
static INDEXED: LazyLock<Mutex<HashMap<PathBuf, ((std::time::SystemTime, u64), Weak<Indexed>)>>> = LazyLock::new(Default::default);

/// Parses a jar on disk (shared by path, mtime and size while in use).
pub fn index_file(path: &Path) -> anyhow::Result<Arc<Indexed>> {
    let stamp = jar::stamp(path)?;
    if let Some(hit) = INDEXED.lock().ok().and_then(|c| c.get(path).filter(|(s, _)| *s == stamp).and_then(|(_, w)| w.upgrade())) {
        return Ok(hit);
    }
    let jar = Jar::open(path)?;
    let file = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let mut nested = Vec::new();
    let report = index_jar(&jar, file, stamp.1, &[], &mut nested);
    let indexed = Arc::new(Indexed { report, jar, nested });
    if let Ok(mut cache) = INDEXED.lock() {
        cache.retain(|_, (_, w)| w.strong_count() > 0);
        cache.insert(path.to_path_buf(), (stamp, Arc::downgrade(&indexed)));
    }
    Ok(indexed)
}

/// Opens a nested jar by its entry chain, reading each level out of its parent (bytes live
/// only as long as the returned jar).
pub fn open_nested(top: &Arc<Jar>, chain: &[String]) -> anyhow::Result<Arc<Jar>> {
    let mut jar = top.clone();
    for link in chain.iter().take(MAX_NESTING) {
        jar = Arc::new(Jar::from_bytes(jar.read(link, MAX_ENTRY_BYTES)?)?);
    }
    Ok(jar)
}

fn index_jar(jar: &Jar, file: String, size: u64, chain: &[String], keep: &mut Vec<NestedAssets>) -> JarReport {
    let depth = chain.len();
    let started = Instant::now();
    let mut session = jar.reader();
    let metas = meta::read_all(&mut session, &|p| jar.contains(p));
    let ids: Vec<&str> = metas.iter().map(|m| m.id.as_str()).filter(|id| !id.is_empty()).collect();
    let content = content::index(jar, &ids);
    let mut nested = Vec::new();
    if depth < MAX_NESTING {
        for path in nested_paths(jar, &metas, &mut session) {
            let report = match session.read(&path, MAX_ENTRY_BYTES).and_then(Jar::from_bytes) {
                Ok(inner) => {
                    let chain: Vec<String> = chain.iter().cloned().chain(std::iter::once(path.clone())).collect();
                    let assets: HashSet<String> = inner.paths().filter(|p| p.starts_with("assets/")).map(str::to_string).collect();
                    if !assets.is_empty() {
                        keep.push(NestedAssets { chain: chain.clone(), assets });
                    }
                    // The inner jar's bytes are dropped when this arm ends.
                    index_jar(&inner, path.clone(), jar.files.get(&path).map(|f| f.1).unwrap_or(0), &chain, keep)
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
    /// The window that opened it; its sessions close with it.
    window: String,
    /// The jar on disk, for the duplicate check against its folder.
    path: PathBuf,
    indexed: Arc<Indexed>,
    vanilla: Option<Arc<Jar>>,
    minecraft: String,
    /// Vanilla ids for the problems check, built on first use and shared while in use.
    vanilla_world: Mutex<Option<Arc<instance::VanillaWorld>>>,
    /// Every enabled jar's item tags, mod ids and asset namespaces, built on first use.
    instance_world: Mutex<Option<Arc<world::InstanceWorld>>>,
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
        SESSIONS.lock().map_err(|_| anyhow!("poisoned"))?.insert(handle, Arc::new(ModSession { instance_id, window: window_label.clone(), path: path.clone(), indexed, vanilla, minecraft: info.minecraft_version.clone(), vanilla_world: Mutex::new(None), instance_world: Mutex::new(None) }));
        Ok(ModOpened { handle, pack, report, instance: info, disabled: resource.local_path.ends_with(".disabled"), open_millis: started.elapsed().as_millis() as u64 })
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(opened)
}

/// Opens the inspector in its own window (one per mod; a second open focuses it), like the pack
/// viewer. The page reads `window.__VESTA_MOD_VIEWER__`. Closing the window drops its sessions.
#[tauri::command]
pub async fn mod_demo_open_window(app: tauri::AppHandle, instance_id: i32, resource_id: i32, instance_name: String) -> Result<()> {
    dev_only()?;
    let label = format!("page-viewer-mod-{instance_id}-{resource_id}");
    let target = serde_json::json!({ "instanceId": instance_id, "resourceId": resource_id, "instanceName": instance_name });
    if let Some(window) = crate::pack_viewer_demo::open_viewer_window(&app, &label, "Mod", "__VESTA_MOD_VIEWER__", &target)? {
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                close_window(&label);
            }
        });
    }
    Ok(())
}

fn close_window(label: &str) {
    if let Ok(mut sessions) = SESSIONS.lock() {
        sessions.retain(|_, session| session.window != label);
    }
    crate::pack_viewer_demo::close_window_sessions(label);
}

#[tauri::command]
pub fn mod_demo_close(handle: u64) {
    if let Ok(mut sessions) = SESSIONS.lock() {
        sessions.remove(&handle);
    }
}

/// Item icons for recipe cards and the item grid, resolved through item definitions or item
/// models (else the blockstate's first model), their parents and a texture variable, across
/// this jar and the client jar. Same binary
/// layout as the pack viewer's thumbnails: u32 width, u32 height, RGBA; 0x0 = no icon.
#[tauri::command]
pub async fn mod_demo_icons(handle: u64, ids: Vec<String>, max: u32) -> Result<tauri::ipc::Response> {
    let state = session(handle)?;
    let max = max.clamp(16, 128);
    let bytes = tokio::task::spawn_blocking(move || {
        let others = state.instance_world.lock().ok().and_then(|w| w.clone());
        let resolver = instance::Resolver::new(&state.indexed, state.vanilla.clone(), others);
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
        open_nested(&state.indexed.jar, &chain)?.read(&path, jar::MAX_TEXT_BYTES)
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Other enabled jars in this jar's folder that carry one of its mod ids (the loader refuses to
/// start with two). Only jars whose file name mentions the id or name are opened, and only for
/// their metadata, so the folder is never indexed. A renamed copy is missed.
fn duplicates(path: &Path, indexed: &Indexed, loader: &Option<String>) -> Vec<(String, String, Option<String>)> {
    let Some(dir) = path.parent() else { return vec![] };
    let own_file = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let norm = |s: &str| s.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_ascii_lowercase();
    let own = instance::active(&indexed.report.metas, loader);
    let keys: Vec<String> = own.iter().flat_map(|m| [norm(&m.id), m.name.as_deref().map(norm).unwrap_or_default()]).filter(|k| k.len() >= 4).collect();
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let file = entry.file_name().to_string_lossy().to_string();
        if file == own_file || !file.to_ascii_lowercase().ends_with(".jar") || !keys.iter().any(|k| norm(&file).contains(k.as_str())) {
            continue;
        }
        let Ok(jar) = Jar::open(&entry.path()) else { continue };
        let metas = meta::read_all(&mut jar.reader(), &|p| jar.contains(p));
        for other in instance::active(&metas, loader) {
            if own.iter().any(|m| m.id == other.id) {
                out.push((file.clone(), other.id.clone(), other.version.clone()));
            }
        }
    }
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeContext {
    /// Requested item tag -> its items across the instance (nested tags expanded, capped).
    tags: HashMap<String, Vec<String>>,
    /// Mod ids that load in the instance, for recipes that only load with another mod.
    mods: Vec<String>,
    millis: u64,
}

/// What the instance adds around this mod's recipes: tag members from every jar and the mods
/// that load. Building it opens every enabled jar's directory once; it's kept while this mod is
/// open (shared with other open mods of the same instance) and lets icons come from other mods.
#[tauri::command]
pub async fn mod_demo_recipe_context(handle: u64, tags: Vec<String>) -> Result<RecipeContext> {
    let state = session(handle)?;
    let context = tokio::task::spawn_blocking(move || -> anyhow::Result<RecipeContext> {
        let (info, _) = instance_info(state.instance_id)?;
        let dir = state.path.parent().ok_or_else(|| anyhow!("No mods folder"))?;
        let world = {
            let mut slot = state.instance_world.lock().unwrap_or_else(|e| e.into_inner());
            slot.get_or_insert_with(|| world::instance_world(dir, &info.loader, state.vanilla.as_ref())).clone()
        };
        let tags = tags.iter().take(4000).map(|t| (t.clone(), world.members(t, 32))).collect();
        let mut mods: Vec<String> = world.mods.iter().cloned().collect();
        mods.sort();
        Ok(RecipeContext { tags, mods, millis: world.millis })
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(context)
}

/// Per-mod warnings. References to other mods are counted as unverified.
#[tauri::command]
pub async fn mod_demo_warnings(handle: u64) -> Result<instance::Warnings> {
    let state = session(handle)?;
    let warnings = tokio::task::spawn_blocking(move || -> anyhow::Result<instance::Warnings> {
        let (info, _) = instance_info(state.instance_id)?;
        let world = state.vanilla.as_ref().map(|jar| {
            let mut slot = state.vanilla_world.lock().unwrap_or_else(|e| e.into_inner());
            slot.get_or_insert_with(|| instance::vanilla_world(&state.minecraft, jar)).clone()
        });
        let mut warnings = instance::warnings_for(&state.indexed, &info.loader, &info.minecraft_version, world.as_deref());
        for (file, id, version) in duplicates(&state.path, &state.indexed, &info.loader) {
            let version = version.map(|v| format!(" {v}")).unwrap_or_default();
            warnings.push("duplicate-mod", "error", format!("Another copy of {id} is in the mods folder: {file}{version}. The game won't start with both."), None, Some(&file));
        }
        Ok(warnings)
    })
    .await
    .map_err(|error| anyhow!(error))??;
    Ok(warnings)
}
