//! DEMO (VES-241): read-only resource pack reader. Opens a zip or folder, parses
//! `pack.mcmeta` leniently across every format generation, indexes files and
//! reads single files on demand. Nothing here writes to disk.

use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Instant, SystemTime};

/// Largest single file the viewer will hand to the UI.
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// `pack.mcmeta` larger than this is treated as malformed.
pub const MAX_MCMETA_BYTES: u64 = 1024 * 1024;
/// Packs with more entries than this are cut off (and flagged) rather than indexed fully.
pub const MAX_ENTRIES: usize = 200_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackEntry {
    /// Pack-relative path with `/` separators (overlay prefix included).
    pub path: String,
    pub size: u64,
    pub category: &'static str,
    pub namespace: Option<String>,
    /// Overlay directory this file lives in, when it is inside one.
    pub overlay: Option<String>,
    /// Compared with the instance's client jar: "same", "changed" (overrides vanilla) or "new".
    /// None when there is no jar or the file is outside `assets/`.
    pub vanilla: Option<&'static str>,
    /// CRC-32 from the zip directory (zip packs only), for the vanilla comparison.
    #[serde(skip)]
    pub crc: Option<u32>,
}

impl PackEntry {
    /// Path with the overlay folder stripped: where the game would look for it.
    pub fn inner(&self) -> &str {
        match &self.overlay {
            Some(dir) => &self.path[dir.len() + 1..],
            None => &self.path,
        }
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PackFormat {
    /// `pack.pack_format`, as written (int, or "major.minor").
    pub pack_format: Option<String>,
    /// `pack.min_format` / `pack.max_format` (25w31a+), as written.
    pub min_format: Option<String>,
    pub max_format: Option<String>,
    /// `pack.supported_formats` (1.20.2+), normalised to "a" or "a-b".
    pub supported_formats: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOverlay {
    pub directory: String,
    pub formats: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSummary {
    /// "zip" or "folder".
    pub source: &'static str,
    /// Plain text (text components flattened; `§` codes kept for the UI).
    pub description: Option<String>,
    pub format: PackFormat,
    pub overlays: Vec<PackOverlay>,
    /// Pre-1.6 texture pack (pack.txt, no pack.mcmeta).
    pub legacy_texture_pack: bool,
    /// Set when pack.mcmeta is missing or malformed. Files still browse.
    pub mcmeta_error: Option<String>,
    pub warnings: Vec<String>,
    pub has_icon: bool,
    /// The index came from the in-memory cache (same path, mtime and size).
    pub cached: bool,
    pub entries: Vec<PackEntry>,
}

/// A file handle that opens on first use, and a fresh (closed) one per clone. A cached
/// `ZipArchive<LazyFile>` keeps the parsed central directory (shared by `Clone` through an Arc)
/// without holding the pack file open between viewer sessions.
struct LazyFile {
    path: Arc<PathBuf>,
    file: Option<File>,
}

impl Clone for LazyFile {
    fn clone(&self) -> Self {
        LazyFile { path: self.path.clone(), file: None }
    }
}

impl LazyFile {
    fn file(&mut self) -> std::io::Result<&mut File> {
        if self.file.is_none() {
            self.file = Some(File::open(self.path.as_ref())?);
        }
        Ok(self.file.as_mut().expect("opened above"))
    }
}

impl Read for LazyFile {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.file()?.read(buf)
    }
}

impl Seek for LazyFile {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        self.file()?.seek(pos)
    }
}

enum Source {
    /// The reader is the only handle that touches the file; lookups go through `index`.
    Zip(Mutex<zip::ZipArchive<LazyFile>>, Arc<ZipIndex>),
    /// Path -> size.
    Folder(PathBuf, HashMap<String, u64>),
}

/// Lookups answered from the zip's own central directory, which the archive keeps anyway,
/// instead of separate copies of every name. Shared by the cache and every open session.
struct ZipIndex {
    /// Metadata only: never read through, so its file is never opened.
    archive: zip::ZipArchive<LazyFile>,
    /// Entries indexed (the rest are past MAX_ENTRIES).
    scanned: usize,
    /// Safe paths whose zip name is spelled differently (backslashes, `./`, CP437) -> index.
    renamed: HashMap<Box<str>, usize>,
}

impl ZipIndex {
    fn new(archive: zip::ZipArchive<LazyFile>) -> Self {
        let scanned = archive.len().min(MAX_ENTRIES);
        let mut renamed = HashMap::new();
        for index in 0..scanned {
            let Ok(entry) = archive.by_index_data(index) else { continue };
            if entry.is_dir() {
                continue;
            }
            let Ok(name) = entry.name() else { continue };
            if let Some(safe) = safe_relative(&name).filter(|safe| safe.as_bytes() != entry.name_raw()) {
                renamed.insert(safe.into_boxed_str(), index);
            }
        }
        renamed.shrink_to_fit();
        ZipIndex { archive, scanned, renamed }
    }

    /// Index of the file at a pack path. Entries that would escape the pack, folders and
    /// entries past the cut-off are not found, so they can never be read.
    fn lookup(&self, path: &str) -> Option<usize> {
        if let Some(&index) = self.renamed.get(path) {
            return Some(index);
        }
        let index = self.archive.index_for_name_raw(path.as_bytes())?;
        let file = self.archive.by_index_data(index).ok()?;
        (index < self.scanned && is_plain(path) && !file.is_dir()).then_some(index)
    }

    /// (path, size, CRC-32) of every indexed file, in zip order.
    fn listing(&self) -> Vec<(String, u64, Option<u32>)> {
        (0..self.scanned)
            .filter_map(|index| {
                let entry = self.archive.by_index_data(index).ok()?;
                if entry.is_dir() {
                    return None;
                }
                let path = safe_relative(&entry.name().ok()?)?;
                Some((path, entry.size(), Some(entry.crc32())))
            })
            .collect()
    }
}

pub struct OpenPack {
    source: Source,
    /// Key of this zip in ZIP_CACHE (folders are never cached).
    key: Option<PathBuf>,
}

/// Parsed zip directories (packs and client jars) keyed by path and checked against mtime and
/// size, so a jar or pack that is already open elsewhere is not parsed twice. In memory only;
/// holds no file handles, and nothing beyond what the open sessions share.
struct CachedZip {
    stamp: (SystemTime, u64),
    index: Arc<ZipIndex>,
    used: Instant,
}
const ZIP_CACHE_SIZE: usize = 8;
static ZIP_CACHE: LazyLock<Mutex<HashMap<PathBuf, CachedZip>>> = LazyLock::new(Default::default);

/// Drops every cached zip whose key is not in `keep` (the packs and jars still open), so a
/// closed viewer leaves no parsed directories behind.
pub fn prune_zip_cache(keep: &[PathBuf]) {
    if let Ok(mut cache) = ZIP_CACHE.lock() {
        cache.retain(|key, _| keep.contains(key));
        cache.shrink_to_fit();
    }
}

/// Rejects anything that is not a plain relative path inside the pack.
pub fn safe_relative(raw: &str) -> Option<String> {
    let path = raw.replace('\\', "/");
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() || trimmed.starts_with('/') || trimmed.contains(':') || trimmed.contains('\0') {
        return None;
    }
    let mut parts = Vec::new();
    for part in trimmed.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        parts.push(part);
    }
    Some(parts.join("/"))
}

/// `safe_relative(path) == Some(path)`, without allocating.
fn is_plain(path: &str) -> bool {
    !path.is_empty() && !path.contains(['\\', ':', '\0']) && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

impl OpenPack {
    /// Opens a pack and keeps its parsed directory cached while it is open.
    pub fn open(path: &Path) -> Result<(Self, PackSummary)> {
        Self::open_with(path, true)
    }

    /// Opens a pack for a one-off look (the stack report): uses the cache, never fills it.
    pub fn open_transient(path: &Path) -> Result<(Self, PackSummary)> {
        Self::open_with(path, false)
    }

    /// Opens a client jar for lookups and reads only: no summary, nothing classified.
    pub fn open_jar(path: &Path) -> Result<Self> {
        let meta = std::fs::metadata(path).with_context(|| format!("Jar not found: {}", path.display()))?;
        Ok(Self::open_zip(path, &meta, true)?.0)
    }

    fn open_with(path: &Path, cache: bool) -> Result<(Self, PackSummary)> {
        let meta = std::fs::metadata(path).with_context(|| format!("Pack not found: {}", path.display()))?;
        if meta.is_dir() {
            // Folder packs are walked every time: a folder's mtime does not cover nested changes.
            let listing = list_folder(path)?;
            let truncated = listing.len() >= MAX_ENTRIES;
            let files = listing.iter().map(|(name, size)| (name.clone(), *size)).collect();
            let pack = OpenPack { source: Source::Folder(path.to_path_buf(), files), key: None };
            let summary = pack.summarise("folder", listing.into_iter().map(|(n, s)| (n, s, None)).collect(), truncated);
            return Ok((pack, summary));
        }
        let started = Instant::now();
        let (pack, cached) = Self::open_zip(path, &meta, cache)?;
        let parsed = started.elapsed();
        let Source::Zip(_, index) = &pack.source else { unreachable!("open_zip opens zips") };
        let truncated = index.archive.len() > MAX_ENTRIES;
        let mut summary = pack.summarise("zip", index.listing(), truncated);
        summary.cached = cached;
        log::info!(
            "pack viewer: indexed {} ({} files) in {:?} (zip directory {:?}, cached {cached})",
            path.display(),
            summary.entries.len(),
            started.elapsed(),
            parsed
        );
        Ok((pack, summary))
    }

    /// The zip's parsed directory, from the cache when the same file is already open, and
    /// whether it was a cache hit. `cache`: keep a fresh parse for the next open.
    fn open_zip(path: &Path, meta: &std::fs::Metadata, cache: bool) -> Result<(Self, bool)> {
        let stamp = (meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len());
        let key = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        let hit = ZIP_CACHE.lock().ok().and_then(|mut cache| {
            let hit = cache.get_mut(&key).filter(|hit| hit.stamp == stamp)?;
            hit.used = Instant::now();
            Some(hit.index.clone())
        });
        let cached = hit.is_some();
        let index = match hit {
            Some(index) => index,
            None => {
                let reader = LazyFile { path: Arc::new(path.to_path_buf()), file: None };
                let archive = zip::ZipArchive::new(reader).map_err(|error| anyhow!("Not a readable zip: {error}"))?;
                Arc::new(ZipIndex::new(archive))
            }
        };
        // The clone gets a closed LazyFile and shares the parsed directory.
        let pack = OpenPack { source: Source::Zip(Mutex::new(index.archive.clone()), index.clone()), key: Some(key.clone()) };
        if cache && !cached {
            if let Ok(mut cache) = ZIP_CACHE.lock() {
                if cache.len() >= ZIP_CACHE_SIZE {
                    if let Some(oldest) = cache.iter().min_by_key(|(_, c)| c.used).map(|(k, _)| k.clone()) {
                        cache.remove(&oldest);
                    }
                }
                cache.insert(key, CachedZip { stamp, index, used: Instant::now() });
            }
        }
        Ok((pack, cached))
    }

    /// This zip's cache key, so its owner can keep it cached while it is open.
    pub fn cache_key(&self) -> Option<&Path> {
        self.key.as_deref()
    }

    pub fn contains(&self, path: &str) -> bool {
        self.stat(path).is_some()
    }

    /// Every indexed path (unordered).
    pub fn paths(&self) -> Box<dyn Iterator<Item = std::borrow::Cow<'_, str>> + '_> {
        use std::borrow::Cow;
        match &self.source {
            Source::Zip(_, index) => Box::new(index.archive.file_names().take(index.scanned).filter_map(|name| {
                let name = name.ok()?;
                if name.ends_with('/') {
                    return None;
                }
                if is_plain(&name) { Some(name) } else { safe_relative(&name).map(Cow::Owned) }
            })),
            Source::Folder(_, files) => Box::new(files.keys().map(|path| Cow::Borrowed(path.as_str()))),
        }
    }

    /// (size, zip CRC-32) of an indexed file.
    pub fn stat(&self, path: &str) -> Option<(u64, Option<u32>)> {
        match &self.source {
            Source::Zip(_, index) => {
                let entry = index.archive.by_index_data(index.lookup(path)?).ok()?;
                Some((entry.size(), Some(entry.crc32())))
            }
            Source::Folder(_, files) => files.get(path).map(|size| (*size, None)),
        }
    }

    /// Every indexed file, classified, sorted by path. Built on demand rather than kept.
    pub fn entries(&self, overlays: &[String]) -> Vec<PackEntry> {
        let listing = match &self.source {
            Source::Zip(_, index) => index.listing(),
            Source::Folder(_, files) => files.iter().map(|(path, size)| (path.clone(), *size, None)).collect(),
        };
        let mut entries: Vec<PackEntry> = listing.into_iter().map(|(path, size, crc)| classify(path, size, crc, overlays)).collect();
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        entries
    }

    /// Reads one indexed file. Paths outside the index (including traversal) are refused.
    pub fn read(&self, raw: &str, cap: u64) -> Result<Vec<u8>> {
        let path = safe_relative(raw).ok_or_else(|| anyhow!("Refused path: {raw}"))?;
        let (size, _) = self.stat(&path).ok_or_else(|| anyhow!("No such file in pack: {path}"))?;
        if size > cap {
            bail!("{path} is {size} bytes, over the {cap} byte limit");
        }
        let mut bytes = Vec::new();
        match &self.source {
            Source::Zip(archive, index) => {
                let at = index.lookup(&path).ok_or_else(|| anyhow!("No such file in pack: {path}"))?;
                let mut archive = archive.lock().map_err(|_| anyhow!("Pack reader poisoned"))?;
                let entry = archive.by_index(at)?;
                // The header size can lie (zip bombs): never read more than cap + 1.
                entry.take(cap + 1).read_to_end(&mut bytes)?;
            }
            Source::Folder(root, _) => {
                let full = root.join(Path::new(&path));
                let root = root.canonicalize()?;
                let real = full.canonicalize()?;
                if !real.starts_with(&root) {
                    bail!("Refused path outside the pack: {path}");
                }
                File::open(real)?.take(cap + 1).read_to_end(&mut bytes)?;
            }
        }
        if bytes.len() as u64 > cap {
            bail!("{path} is over the {cap} byte limit");
        }
        Ok(bytes)
    }

    fn summarise(&self, source: &'static str, listing: Vec<(String, u64, Option<u32>)>, truncated: bool) -> PackSummary {
        let mut warnings = Vec::new();
        if truncated {
            warnings.push(format!("Only the first {MAX_ENTRIES} files are shown."));
        }
        let has = |name: &str| self.contains(name);
        let mut summary = PackSummary {
            source,
            description: None,
            format: PackFormat::default(),
            overlays: Vec::new(),
            legacy_texture_pack: false,
            mcmeta_error: None,
            warnings,
            has_icon: has("pack.png"),
            cached: false,
            entries: Vec::new(),
        };
        if has("pack.mcmeta") {
            match self.read("pack.mcmeta", MAX_MCMETA_BYTES).and_then(|bytes| parse_mcmeta(&bytes)) {
                Ok(meta) => {
                    summary.description = meta.description;
                    summary.format = meta.format;
                    summary.overlays = meta.overlays;
                    summary.warnings.extend(meta.warnings);
                }
                Err(error) => summary.mcmeta_error = Some(format!("{error:#}")),
            }
        } else if has("pack.txt") {
            summary.legacy_texture_pack = true;
            summary.description = self.read("pack.txt", 64 * 1024).ok().map(|b| String::from_utf8_lossy(&b).trim().to_string());
        } else {
            summary.mcmeta_error = Some("pack.mcmeta is missing; Minecraft will not load this pack.".into());
        }
        // A pack nested one folder deep is a common packaging mistake.
        if !has("pack.mcmeta") {
            if let Some((name, _, _)) = listing.iter().find(|(name, _, _)| name.ends_with("/pack.mcmeta") && name.matches('/').count() == 1) {
                summary.warnings.push(format!("pack.mcmeta was found at {name}: the pack is nested one folder too deep."));
            }
        }
        let overlays: Vec<String> = summary.overlays.iter().map(|o| o.directory.clone()).collect();
        let mut entries: Vec<PackEntry> = listing.into_iter().map(|(path, size, crc)| classify(path, size, crc, &overlays)).collect();
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        summary.entries = entries;
        summary
    }
}

fn list_folder(root: &Path) -> Result<Vec<(String, u64)>> {
    let mut listing = Vec::new();
    // follow_links(false): a symlink inside a folder pack must not pull in files from elsewhere.
    for entry in walkdir::WalkDir::new(root).follow_links(false).into_iter().filter_map(|e| e.ok()) {
        if listing.len() >= MAX_ENTRIES {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(relative) = entry.path().strip_prefix(root) else { continue };
        if relative.components().any(|c| !matches!(c, Component::Normal(_))) {
            continue;
        }
        let Some(name) = relative.to_str().and_then(safe_relative) else { continue };
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        listing.push((name, size));
    }
    Ok(listing)
}

struct Mcmeta {
    description: Option<String>,
    format: PackFormat,
    overlays: Vec<PackOverlay>,
    warnings: Vec<String>,
}

fn parse_mcmeta(bytes: &[u8]) -> Result<Mcmeta> {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim_start_matches('\u{feff}');
    let root: Value = serde_json::from_str(text).map_err(|error| anyhow!("pack.mcmeta is not valid JSON: {error}"))?;
    let pack = root.get("pack").and_then(Value::as_object).ok_or_else(|| anyhow!("pack.mcmeta has no \"pack\" object"))?;
    let mut warnings = Vec::new();
    let format = PackFormat {
        pack_format: pack.get("pack_format").and_then(format_value),
        min_format: pack.get("min_format").and_then(format_value),
        max_format: pack.get("max_format").and_then(format_value),
        supported_formats: pack.get("supported_formats").and_then(range_value),
    };
    if format.pack_format.is_none() && format.min_format.is_none() {
        bail!("pack.mcmeta declares no pack_format or min_format");
    }
    let overlays = root
        .get("overlays")
        .and_then(|o| o.get("entries"))
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .filter_map(|entry| {
                    let directory = entry.get("directory").and_then(Value::as_str)?;
                    let Some(directory) = safe_relative(directory) else {
                        warnings.push(format!("Overlay directory {directory:?} is not a valid folder name."));
                        return None;
                    };
                    let formats = entry.get("formats").and_then(range_value).or_else(|| {
                        let min = entry.get("min_format").and_then(format_value)?;
                        let max = entry.get("max_format").and_then(format_value).unwrap_or_else(|| min.clone());
                        Some(if min == max { min } else { format!("{min}-{max}") })
                    });
                    Some(PackOverlay { directory, formats })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(Mcmeta { description: pack.get("description").map(flatten_text), format, overlays, warnings })
}

/// `15`, `69.0`, or `[69, 0]` (major, minor).
fn format_value(value: &Value) -> Option<String> {
    match value {
        Value::Number(n) => Some(n.to_string()),
        Value::Array(parts) if !parts.is_empty() && parts.len() <= 2 => {
            let nums: Option<Vec<String>> = parts.iter().map(|p| p.as_i64().map(|n| n.to_string())).collect();
            nums.map(|n| n.join("."))
        }
        Value::String(s) => Some(s.clone()),
        _ => None,
    }
}

/// `supported_formats`: `n`, `[a, b]`, or `{ "min_inclusive": a, "max_inclusive": b }`.
fn range_value(value: &Value) -> Option<String> {
    let pair = |a: Option<String>, b: Option<String>| match (a, b) {
        (Some(a), Some(b)) if a == b => Some(a),
        (Some(a), Some(b)) => Some(format!("{a}-{b}")),
        (a, b) => a.or(b),
    };
    match value {
        Value::Array(parts) if parts.len() == 2 => pair(format_value(&parts[0]), format_value(&parts[1])),
        Value::Object(obj) => pair(obj.get("min_inclusive").and_then(format_value), obj.get("max_inclusive").and_then(format_value)),
        other => format_value(other),
    }
}

/// Text component (string, object with text/translate/extra, or array) to plain text.
fn flatten_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Array(parts) => parts.iter().map(flatten_text).collect(),
        Value::Object(obj) => {
            let mut out = obj
                .get("text")
                .map(flatten_text)
                .or_else(|| obj.get("translate").and_then(Value::as_str).map(str::to_string))
                .unwrap_or_default();
            if let Some(extra) = obj.get("extra") {
                out.push_str(&flatten_text(extra));
            }
            out
        }
        Value::Null => String::new(),
    }
}

/// Puts a file in a viewer category. Handles 1.6+ `assets/<ns>/...` layouts, overlays,
/// and pre-1.6 texture packs (pngs at the root or in old folders).
fn classify(path: String, size: u64, crc: Option<u32>, overlays: &[String]) -> PackEntry {
    let overlay = overlays.iter().find(|dir| path.starts_with(&format!("{dir}/"))).cloned();
    let inner = overlay.as_ref().map(|dir| &path[dir.len() + 1..]).unwrap_or(&path).to_string();
    let lower = inner.to_ascii_lowercase();
    let parts: Vec<&str> = lower.split('/').collect();
    let ext = lower.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
    let (namespace, category) = if parts.len() >= 3 && parts[0] == "assets" {
        let ns = inner.split('/').nth(1).map(str::to_string);
        let category = match (parts[2], ext) {
            ("textures", "png") => "textures",
            ("textures", "mcmeta") => "texture-meta",
            ("models" | "blockstates" | "items", "json") => "models",
            ("lang", "json" | "lang") => "lang",
            ("sounds", "ogg") => "sounds",
            ("sounds.json", _) => "sounds",
            ("font", _) => "fonts",
            ("shaders", _) => "shaders",
            _ => "other",
        };
        (ns, category)
    } else if matches!(lower.as_str(), "pack.mcmeta" | "pack.png" | "pack.txt") {
        (None, "meta")
    } else if ext == "png" {
        (None, "textures")
    } else if ext == "lang" {
        (None, "lang")
    } else {
        (None, "other")
    };
    PackEntry { path, size, category, namespace, overlay, vanilla: None, crc }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_pack_refuses_path_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let pack = dir.path().join("pack");
        std::fs::create_dir_all(pack.join("assets/minecraft/lang")).unwrap();
        std::fs::write(pack.join("pack.mcmeta"), r#"{"pack":{"pack_format":15,"description":"x"}}"#).unwrap();
        std::fs::write(pack.join("assets/minecraft/lang/en_us.json"), "{}").unwrap();
        std::fs::write(dir.path().join("secret.txt"), "secret").unwrap();
        let (open, summary) = OpenPack::open(&pack).unwrap();
        assert!(summary.entries.iter().all(|e| !e.path.contains("..")));
        for evil in ["../secret.txt", "assets/../../secret.txt", "..\\secret.txt", "/etc/passwd", "C:/Windows/win.ini"] {
            assert!(open.read(evil, MAX_FILE_BYTES).is_err(), "{evil} was readable");
        }
        assert!(open.read("assets/minecraft/lang/en_us.json", MAX_FILE_BYTES).is_ok());
    }

    /// Phase 5 regression: closing the last viewer of a pack must leave nothing of it cached.
    #[test]
    fn pruning_drops_closed_zips_from_the_cache() {
        use std::io::Write;
        use zip::{write::SimpleFileOptions, ZipWriter};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pack.zip");
        let mut writer = ZipWriter::new(File::create(&path).unwrap());
        writer.start_file("pack.mcmeta", SimpleFileOptions::default()).unwrap();
        writer.write_all(br#"{"pack":{"pack_format":34,"description":"x"}}"#).unwrap();
        writer.finish().unwrap();
        let cached = |key: &Path| ZIP_CACHE.lock().unwrap().contains_key(key);

        let (open, summary) = OpenPack::open(&path).unwrap();
        let key = open.cache_key().unwrap().to_path_buf();
        assert!(!summary.cached && cached(&key));
        prune_zip_cache(std::slice::from_ref(&key));
        assert!(cached(&key), "a pack that is still open stays cached");
        drop(open);
        prune_zip_cache(&[]);
        assert!(!cached(&key), "a closed pack is dropped from the cache");
        assert!(!OpenPack::open(&path).unwrap().1.cached, "reopening parses it again");
    }

    #[test]
    fn malformed_mcmeta_is_an_error_state_not_a_failure() {
        let dir = tempfile::tempdir().unwrap();
        let pack = dir.path().join("pack");
        std::fs::create_dir_all(&pack).unwrap();
        std::fs::write(pack.join("pack.mcmeta"), "{\"pack\": {\"pack_format\": 15, ").unwrap();
        std::fs::write(pack.join("pack.png"), [0u8; 4]).unwrap();
        let (_, summary) = OpenPack::open(&pack).unwrap();
        assert!(summary.mcmeta_error.as_deref().unwrap().contains("not valid JSON"));
        assert_eq!(summary.entries.len(), 2);

        // Newer layouts parse: major.minor ranges and object-form supported_formats.
        let meta = parse_mcmeta(br#"{"pack":{"min_format":[69,0],"max_format":88,"supported_formats":{"min_inclusive":69,"max_inclusive":88},"description":{"text":"A","extra":[{"text":"B"}]}},"overlays":{"entries":[{"directory":"ov_1","formats":[70,80]},{"directory":"../x","formats":1}]}}"#).unwrap();
        assert_eq!(meta.format.min_format.as_deref(), Some("69.0"));
        assert_eq!(meta.format.supported_formats.as_deref(), Some("69-88"));
        assert_eq!(meta.description.as_deref(), Some("AB"));
        assert_eq!(meta.overlays.len(), 1);
    }
}
