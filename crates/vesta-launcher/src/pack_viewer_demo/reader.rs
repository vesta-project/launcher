//! DEMO (VES-241): read-only resource pack reader. Opens a zip or folder, parses
//! `pack.mcmeta` leniently across every format generation, indexes files and
//! reads single files on demand. Nothing here writes to disk.

use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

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
    pub entries: Vec<PackEntry>,
}

enum Source {
    Zip(Mutex<zip::ZipArchive<File>>, HashMap<String, usize>),
    Folder(PathBuf),
}

pub struct OpenPack {
    source: Source,
    sizes: HashMap<String, u64>,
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

impl OpenPack {
    pub fn open(path: &Path) -> Result<(Self, PackSummary)> {
        let meta = std::fs::metadata(path).with_context(|| format!("Pack not found: {}", path.display()))?;
        let (source, listing, kind) = if meta.is_dir() {
            let listing = list_folder(path)?;
            (Source::Folder(path.to_path_buf()), listing, "folder")
        } else {
            let file = File::open(path).context("Could not open pack file")?;
            let mut archive = zip::ZipArchive::new(file).map_err(|error| anyhow!("Not a readable zip: {error}"))?;
            let mut names = HashMap::new();
            let mut listing = Vec::new();
            for index in 0..archive.len() {
                if listing.len() >= MAX_ENTRIES {
                    break;
                }
                let Ok(entry) = archive.by_index_raw(index) else { continue };
                if entry.is_dir() {
                    continue;
                }
                // Entries that would escape the pack are dropped from the index, so they can never be read.
                let Ok(raw_name) = entry.name() else { continue };
                let Some(name) = safe_relative(&raw_name) else { continue };
                listing.push((name.clone(), entry.size()));
                names.insert(name, index);
            }
            (Source::Zip(Mutex::new(archive), names), listing, "zip")
        };
        let truncated = listing.len() >= MAX_ENTRIES;
        let pack = OpenPack { source, sizes: listing.iter().cloned().collect() };
        let summary = pack.summarise(kind, listing, truncated);
        Ok((pack, summary))
    }

    /// Reads one indexed file. Paths outside the index (including traversal) are refused.
    pub fn read(&self, raw: &str, cap: u64) -> Result<Vec<u8>> {
        let path = safe_relative(raw).ok_or_else(|| anyhow!("Refused path: {raw}"))?;
        let size = *self.sizes.get(&path).ok_or_else(|| anyhow!("No such file in pack: {path}"))?;
        if size > cap {
            bail!("{path} is {size} bytes, over the {cap} byte limit");
        }
        let mut bytes = Vec::new();
        match &self.source {
            Source::Zip(archive, names) => {
                let mut archive = archive.lock().map_err(|_| anyhow!("Pack reader poisoned"))?;
                let entry = archive.by_index(names[&path])?;
                // The header size can lie (zip bombs): never read more than cap + 1.
                entry.take(cap + 1).read_to_end(&mut bytes)?;
            }
            Source::Folder(root) => {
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

    fn summarise(&self, source: &'static str, listing: Vec<(String, u64)>, truncated: bool) -> PackSummary {
        let mut warnings = Vec::new();
        if truncated {
            warnings.push(format!("Only the first {MAX_ENTRIES} files are shown."));
        }
        let has = |name: &str| self.sizes.contains_key(name);
        let mut summary = PackSummary {
            source,
            description: None,
            format: PackFormat::default(),
            overlays: Vec::new(),
            legacy_texture_pack: false,
            mcmeta_error: None,
            warnings,
            has_icon: has("pack.png"),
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
            if let Some((name, _)) = listing.iter().find(|(name, _)| name.ends_with("/pack.mcmeta") && name.matches('/').count() == 1) {
                summary.warnings.push(format!("pack.mcmeta was found at {name}: the pack is nested one folder too deep."));
            }
        }
        let overlays: Vec<String> = summary.overlays.iter().map(|o| o.directory.clone()).collect();
        let mut entries: Vec<PackEntry> = listing.into_iter().map(|(path, size)| classify(path, size, &overlays)).collect();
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
fn classify(path: String, size: u64, overlays: &[String]) -> PackEntry {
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
    PackEntry { path, size, category, namespace, overlay }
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
