//! DEMO (VES-242): what a jar adds, from `assets/` and `data/`. Items and blocks are not
//! declared anywhere in data (they are registered in code), so they are inferred from lang
//! keys, item models / item definitions, blockstates, block loot tables, recipes and tags.
//! Handles both the pre-1.21 plural data folders (`recipes`, `tags/items`) and the singular ones.

use super::jar::{lenient_json, Jar};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Namespace {
    pub name: String,
    pub assets: usize,
    pub data: usize,
}

/// An item or block the jar appears to register.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Thing {
    pub id: String,
    pub item: bool,
    pub block: bool,
    /// Display name from en_us (else any language).
    pub name: Option<String>,
    /// `assets/<ns>/items/<id>.json` (1.21.4+), else `models/item/<id>.json`.
    pub item_model: Option<String>,
    pub blockstate: Option<String>,
    /// Block loot table path, when there is one.
    pub loot: Option<String>,
    /// Where it was seen: lang, model, items, blockstate, loot, recipe, tag.
    pub seen: Vec<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    /// `ns:path` without `#`.
    pub id: String,
    /// Normalised registry: item, block, fluid, entity_type, worldgen/biome, ...
    pub registry: String,
    pub path: String,
    pub replace: bool,
    /// Entries as written: `ns:id`, or `#ns:tag`. Optional entries end in `?`.
    pub values: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loot {
    pub id: String,
    pub path: String,
    /// blocks, entities, chests, gameplay, ...
    pub kind: String,
    /// Item ids (and `#tags`) any pool can drop.
    pub drops: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataFile {
    pub id: String,
    pub kind: String,
    pub path: String,
}

/// One ingredient slot: any of these (items `ns:id`, tags `#ns:tag`). Empty = unreadable.
pub type Ingredient = Vec<String>;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Stack {
    pub id: String,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    pub id: String,
    pub path: String,
    /// The `type` as written.
    pub kind: String,
    /// shaped, shapeless, cooking, stonecutting, smithing, special or other (unknown/modded).
    pub family: &'static str,
    pub width: u8,
    pub height: u8,
    /// Shaped: row-major grid (width*height), None = empty slot. Others: the inputs in order.
    pub slots: Vec<Option<Ingredient>>,
    pub result: Option<Stack>,
    pub cooking_time: Option<u32>,
    pub experience: Option<f64>,
    pub group: Option<String>,
    /// Has load conditions (forge:conditions, fabric:load_conditions, neoforge:conditions).
    pub conditional: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LangInfo {
    pub languages: Vec<String>,
    /// Entries in en_us (else the largest file).
    pub entries: usize,
}

/// A reference from a model, blockstate or item definition to another asset.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRef {
    pub file: String,
    /// "model" or "texture".
    pub target: &'static str,
    pub id: String,
    /// For a texture: the model's texture variable. For a model's parent: every texture
    /// variable the model sets (what it overrides in its parent).
    #[serde(skip)]
    pub keys: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ContentIndex {
    pub namespaces: Vec<Namespace>,
    pub counts: BTreeMap<&'static str, usize>,
    pub things: Vec<Thing>,
    pub lang: LangInfo,
    pub sound_events: Vec<String>,
    pub tags: Vec<Tag>,
    pub loot: Vec<Loot>,
    pub recipes: Vec<Recipe>,
    pub advancements: Vec<DataFile>,
    pub worldgen: Vec<DataFile>,
    /// Other `data/` folders (damage_type, dimension, structure, ...) with counts.
    pub other_data: BTreeMap<String, usize>,
    /// Model/texture references, for the warnings pass (not sent to the UI).
    #[serde(skip)]
    pub asset_refs: Vec<AssetRef>,
    /// Files that failed to parse: (path, error).
    pub invalid: Vec<(String, String)>,
}

/// `stone` -> `minecraft:stone`.
pub fn full_id(id: &str) -> String {
    if id.contains(':') { id.to_string() } else { format!("minecraft:{id}") }
}

pub fn split_id(id: &str) -> (&str, &str) {
    id.split_once(':').unwrap_or(("minecraft", id))
}

fn norm_registry(raw: &str) -> String {
    match raw {
        "items" => "item".into(),
        "blocks" => "block".into(),
        "fluids" => "fluid".into(),
        "entity_types" => "entity_type".into(),
        "game_events" => "game_event".into(),
        other => other.to_string(),
    }
}

pub fn index(jar: &Jar) -> ContentIndex {
    let mut out = ContentIndex::default();
    let mut namespaces: BTreeMap<String, Namespace> = BTreeMap::new();
    let mut things: BTreeMap<String, Thing> = BTreeMap::new();
    let mut lang_files: Vec<(String, String, u64)> = Vec::new(); // (ns, lang, size)
    let mut sounds_json: Vec<String> = Vec::new();
    let mut model_files: Vec<String> = Vec::new();
    let mut counts: BTreeMap<&'static str, usize> = BTreeMap::new();
    let mut tag_files = Vec::new();
    let mut loot_files = Vec::new();
    let mut recipe_files = Vec::new();

    let mut paths: Vec<&str> = jar.paths().collect();
    paths.sort_unstable();
    for path in &paths {
        let parts: Vec<&str> = path.split('/').collect();
        if parts.len() < 3 || !(parts[0] == "assets" || parts[0] == "data") {
            continue;
        }
        let ns = parts[1];
        let entry = namespaces.entry(ns.to_string()).or_insert_with(|| Namespace { name: ns.into(), ..Default::default() });
        let file = *parts.last().unwrap();
        let stem = file.rsplit_once('.').map(|(s, _)| s).unwrap_or(file);
        let ext = file.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
        if parts[0] == "assets" {
            entry.assets += 1;
            match (parts[2], ext) {
                ("textures", "png") => *counts.entry("textures").or_default() += 1,
                ("models", "json") => {
                    *counts.entry("models").or_default() += 1;
                    model_files.push(path.to_string());
                    if parts.len() == 5 && parts[3] == "item" {
                        let t = thing(&mut things, ns, stem, "model");
                        t.item = true;
                        t.item_model.get_or_insert_with(|| path.to_string());
                    }
                }
                ("blockstates", "json") if parts.len() == 4 => {
                    *counts.entry("blockstates").or_default() += 1;
                    model_files.push(path.to_string());
                    let t = thing(&mut things, ns, stem, "blockstate");
                    t.block = true;
                    t.blockstate = Some(path.to_string());
                }
                ("items", "json") if parts.len() == 4 => {
                    *counts.entry("item definitions").or_default() += 1;
                    model_files.push(path.to_string());
                    let t = thing(&mut things, ns, stem, "items");
                    t.item = true;
                    t.item_model = Some(path.to_string());
                }
                ("lang", "json" | "lang") if parts.len() == 4 => {
                    lang_files.push((ns.to_string(), path.to_string(), jar.files[*path].1));
                }
                ("sounds", "ogg") => *counts.entry("sound files").or_default() += 1,
                ("sounds.json", _) => sounds_json.push(path.to_string()),
                _ => {}
            }
        } else {
            entry.data += 1;
            if ext != "json" && ext != "nbt" {
                continue;
            }
            match parts[2] {
                "tags" if parts.len() >= 5 && ext == "json" => tag_files.push(path.to_string()),
                "recipes" | "recipe" if ext == "json" => recipe_files.push(path.to_string()),
                "loot_tables" | "loot_table" if ext == "json" => loot_files.push(path.to_string()),
                "advancements" | "advancement" if ext == "json" => out.advancements.push(DataFile {
                    id: format!("{ns}:{}", strip_ext(&parts[3..].join("/"))),
                    kind: parts.get(3).filter(|_| parts.len() > 4).unwrap_or(&"").to_string(),
                    path: path.to_string(),
                }),
                "worldgen" if parts.len() >= 5 => out.worldgen.push(DataFile {
                    id: format!("{ns}:{}", strip_ext(&parts[4..].join("/"))),
                    kind: parts[3].to_string(),
                    path: path.to_string(),
                }),
                other => {
                    let key = match other { "structures" => "structure", "dimensions" => "dimension", o => o };
                    *out.other_data.entry(key.to_string()).or_default() += 1;
                }
            }
        }
    }

    let mut reader = jar.reader();
    // Lang: names for things, and item./block. keys as evidence.
    let mut languages: Vec<String> = lang_files.iter().map(|(_, p, _)| strip_ext(p.rsplit('/').next().unwrap()).to_ascii_lowercase()).collect();
    languages.sort();
    languages.dedup();
    out.lang.languages = languages;
    let mut entries_total = 0;
    let mut by_ns: HashMap<&str, Vec<&(String, String, u64)>> = HashMap::new();
    for file in &lang_files {
        by_ns.entry(file.0.as_str()).or_default().push(file);
    }
    for (_, files) in by_ns {
        let pick = files.iter().find(|f| f.1.to_ascii_lowercase().ends_with("/en_us.json") || f.1.to_ascii_lowercase().ends_with("/en_us.lang")).or_else(|| files.iter().max_by_key(|f| f.2));
        let Some(file) = pick else { continue };
        let Ok(text) = reader.text(&file.1) else { continue };
        let pairs: Vec<(String, String)> = if file.1.ends_with(".json") {
            match lenient_json(&text) {
                Ok(Value::Object(map)) => map.into_iter().filter_map(|(k, v)| v.as_str().map(|v| (k, v.to_string()))).collect(),
                Ok(_) => vec![],
                Err(error) => {
                    out.invalid.push((file.1.clone(), error.to_string()));
                    vec![]
                }
            }
        } else {
            text.lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect()
        };
        entries_total += pairs.len();
        for (key, value) in pairs {
            let parts: Vec<&str> = key.split('.').collect();
            if parts.len() == 3 && (parts[0] == "item" || parts[0] == "block") {
                let t = thing(&mut things, parts[1], parts[2], "lang");
                if parts[0] == "item" { t.item = true } else { t.block = true }
                if t.name.is_none() || parts[0] == "item" {
                    t.name = Some(value);
                }
            }
        }
    }
    out.lang.entries = entries_total;
    counts.insert("lang entries", entries_total);

    for path in &sounds_json {
        let ns = path.split('/').nth(1).unwrap_or("minecraft");
        match reader.json(path) {
            Ok(Value::Object(map)) => out.sound_events.extend(map.keys().map(|k| format!("{ns}:{k}"))),
            Ok(_) => {}
            Err(error) => out.invalid.push((path.clone(), error.to_string())),
        }
    }
    counts.insert("sound events", out.sound_events.len());

    // Tags.
    for (path, parsed) in tag_files.iter().zip(jar.json_many(&tag_files)) {
        let parts: Vec<&str> = path.split('/').collect();
        let (registry, rest) = if parts[3] == "worldgen" && parts.len() >= 6 { (format!("worldgen/{}", parts[4]), &parts[5..]) } else { (norm_registry(parts[3]), &parts[4..]) };
        let id = format!("{}:{}", parts[1], strip_ext(&rest.join("/")));
        match parsed {
            Ok(json) => {
                let values: Vec<String> = json
                    .get("values")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|v| match v {
                        Value::String(s) => Some(tag_value(s)),
                        obj => obj.get("id").and_then(Value::as_str).map(|s| {
                            let optional = obj.get("required").and_then(Value::as_bool) == Some(false);
                            format!("{}{}", tag_value(s), if optional { "?" } else { "" })
                        }),
                    })
                    .collect();
                if registry == "item" || registry == "block" {
                    for value in &values {
                        let (vns, vid) = split_id(value.trim_end_matches('?'));
                        if !value.starts_with('#') && namespaces.contains_key(vns) {
                            let t = thing(&mut things, vns, vid, "tag");
                            if registry == "item" { t.item = true } else { t.block = true }
                        }
                    }
                }
                out.tags.push(Tag { id, registry, path: path.clone(), replace: json.get("replace").and_then(Value::as_bool).unwrap_or(false), values });
            }
            Err(error) => out.invalid.push((path.clone(), error.to_string())),
        }
    }
    counts.insert("tags", out.tags.len());

    // Loot tables.
    for (path, parsed) in loot_files.iter().zip(jar.json_many(&loot_files)) {
        let parts: Vec<&str> = path.split('/').collect();
        let id = format!("{}:{}", parts[1], strip_ext(&parts[3..].join("/")));
        let kind = if parts.len() > 4 { parts[3].to_string() } else { String::new() };
        match parsed {
            Ok(json) => {
                let mut drops = Vec::new();
                for pool in json.get("pools").and_then(Value::as_array).into_iter().flatten() {
                    for entry in pool.get("entries").and_then(Value::as_array).into_iter().flatten() {
                        loot_entry(entry, &mut drops);
                    }
                }
                drops.sort();
                drops.dedup();
                if kind == "blocks" && parts.len() == 5 {
                    let t = thing(&mut things, parts[1], strip_ext(parts[4]), "loot");
                    t.block = true;
                    t.loot = Some(path.clone());
                }
                out.loot.push(Loot { id, path: path.clone(), kind, drops });
            }
            Err(error) => out.invalid.push((path.clone(), error.to_string())),
        }
    }
    counts.insert("loot tables", out.loot.len());

    // Recipes.
    for (path, parsed) in recipe_files.iter().zip(jar.json_many(&recipe_files)) {
        let parts: Vec<&str> = path.split('/').collect();
        let id = format!("{}:{}", parts[1], strip_ext(&parts[3..].join("/")));
        let recipe = match parsed {
            Ok(json) => parse_recipe(id, path.clone(), &json),
            Err(error) => Recipe { id, path: path.clone(), family: "other", error: Some(error.to_string()), ..Default::default() },
        };
        if let Some(result) = &recipe.result {
            let (rns, rid) = split_id(&result.id);
            if namespaces.contains_key(rns) && rns != "minecraft" {
                thing(&mut things, rns, rid, "recipe").item = true;
            }
        }
        out.recipes.push(recipe);
    }
    counts.insert("recipes", out.recipes.len());
    counts.insert("advancements", out.advancements.len());
    counts.insert("worldgen", out.worldgen.len());

    // Model / blockstate / item definition references, for the warnings pass.
    for (path, parsed) in model_files.iter().zip(jar.json_many(&model_files)) {
        let json = match parsed {
            Ok(json) => json,
            Err(error) => {
                out.invalid.push((path.clone(), error.to_string()));
                continue;
            }
        };
        let folder = path.split('/').nth(2).unwrap_or("");
        if folder == "models" {
            if let Some(parent) = json.get("parent").and_then(Value::as_str) {
                let keys = json.get("textures").and_then(Value::as_object).map(|m| m.keys().cloned().collect()).unwrap_or_default();
                out.asset_refs.push(AssetRef { file: path.clone(), target: "model", id: full_id(parent), keys });
            }
            for (key, value) in json.get("textures").and_then(Value::as_object).into_iter().flatten() {
                let id = value.as_str().or_else(|| value.get("sprite").and_then(Value::as_str));
                if let Some(id) = id.filter(|id| !id.starts_with('#')) {
                    out.asset_refs.push(AssetRef { file: path.clone(), target: "texture", id: full_id(id), keys: vec![key.clone()] });
                }
            }
            for o in json.get("overrides").and_then(Value::as_array).into_iter().flatten() {
                if let Some(id) = o.get("model").and_then(Value::as_str) {
                    out.asset_refs.push(AssetRef { file: path.clone(), target: "model", id: full_id(id), keys: vec![] });
                }
            }
        } else {
            let mut ids = Vec::new();
            model_ids(&json, &mut ids);
            for id in ids {
                out.asset_refs.push(AssetRef { file: path.clone(), target: "model", id: full_id(&id), keys: vec![] });
            }
        }
    }

    out.namespaces = namespaces.into_values().collect();
    // Things only count for namespaces this jar owns (lang keys can name other mods' items).
    let owned: HashSet<&str> = out.namespaces.iter().map(|n| n.name.as_str()).collect();
    // Shared namespaces (minecraft, c, ...) only count when the jar ships a model or blockstate for
    // the id: a mod's data/minecraft recipes and tags don't make vanilla items its own.
    let shared = |ns: &str| matches!(ns, "minecraft" | "c" | "forge" | "neoforge" | "fabric" | "common");
    out.things = things
        .into_values()
        .filter(|t| {
            let ns = split_id(&t.id).0;
            owned.contains(ns) && (!shared(ns) || t.seen.iter().any(|s| matches!(*s, "model" | "blockstate" | "items")))
        })
        .collect();
    counts.insert("items", out.things.iter().filter(|t| t.item).count());
    counts.insert("blocks", out.things.iter().filter(|t| t.block).count());
    out.counts = counts;
    out
}

fn strip_ext(p: &str) -> &str {
    p.rsplit_once('.').map(|(s, _)| s).unwrap_or(p)
}

fn tag_value(s: &str) -> String {
    match s.strip_prefix('#') {
        Some(rest) => format!("#{}", full_id(rest)),
        None => full_id(s),
    }
}

fn thing<'a>(things: &'a mut BTreeMap<String, Thing>, ns: &str, id: &str, seen: &'static str) -> &'a mut Thing {
    let key = format!("{ns}:{id}");
    let t = things.entry(key.clone()).or_insert_with(|| Thing { id: key, ..Default::default() });
    if !t.seen.contains(&seen) {
        t.seen.push(seen);
    }
    t
}

/// Every string under a `model` key (or a special model's `base`).
pub fn model_ids(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                match (key.as_str(), child) {
                    ("model" | "base", Value::String(id)) => out.push(id.clone()),
                    _ => model_ids(child, out),
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|i| model_ids(i, out)),
        _ => {}
    }
}

fn loot_entry(entry: &Value, drops: &mut Vec<String>) {
    let kind = entry.get("type").and_then(Value::as_str).unwrap_or("").trim_start_matches("minecraft:");
    match kind {
        "item" => {
            if let Some(name) = entry.get("name").and_then(Value::as_str) {
                drops.push(full_id(name));
            }
        }
        "tag" => {
            if let Some(name) = entry.get("name").and_then(Value::as_str) {
                drops.push(format!("#{}", full_id(name)));
            }
        }
        _ => {
            for child in entry.get("children").and_then(Value::as_array).into_iter().flatten() {
                loot_entry(child, drops);
            }
        }
    }
}

/// One ingredient in any of its forms: `{item}`, `{tag}`, a list of those, 1.21.2+ strings
/// (`"minecraft:stick"`, `"#minecraft:logs"`) or lists of strings. Custom ingredient types
/// (forge:nbt, fabric:components, ...) fall back to any item/tag/items field inside them.
pub fn ingredient(value: &Value) -> Ingredient {
    match value {
        Value::String(s) => vec![tag_value(s)],
        Value::Array(items) => items.iter().flat_map(ingredient).collect(),
        Value::Object(map) => {
            if let Some(item) = map.get("item").and_then(Value::as_str) {
                vec![full_id(item)]
            } else if let Some(tag) = map.get("tag").and_then(Value::as_str) {
                vec![format!("#{}", full_id(tag))]
            } else if let Some(inner) = map.get("ingredient").or_else(|| map.get("base")).or_else(|| map.get("items")).or_else(|| map.get("children")) {
                ingredient(inner)
            } else {
                vec![]
            }
        }
        _ => vec![],
    }
}

fn stack(value: &Value) -> Option<Stack> {
    match value {
        Value::String(s) => Some(Stack { id: full_id(s), count: 1 }),
        Value::Object(map) => {
            let id = map.get("item").or_else(|| map.get("id")).and_then(Value::as_str)?;
            Some(Stack { id: full_id(id), count: map.get("count").and_then(Value::as_u64).unwrap_or(1) as u32 })
        }
        _ => None,
    }
}

pub fn parse_recipe(id: String, path: String, json: &Value) -> Recipe {
    let kind = json.get("type").and_then(Value::as_str).unwrap_or("").to_string();
    let short = kind.trim_start_matches("minecraft:");
    let mut r = Recipe {
        id,
        path,
        kind: kind.clone(),
        family: "other",
        group: json.get("group").and_then(Value::as_str).filter(|g| !g.is_empty()).map(str::to_string),
        conditional: ["conditions", "forge:conditions", "neoforge:conditions", "fabric:load_conditions"].iter().any(|k| json.get(k).is_some()),
        ..Default::default()
    };
    let is_vanilla = !kind.contains(':') || kind.starts_with("minecraft:");
    match short {
        "crafting_shaped" if is_vanilla => {
            r.family = "shaped";
            let pattern: Vec<String> = json.get("pattern").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.as_str().map(str::to_string)).collect();
            let key = json.get("key").and_then(Value::as_object);
            r.height = pattern.len().min(3) as u8;
            r.width = pattern.iter().map(|p| p.chars().count()).max().unwrap_or(0).min(3) as u8;
            if pattern.is_empty() || key.is_none() {
                r.error = Some("Shaped recipe without a pattern or key".into());
            }
            for row in pattern.iter().take(3) {
                let chars: Vec<char> = row.chars().collect();
                for x in 0..r.width as usize {
                    let c = chars.get(x).copied().unwrap_or(' ');
                    if c == ' ' {
                        r.slots.push(None);
                    } else {
                        match key.and_then(|k| k.get(&c.to_string())) {
                            Some(v) => r.slots.push(Some(ingredient(v))),
                            None => {
                                r.error.get_or_insert_with(|| format!("Pattern symbol '{c}' is not in the key"));
                                r.slots.push(Some(vec![]));
                            }
                        }
                    }
                }
            }
            r.result = json.get("result").and_then(stack);
        }
        "crafting_shapeless" if is_vanilla => {
            r.family = "shapeless";
            r.slots = json.get("ingredients").and_then(Value::as_array).into_iter().flatten().map(|i| Some(ingredient(i))).collect();
            r.result = json.get("result").and_then(stack);
        }
        "smelting" | "blasting" | "smoking" | "campfire_cooking" if is_vanilla => {
            r.family = "cooking";
            r.slots = json.get("ingredient").map(|i| vec![Some(ingredient(i))]).unwrap_or_default();
            r.result = json.get("result").and_then(stack);
            r.cooking_time = json.get("cookingtime").and_then(Value::as_u64).map(|t| t as u32).or(Some(match short {
                "blasting" | "smoking" => 100,
                "campfire_cooking" => 600,
                _ => 200,
            }));
            r.experience = json.get("experience").and_then(Value::as_f64);
        }
        "stonecutting" if is_vanilla => {
            r.family = "stonecutting";
            r.slots = json.get("ingredient").map(|i| vec![Some(ingredient(i))]).unwrap_or_default();
            // Pre-1.20.5: "result": "id" plus a top-level "count".
            r.result = json.get("result").and_then(stack).map(|mut s| {
                if let Some(count) = json.get("count").and_then(Value::as_u64) {
                    s.count = count as u32;
                }
                s
            });
        }
        "smithing_transform" | "smithing_trim" | "smithing" if is_vanilla => {
            r.family = "smithing";
            r.slots = ["template", "base", "addition"].iter().map(|k| json.get(*k).map(ingredient)).collect();
            r.result = json.get("result").and_then(stack);
        }
        s if is_vanilla && (s.starts_with("crafting_special_") || s == "crafting_decorated_pot") => {
            r.family = "special";
        }
        _ => {
            r.family = "other";
            // Best effort for the item index: many modded types still use result/output.
            r.result = json.get("result").or_else(|| json.get("output")).and_then(|v| match v {
                Value::Array(items) => items.first().and_then(stack),
                other => stack(other),
            });
        }
    }
    if short == "crafting_transmute" && is_vanilla {
        // 1.21.2+: input + material -> result (keeps components).
        r.family = "shapeless";
        r.slots = ["input", "material"].iter().filter_map(|k| json.get(*k)).map(|i| Some(ingredient(i))).collect();
        r.result = json.get("result").and_then(stack);
    }
    r
}

/// Every item and tag a recipe names (inputs and result).
pub fn recipe_refs(recipe: &Recipe) -> impl Iterator<Item = &str> {
    recipe.slots.iter().flatten().flatten().map(String::as_str).chain(recipe.result.iter().map(|s| s.id.as_str()))
}
