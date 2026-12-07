//! DEMO (VES-241): the instance's resource pack stack, read-only. Reads the enabled pack order
//! from the instance's options.txt (`resourcePacks`, bottom first), opens each pack through the
//! same reader and index cache, and reports which layer wins for every `assets/` path that
//! more than one layer provides, vanilla included.

use super::reader::OpenPack;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Instant;

/// One layer's assets/ files: path, size, CRC.
type Files = Vec<(String, u64, Option<u32>)>;
/// path -> layers that have it (top first), with size and CRC.
type ByPath<'a> = HashMap<&'a str, Vec<(u16, u64, Option<u32>)>>;

/// Paths listed in the report; the count stays exact.
const CONFLICT_CAP: usize = 60_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StackLayer {
    /// Id as written in options.txt (`file/Foo.zip`, `vanilla`, `fabric`, ...).
    id: String,
    name: String,
    /// "pack", "vanilla", "builtin" (not read: mod resources, programmer art, ...) or "missing".
    kind: &'static str,
    /// `assets/` files this layer provides (vanilla: only counted where a pack overlaps it).
    files: usize,
    this_pack: bool,
    /// options.txt lists it under incompatibleResourcePacks (the player accepted a warning).
    marked_incompatible: bool,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StackPath {
    path: String,
    /// Indexes into `layers`, top (winner) first.
    layers: Vec<u16>,
    /// Every copy has the same size and CRC (zip packs; folder packs have no CRC).
    identical: bool,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StackReport {
    options_path: String,
    options_found: bool,
    /// Top of the stack (wins) first. Vanilla is always the bottom.
    layers: Vec<StackLayer>,
    this_enabled: bool,
    /// Paths in two or more layers.
    shared: Vec<StackPath>,
    shared_count: usize,
    millis: u64,
}

/// `resourcePacks:["vanilla","file/A.zip"]` -> ids. Minecraft writes JSON string arrays.
fn option_list(options: &str, key: &str) -> Vec<String> {
    options
        .lines()
        .find_map(|line| line.strip_prefix(key)?.strip_prefix(':'))
        .and_then(|value| serde_json::from_str::<Vec<String>>(value.trim()).ok())
        .unwrap_or_default()
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

pub fn stack(game_dir: &Path, this_pack: &Path, vanilla: Option<&OpenPack>) -> StackReport {
    let started = Instant::now();
    let options_path = game_dir.join("options.txt");
    let options = std::fs::read_to_string(&options_path).ok();
    let mut report = StackReport { options_path: options_path.display().to_string(), options_found: options.is_some(), ..Default::default() };
    // No options.txt: the game starts with its defaults (vanilla plus built-ins).
    let enabled = options.as_deref().map(|o| option_list(o, "resourcePacks")).unwrap_or_else(|| vec!["vanilla".into()]);
    let incompatible = options.as_deref().map(|o| option_list(o, "incompatibleResourcePacks")).unwrap_or_default();

    // Top first, like the in-game list.
    let mut layers: Vec<(StackLayer, Option<OpenPack>, Files)> = Vec::new();
    for id in enabled.iter().rev() {
        let mut layer = StackLayer { id: id.clone(), name: id.clone(), kind: "builtin", files: 0, this_pack: false, marked_incompatible: incompatible.contains(id), error: None };
        if id == "vanilla" {
            continue; // Added at the bottom below.
        }
        let Some(file) = id.strip_prefix("file/") else {
            layer.error = Some("Built-in or mod-provided pack: not read by this demo".into());
            layers.push((layer, None, Vec::new()));
            continue;
        };
        layer.name = file.to_string();
        let path: PathBuf = game_dir.join("resourcepacks").join(file);
        layer.this_pack = same_file(&path, this_pack);
        match OpenPack::open_transient(&path) {
            Ok((pack, summary)) => {
                layer.kind = "pack";
                let files: Files = summary
                    .entries
                    .iter()
                    .filter(|e| e.inner().starts_with("assets/"))
                    .map(|e| (e.inner().to_string(), e.size, e.crc))
                    .collect();
                layer.files = files.len();
                layers.push((layer, Some(pack), files));
            }
            Err(error) => {
                layer.kind = "missing";
                layer.error = Some(format!("{error:#}"));
                layers.push((layer, None, Vec::new()));
            }
        }
    }
    report.this_enabled = layers.iter().any(|(l, _, _)| l.this_pack);

    let mut by_path: ByPath = HashMap::new();
    for (index, (_, _, files)) in layers.iter().enumerate() {
        for (path, size, crc) in files {
            let list = by_path.entry(path.as_str()).or_default();
            // Overlays can repeat a base path inside one pack; the pack counts once.
            if list.last().is_none_or(|(i, _, _)| *i != index as u16) {
                list.push((index as u16, *size, *crc));
            }
        }
    }
    let vanilla_index = layers.len() as u16;
    let mut vanilla_files = 0;
    if let Some(jar) = vanilla {
        for (path, list) in by_path.iter_mut() {
            if let Some((size, crc)) = jar.stat(path) {
                list.push((vanilla_index, size, crc));
                vanilla_files += 1;
            }
        }
    }
    let mut shared: Vec<StackPath> = by_path
        .into_iter()
        .filter(|(_, list)| list.len() > 1)
        .map(|(path, list)| {
            let identical = list.iter().all(|(_, size, crc)| crc.is_some() && *size == list[0].1 && *crc == list[0].2);
            StackPath { path: path.to_string(), layers: list.iter().map(|(i, _, _)| *i).collect(), identical }
        })
        .collect();
    shared.sort_by(|a, b| a.path.cmp(&b.path));
    report.shared_count = shared.len();
    shared.truncate(CONFLICT_CAP);
    report.shared = shared;
    report.layers = layers.into_iter().map(|(layer, _, _)| layer).collect();
    report.layers.push(StackLayer {
        id: "vanilla".into(),
        name: if vanilla.is_some() { "Vanilla (client jar)".into() } else { "Vanilla (no client jar found)".into() },
        kind: "vanilla",
        files: vanilla_files,
        this_pack: false,
        marked_incompatible: false,
        error: None,
    });
    report.millis = started.elapsed().as_millis() as u64;
    report
}
