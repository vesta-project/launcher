//! DEMO (VES-241): reference checks for the overview tab. Model parents, model texture
//! references, and the models that blockstates and item definitions point at are checked
//! against the pack (any overlay counts) and then the instance's client jar.

use super::reader::{OpenPack, PackEntry};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::time::Instant;

/// Only this many broken references of each kind are listed; the counts stay exact.
const LIST_CAP: usize = 300;
const MAX_JSON_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokenRef {
    file: String,
    reference: String,
    /// "parent", "texture", "override", "blockstate", "item" or "json".
    kind: &'static str,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RefReport {
    checked_files: usize,
    missing_textures: Vec<BrokenRef>,
    missing_texture_count: usize,
    broken_models: Vec<BrokenRef>,
    broken_model_count: usize,
    invalid_json: Vec<BrokenRef>,
    /// `minecraft:` references that could not be checked because there is no client jar.
    unverified: usize,
    vanilla_checked: bool,
    millis: u64,
}

/// `stone`, `block/stone`, `minecraft:block/stone` -> (namespace, path).
fn split_id(id: &str) -> (&str, &str) {
    id.split_once(':').unwrap_or(("minecraft", id))
}

struct Checker<'a> {
    pack: HashSet<&'a str>,
    vanilla: Option<&'a OpenPack>,
    /// Sprites the game generates at load time from atlas sources (`ns:path`).
    generated: HashSet<String>,
    report: RefReport,
}

/// Sprites created by atlas sources rather than shipped as files: `paletted_permutations`
/// (armour trims: `<texture><separator><permutation>`) and `unstitch` regions. Reads every
/// `assets/<ns>/atlases/*.json` in the pack (base and overlays) and in the client jar.
fn atlas_generated(pack: &OpenPack, entries: &[PackEntry], vanilla: Option<&OpenPack>) -> HashSet<String> {
    let mut out = HashSet::new();
    let is_atlas = |path: &str| {
        let parts: Vec<&str> = path.split('/').collect();
        parts.len() == 4 && parts[0] == "assets" && parts[2] == "atlases" && parts[3].ends_with(".json")
    };
    let mut sources: Vec<(String, &OpenPack)> = entries.iter().filter(|e| is_atlas(e.inner())).map(|e| (e.path.clone(), pack)).collect();
    if let Some(jar) = vanilla {
        sources.extend(jar.paths().filter(|p| is_atlas(p)).map(|p| (p.into_owned(), jar)));
    }
    let full = |id: &str| if id.contains(':') { id.to_string() } else { format!("minecraft:{id}") };
    for (path, source) in sources {
        let Ok(json) = source.read(&path, MAX_JSON_BYTES).and_then(|b| Ok(serde_json::from_slice::<Value>(&b)?)) else { continue };
        for entry in json.get("sources").and_then(Value::as_array).into_iter().flatten() {
            match entry.get("type").and_then(Value::as_str).map(|t| t.trim_start_matches("minecraft:")) {
                Some("paletted_permutations") => {
                    let separator = entry.get("separator").and_then(Value::as_str).unwrap_or("_");
                    let keys: Vec<&String> = entry.get("permutations").and_then(Value::as_object).map(|p| p.keys().collect()).unwrap_or_default();
                    for texture in entry.get("textures").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
                        for key in &keys {
                            out.insert(full(&format!("{texture}{separator}{key}")));
                        }
                    }
                }
                Some("unstitch") => {
                    for region in entry.get("regions").and_then(Value::as_array).into_iter().flatten() {
                        if let Some(sprite) = region.get("sprite").and_then(Value::as_str) {
                            out.insert(full(sprite));
                        }
                    }
                }
                _ => {}
            }
        }
    }
    out
}

impl Checker<'_> {
    fn exists(&mut self, namespace: &str, path: &str) -> bool {
        if self.pack.contains(path) || self.vanilla.is_some_and(|v| v.contains(path)) {
            return true;
        }
        if self.vanilla.is_none() && namespace == "minecraft" {
            // Probably vanilla, but there is nothing to check it against.
            self.report.unverified += 1;
            return true;
        }
        false
    }

    fn model(&mut self, file: &str, id: &str, kind: &'static str) {
        let (ns, path) = split_id(id);
        if path.starts_with("builtin/") || self.exists(ns, &format!("assets/{ns}/models/{path}.json")) {
            return;
        }
        self.report.broken_model_count += 1;
        if self.report.broken_models.len() < LIST_CAP {
            self.report.broken_models.push(BrokenRef { file: file.into(), reference: id.into(), kind });
        }
    }

    fn texture(&mut self, file: &str, id: &str) {
        let (ns, path) = split_id(id);
        if self.generated.contains(&format!("{ns}:{path}")) || self.exists(ns, &format!("assets/{ns}/textures/{path}.png")) {
            return;
        }
        self.report.missing_texture_count += 1;
        if self.report.missing_textures.len() < LIST_CAP {
            self.report.missing_textures.push(BrokenRef { file: file.into(), reference: id.into(), kind: "texture" });
        }
    }

    /// Blockstates (`variants`/`multipart`) and 1.21.4+ item definitions: every string under a
    /// `model` key (or a special model's `base`) is a model id.
    fn walk(&mut self, file: &str, value: &Value, kind: &'static str) {
        match value {
            Value::Object(map) => {
                for (key, child) in map {
                    match (key.as_str(), child) {
                        ("model" | "base", Value::String(id)) => self.model(file, id, kind),
                        _ => self.walk(file, child, kind),
                    }
                }
            }
            Value::Array(items) => items.iter().for_each(|item| self.walk(file, item, kind)),
            _ => {}
        }
    }
}

pub fn check(pack: &OpenPack, entries: &[PackEntry], vanilla: Option<&OpenPack>) -> RefReport {
    let started = Instant::now();
    let mut checker = Checker {
        pack: entries.iter().map(PackEntry::inner).collect(),
        vanilla,
        generated: atlas_generated(pack, entries, vanilla),
        report: RefReport { vanilla_checked: vanilla.is_some(), ..Default::default() },
    };
    for entry in entries.iter().filter(|e| e.category == "models") {
        let folder = entry.inner().split('/').nth(2).unwrap_or("");
        let json = pack
            .read(&entry.path, MAX_JSON_BYTES)
            .and_then(|bytes| Ok(serde_json::from_str::<Value>(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}'))?));
        checker.report.checked_files += 1;
        let json = match json {
            Ok(json) => json,
            Err(error) => {
                if checker.report.invalid_json.len() < LIST_CAP {
                    checker.report.invalid_json.push(BrokenRef { file: entry.path.clone(), reference: format!("{error:#}"), kind: "json" });
                }
                continue;
            }
        };
        match folder {
            "models" => {
                if let Some(parent) = json.get("parent").and_then(Value::as_str) {
                    checker.model(&entry.path, parent, "parent");
                }
                if let Some(textures) = json.get("textures").and_then(Value::as_object) {
                    for value in textures.values() {
                        // 1.21.5+ allows { "sprite": id } objects.
                        let id = value.as_str().or_else(|| value.get("sprite").and_then(Value::as_str));
                        if let Some(id) = id.filter(|id| !id.starts_with('#')) {
                            checker.texture(&entry.path, id);
                        }
                    }
                }
                // Pre-1.21.4 item model overrides (predicate -> model).
                for model in json.get("overrides").and_then(Value::as_array).into_iter().flatten() {
                    if let Some(id) = model.get("model").and_then(Value::as_str) {
                        checker.model(&entry.path, id, "override");
                    }
                }
            }
            "blockstates" => checker.walk(&entry.path, &json, "blockstate"),
            "items" => checker.walk(&entry.path, &json, "item"),
            _ => {}
        }
    }
    checker.report.millis = started.elapsed().as_millis() as u64;
    checker.report
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Repro: armour trim item models reference sprites that only exist after the atlas's
    /// paletted_permutations source runs; they were reported as missing textures.
    #[test]
    fn atlas_generated_sprites_are_not_missing_textures() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("pack");
        let put = |path: &str, body: &str| {
            let full = root.join(path);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(full, body).unwrap();
        };
        put("pack.mcmeta", r#"{"pack":{"pack_format":34,"description":""}}"#);
        put("assets/demo/textures/trims/boots.png", "png");
        put(
            "assets/demo/atlases/armor_trims.json",
            r#"{"sources":[{"type":"paletted_permutations","textures":["demo:trims/boots"],"palette_key":"demo:trims/palette","permutations":{"gold":"demo:trims/gold"}}]}"#,
        );
        put("assets/demo/models/item/boots_gold.json", r#"{"parent":"builtin/generated","textures":{"layer0":"demo:trims/boots_gold","layer1":"demo:trims/boots_lapis"}}"#);
        let (pack, summary) = OpenPack::open(&root).unwrap();
        let report = check(&pack, &summary.entries, None);
        let missing: Vec<&str> = report.missing_textures.iter().map(|r| r.reference.as_str()).collect();
        assert_eq!(missing, ["demo:trims/boots_lapis"], "only the permutation the atlas does not define is missing");
    }
}
