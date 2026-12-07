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
    /// shaped, shapeless, cooking, stonecutting, smithing, special, machine (a modded type read
    /// from its field names: inputs -> outputs) or other (couldn't read it).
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
    /// Machine: chance on the first result (0-1).
    pub chance: Option<f32>,
    /// Machine: outputs after the first item (byproducts, chance drops, fluids).
    pub extras: Vec<Product>,
    /// Machine: fluid inputs.
    pub fluids: Vec<Product>,
    /// Machine: held or placed items that aren't used up (Farmer's Delight's knife, ...).
    pub tools: Vec<Ingredient>,
    /// Machine: other fields worth showing (time, heat, energy, loops, ...), already worded.
    pub notes: Vec<String>,
    /// The wrapper type when this recipe sat inside one (`porting_lib:conditional`, ...).
    pub wrapper: Option<String>,
    /// Modded types: a block of the type's mod that probably makes it (a name guess).
    pub station: Option<String>,
    /// Mods its load conditions ask for; `a|b` means any of them.
    pub requires: Vec<String>,
}

/// A recipe output or fluid. `amount` is in mB for fluids.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    pub id: String,
    pub count: u32,
    pub chance: Option<f32>,
    pub fluid: bool,
    pub amount: Option<u64>,
    /// Fabric amounts (droplets) as a fraction of a bucket: "⅓", "1½".
    pub bucket: Option<String>,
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

/// Whether a namespace is the jar's own: one of its mod ids, or (no ids, or a second namespace)
/// one with a real set of assets. A handful of files under another mod's namespace (a lang file,
/// a compat texture) and data alone (compat recipes) don't count.
pub fn owns(ns: &Namespace, mod_ids: &[&str]) -> bool {
    mod_ids.contains(&ns.name.as_str()) || ns.assets >= if mod_ids.is_empty() { 1 } else { 16 }
}

pub fn index(jar: &Jar, mod_ids: &[&str]) -> ContentIndex {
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
    // Data-only namespaces are usually compat recipes for another mod (Create's data/quark/), so
    // their results aren't this jar's items. See `owns`.
    let owned: HashSet<&str> = out.namespaces.iter().filter(|n| owns(n, mod_ids)).map(|n| n.name.as_str()).collect();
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
    for recipe in out.recipes.iter_mut().filter(|r| r.kind.contains(':') && !r.kind.starts_with("minecraft:")) {
        recipe.station = guess_station(&recipe.kind, &out.things);
    }
    counts.insert("items", out.things.iter().filter(|t| t.item).count());
    counts.insert("blocks", out.things.iter().filter(|t| t.block).count());
    out.counts = counts;
    out
}

fn strip_ext(p: &str) -> &str {
    p.rsplit_once('.').map(|(s, _)| s).unwrap_or(p)
}

pub fn tag_value(s: &str) -> String {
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

/// Wrappers that hold one ordinary recipe: `{"type": ..., "recipe": {...}}` (Meadow,
/// Forge-style `conditional`) or `{"recipes": [{"conditions": ..., "recipe": {...}}]}` (Porting Lib).
fn unwrap_recipe(json: &Value) -> Option<&Value> {
    let typed = |v: &Value| v.get("type").and_then(Value::as_str).is_some();
    if let Some(inner) = json.get("recipe").filter(|v| typed(v)) {
        return Some(inner);
    }
    let first = json.get("recipes")?.as_array()?.first()?;
    first.get("recipe").filter(|v| typed(v)).or(Some(first).filter(|v| typed(v)))
}

pub fn parse_recipe(id: String, path: String, json: &Value) -> Recipe {
    if let Some(inner) = unwrap_recipe(json) {
        let wrapper = json.get("type").and_then(Value::as_str).unwrap_or("").to_string();
        let mut r = parse_recipe(id, path, inner);
        r.wrapper = Some(wrapper);
        r.conditional = true;
        required_mods(json, &mut r.requires);
        if let Some(first) = json.get("recipes").and_then(|v| v.get(0)) {
            required_mods(first, &mut r.requires);
        }
        return r;
    }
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
    required_mods(json, &mut r.requires);
    let is_vanilla = !kind.contains(':') || kind.starts_with("minecraft:");
    match short {
        "crafting_shaped" if is_vanilla => shaped(&mut r, json, 3),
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
        _ if !is_vanilla && json.get("pattern").is_some() && json.get("key").is_some() => {
            // Modded grids (Create's mechanical crafter goes up to 9x9).
            shaped(&mut r, json, 9);
            r.notes.extend(json.get("acceptMirrored").and_then(Value::as_bool).filter(|m| *m).map(|_| "Can be mirrored".to_string()));
        }
        _ if !is_vanilla => machine(&mut r, json),
        _ => {}
    }
    if short == "crafting_transmute" && is_vanilla {
        // 1.21.2+: input + material -> result (keeps components).
        r.family = "shapeless";
        r.slots = ["input", "material"].iter().filter_map(|k| json.get(*k)).map(|i| Some(ingredient(i))).collect();
        r.result = json.get("result").and_then(stack);
    }
    r
}

fn shaped(r: &mut Recipe, json: &Value, max: usize) {
    r.family = "shaped";
    let pattern: Vec<String> = json.get("pattern").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.as_str().map(str::to_string)).collect();
    let key = json.get("key").and_then(Value::as_object);
    r.height = pattern.len().min(max) as u8;
    r.width = pattern.iter().map(|p| p.chars().count()).max().unwrap_or(0).min(max) as u8;
    if pattern.is_empty() || key.is_none() {
        r.error = Some("Shaped recipe without a pattern or key".into());
    }
    for row in pattern.iter().take(max) {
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

fn as_list(value: &Value) -> Vec<&Value> {
    match value {
        Value::Array(items) => items.iter().collect(),
        other => vec![other],
    }
}

/// Fluid amounts: Fabric mods count droplets (81000 per bucket), Forge counts mB. Anything over a
/// bucket or a multiple of 81 is read as droplets.
fn millibuckets(amount: u64) -> u64 {
    if amount > 1000 || (amount >= 81 && amount % 81 == 0) {
        (amount as f64 / 81.0).round() as u64
    } else {
        amount
    }
}

/// Droplets as a bucket fraction ("⅓", "1½"), when they are an even half, third, quarter or eighth.
fn bucket_fraction(droplets: u64) -> Option<String> {
    let (n, d) = [1u64, 2, 3, 4, 8].iter().find(|d| (droplets * **d) % 81000 == 0).map(|d| (droplets * d / 81000, *d))?;
    let (whole, rest) = (n / d, n % d);
    let part = match (rest, d) {
        (0, _) => "",
        (1, 2) => "½",
        (1, 3) => "⅓",
        (2, 3) => "⅔",
        (1, 4) => "¼",
        (3, 4) => "¾",
        (1, 8) => "⅛",
        (3, 8) => "⅜",
        (5, 8) => "⅝",
        (7, 8) => "⅞",
        _ => return None,
    };
    Some(if whole == 0 { part.to_string() } else { format!("{whole}{part}") })
}

fn fluid(value: &Value) -> Option<Product> {
    let id = value.get("fluid").and_then(Value::as_str).map(full_id).or_else(|| value.get("fluidTag").and_then(Value::as_str).map(|t| format!("#{}", full_id(t))))?;
    let raw = value.get("amount").and_then(Value::as_u64);
    let bucket = raw.filter(|a| millibuckets(*a) != *a).and_then(bucket_fraction);
    Some(Product { id, count: 1, fluid: true, amount: raw.map(millibuckets), bucket, ..Default::default() })
}

/// Mods a recipe's load conditions ask for (Fabric, Forge, NeoForge; `and` is followed, `not`
/// and other conditions are ignored). Each entry is one requirement; `a|b` = any of them.
fn required_mods(json: &Value, out: &mut Vec<String>) {
    fn walk(c: &Value, out: &mut Vec<String>) {
        let kind = c.get("condition").or_else(|| c.get("type")).and_then(Value::as_str).unwrap_or("");
        let strings = |v: Option<&Value>| -> Vec<String> { v.map(as_list).unwrap_or_default().into_iter().filter_map(|s| s.as_str().map(str::to_string)).collect() };
        match kind.rsplit(':').next().unwrap_or("") {
            "all_mods_loaded" => out.extend(strings(c.get("values"))),
            "any_mods_loaded" => out.extend(Some(strings(c.get("values")).join("|")).filter(|s| !s.is_empty())),
            "mod_loaded" => out.extend(c.get("modid").or_else(|| c.get("mod")).and_then(Value::as_str).map(str::to_string)),
            "and" => c.get("values").or_else(|| c.get("conditions")).map(as_list).unwrap_or_default().into_iter().for_each(|v| walk(v, out)),
            _ => {}
        }
    }
    for key in ["conditions", "forge:conditions", "neoforge:conditions", "fabric:load_conditions"] {
        json.get(key).map(as_list).unwrap_or_default().into_iter().for_each(|c| walk(c, out));
    }
    out.retain(|m| m != "minecraft");
    out.dedup();
}

/// One output in the shapes mods use: `"id"`, `{item|id, count, chance}`, Immersive
/// Engineering's `{output: {...}, chance}` and `{base_ingredient: {...}}`, or a fluid.
fn products(value: &Value, out: &mut Vec<Product>) {
    match value {
        Value::Array(items) => items.iter().for_each(|v| products(v, out)),
        Value::String(s) => out.push(Product { id: full_id(s), count: 1, ..Default::default() }),
        Value::Object(map) => {
            if let Some(f) = fluid(value) {
                out.push(f);
                return;
            }
            let chance = map.get("chance").and_then(Value::as_f64).map(|c| c as f32);
            let count = map.get("count").and_then(Value::as_u64).unwrap_or(1) as u32;
            let id = map.get("item").or_else(|| map.get("id")).and_then(Value::as_str).map(full_id);
            let id = id.or_else(|| map.get("base_ingredient").or_else(|| map.get("tag").map(|_| value)).and_then(|v| ingredient(v).into_iter().next()));
            if let Some(id) = id {
                out.push(Product { id, count, chance, ..Default::default() });
            } else if let Some(inner) = map.get("output").or_else(|| map.get("result")) {
                let at = out.len();
                products(inner, out);
                if let (Some(c), Some(p)) = (chance, out.get_mut(at)) {
                    p.chance = Some(c);
                }
            }
        }
        _ => {}
    }
}

fn ticks(value: Option<&Value>) -> Option<u32> {
    value.and_then(Value::as_u64).map(|t| t as u32)
}

/// A modded recipe type read from common field names. Covers Create, Farmer's Delight, the Let's
/// Do mods, Immersive Engineering and most others; anything without both inputs and outputs is
/// left as `other` (the card shows its JSON).
fn machine(r: &mut Recipe, json: &Value) {
    for key in ["center", "ingredients", "ingredient", "input", "inputs", "inputItem", "offerings"] {
        for item in json.get(key).map(as_list).unwrap_or_default() {
            if let Some(f) = fluid(item) {
                r.fluids.push(f);
                continue;
            }
            let ing = ingredient(item);
            if !ing.is_empty() {
                r.slots.push(Some(ing));
            }
        }
    }
    // Farm & Charm: a bowl or jar the meal goes into.
    if let Some(container) = json.get("container").and_then(|c| c.get("item")).map(ingredient).filter(|c| !c.is_empty()) {
        r.slots.push(Some(container));
    }
    for key in ["tool", "catalyst"] {
        if let Some(tool) = json.get(key) {
            let ing = ingredient(tool);
            if !ing.is_empty() {
                r.tools.push(ing);
            } else if let Some(action) = tool.get("action").and_then(Value::as_str) {
                r.notes.push(format!("Tool: {}", action.split('_').next().unwrap_or(action)));
            }
        }
    }
    let mut out = Vec::new();
    for key in ["results", "result", "output", "outputs", "outputItem"] {
        if let Some(v) = json.get(key) {
            products(v, &mut out);
        }
    }
    if let (Some(first), Some(n)) = (out.first_mut(), json.get("outputAmount").or_else(|| json.get("count")).and_then(Value::as_u64)) {
        if first.count == 1 {
            first.count = n as u32;
        }
    }
    if let Some(v) = json.get("secondaries") {
        products(v, &mut out);
    }
    // Create's sequenced assembly weighs its outcomes instead of giving chances.
    let total: f32 = out.iter().filter_map(|p| p.chance).sum();
    if out.iter().any(|p| p.chance.is_some_and(|c| c > 1.0)) && total > 0.0 {
        out.iter_mut().for_each(|p| p.chance = p.chance.map(|c| c / total));
    }
    out.iter_mut().filter(|p| p.chance.is_some_and(|c| c >= 1.0)).for_each(|p| p.chance = None);
    if r.slots.is_empty() && r.fluids.is_empty() || out.is_empty() {
        // Not an item recipe we can read; keep the result for the item index.
        r.slots.clear();
        r.fluids.clear();
        r.tools.clear();
        r.notes.clear();
        r.result = out.into_iter().find(|p| !p.fluid).map(|p| Stack { id: p.id, count: p.count });
        return;
    }
    r.family = "machine";
    if let Some(i) = out.iter().position(|p| !p.fluid) {
        let first = out.remove(i);
        r.chance = first.chance;
        r.result = Some(Stack { id: first.id, count: first.count });
    }
    r.extras = out;
    r.cooking_time = ["processingTime", "processing_time", "cookingtime", "cookingTime", "crafting_duration", "duration", "time"].iter().find_map(|k| ticks(json.get(*k)));
    r.experience = json.get("experience").and_then(Value::as_f64).filter(|x| *x > 0.0);
    match json.get("heatRequirement").and_then(Value::as_str) {
        Some("heated") => r.notes.push("Heated".into()),
        Some("superheated") => r.notes.push("Superheated".into()),
        _ => {}
    }
    if let Some(heat) = json.get("heat_needed").map(as_list).and_then(|h| h.first().and_then(|v| v.get("amount")).and_then(Value::as_u64)) {
        r.notes.push(format!("Heat {heat}"));
    }
    if let Some(loops) = json.get("loops").and_then(Value::as_u64).filter(|l| *l > 1) {
        r.notes.push(format!("{loops} loops"));
    }
    let steps: Vec<&str> = json.get("sequence").and_then(Value::as_array).into_iter().flatten().filter_map(|s| s.get("type").and_then(Value::as_str)).map(|t| split_id(t).1).collect();
    if !steps.is_empty() {
        r.notes.push(format!("Steps: {}", steps.join(", ").replace('_', " ")));
    }
    if let Some(juice) = json.get("juice") {
        if let Some(kind) = juice.get("type").and_then(Value::as_str) {
            let amount = juice.get("amount").and_then(Value::as_u64).map(|a| format!("{a} × ")).unwrap_or_default();
            r.notes.push(format!("{amount}{} juice", kind.replace('_', " ")));
        }
    }
    if json.get("wine_bottle").and_then(|w| w.get("required")).and_then(Value::as_bool) == Some(true) {
        r.notes.push("Needs a wine bottle".into());
    }
    if let Some(material) = json.get("material").and_then(Value::as_str) {
        r.notes.push(format!("{} or better", material.to_lowercase()));
    }
    if let Some(energy) = json.get("energy").or_else(|| json.get("energy_cost")).and_then(Value::as_u64) {
        r.notes.push(format!("{energy} energy"));
    }
    if let Some(n) = json.get("ingredient_count").and_then(Value::as_u64).filter(|n| *n > 1) {
        r.notes.push(format!("Takes {n} of the input"));
    }
    if json.get("keepHeldItem").and_then(Value::as_bool) == Some(true) {
        r.notes.push("Keeps the held item".into());
    }
    if json.get("requiresLearning").and_then(Value::as_bool) == Some(true) {
        r.notes.push("Must be learned first".into());
    }
}

/// Recipe types whose block name doesn't follow from the type.
const STATIONS: &[(&str, &str)] = &[
    ("create:mixing", "create:mechanical_mixer"),
    ("create:compacting", "create:mechanical_press"),
    ("create:pressing", "create:mechanical_press"),
    ("create:crushing", "create:crushing_wheel"),
    ("create:milling", "create:millstone"),
    ("create:cutting", "create:mechanical_saw"),
    ("create:deploying", "create:deployer"),
    ("create:item_application", "create:deployer"),
    ("create:filling", "create:spout"),
    ("create:emptying", "create:item_drain"),
    ("create:splashing", "create:encased_fan"),
    ("create:haunting", "create:encased_fan"),
    ("create:mechanical_crafting", "create:mechanical_crafter"),
    ("create:sandpaper_polishing", "create:sand_paper"),
    ("farmersdelight:cooking", "farmersdelight:cooking_pot"),
    ("farmersdelight:cutting", "farmersdelight:cutting_board"),
    ("vinery:wine_fermentation", "vinery:fermentation_barrel"),
];

const STATION_WORDS: &[&str] = &[
    "table", "bench", "station", "pot", "board", "barrel", "press", "mixer", "kettle", "stove", "oven", "mill", "kiln", "cauldron", "mortar", "roaster", "crafter", "cutter", "saw", "furnace", "basin", "bowl", "altar", "pedestal", "machine", "keg", "grill", "pan", "skillet", "crusher", "mincer", "anvil", "workbench",
];

/// Guesses the block that runs a modded recipe type from the blocks the type's mod adds: an id
/// that is or contains the type name, else one sharing a word stem ("cooking" -> "cook"),
/// preferring blocks and names that sound like a station. None when nothing scores.
pub fn guess_station(kind: &str, things: &[Thing]) -> Option<String> {
    if let Some((_, id)) = STATIONS.iter().find(|(k, _)| *k == kind) {
        return Some(id.to_string());
    }
    let (ns, path) = split_id(kind);
    if path.is_empty() || ns == "minecraft" {
        return None;
    }
    let mut stems: Vec<String> = Vec::new();
    for word in path.split(['_', '/']).filter(|w| w.len() >= 3) {
        stems.push(word.to_string());
        for suffix in ["ation", "ing", "er"] {
            if let Some(stem) = word.strip_suffix(suffix).filter(|s| s.len() >= 3) {
                stems.push(stem.to_string());
            }
        }
    }
    let prefix = format!("{ns}:");
    let mut best: Option<(i32, &str)> = None;
    for t in things.iter().filter(|t| t.block && t.id.starts_with(&prefix)) {
        let id = &t.id[prefix.len()..];
        let stationy = id.split('_').any(|w| STATION_WORDS.iter().any(|s| w == *s || (s.len() >= 4 && w.contains(s))));
        let mut score = if id == path {
            100
        } else if stationy && id.contains(path) {
            80
        } else if stationy && stems.iter().any(|s| id.split('_').any(|w| w.starts_with(s.as_str()))) {
            // A shared stem alone is too loose (item_copying -> item_drain), so it needs a name
            // that sounds like a workstation.
            50
        } else {
            continue;
        };
        if stationy {
            score += 20;
        }
        let better = match best {
            None => true,
            Some((s, b)) => score > s || (score == s && id.len() < b.len()),
        };
        if better {
            best = Some((score, id));
        }
    }
    best.map(|(_, id)| format!("{prefix}{id}"))
}

/// Every item and tag a recipe names (inputs and result).
pub fn recipe_refs(recipe: &Recipe) -> impl Iterator<Item = &str> {
    let extras = recipe.extras.iter().filter(|p| !p.fluid).map(|p| p.id.as_str());
    recipe.slots.iter().flatten().chain(recipe.tools.iter()).flatten().map(String::as_str).chain(recipe.result.iter().map(|s| s.id.as_str())).chain(extras)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Real recipe files from Homestead (Create Fabric, Porting Lib, Farmer's Delight, Immersive
    /// Engineering compat) that used to show only "not a vanilla recipe type".
    #[test]
    fn modded_recipe_types_are_read_from_their_fields() {
        let parse = |j: Value| parse_recipe("t:r".into(), "data/t/recipes/r.json".into(), &j);

        let filling = parse(json!({"type": "create:filling", "ingredients": [{"item": "minecraft:glass_bottle"}, {"amount": 27000, "fluid": "create:tea", "nbt": {}}], "results": [{"item": "create:builders_tea"}]}));
        assert_eq!(filling.family, "machine");
        assert_eq!(filling.slots, vec![Some(vec!["minecraft:glass_bottle".to_string()])]);
        assert_eq!((filling.fluids[0].id.as_str(), filling.fluids[0].amount), ("create:tea", Some(333)), "Fabric droplets in mB");
        assert_eq!(filling.result.unwrap().id, "create:builders_tea");

        // Sequenced assembly weighs outcomes; the card shows chances.
        let seq = parse(json!({"type": "create:sequenced_assembly", "ingredient": {"tag": "c:gold_plates"}, "loops": 5, "results": [{"chance": 120.0, "item": "create:precision_mechanism"}, {"chance": 8.0, "item": "create:golden_sheet"}, {"chance": 8.0, "item": "create:andesite_alloy"}, {"chance": 5.0, "item": "create:cogwheel"}, {"chance": 3.0, "item": "minecraft:gold_nugget"}, {"chance": 2.0, "item": "create:shaft"}, {"chance": 2.0, "item": "create:crushed_raw_gold"}, {"chance": 1.0, "item": "minecraft:iron_ingot"}, {"chance": 1.0, "item": "minecraft:clock"}], "sequence": [{"type": "create:deploying"}, {"type": "create:deploying"}, {"type": "create:deploying"}]}));
        assert!((seq.chance.unwrap() - 0.8).abs() < 0.01);
        assert_eq!(seq.extras.len(), 8);
        assert!(seq.notes.contains(&"5 loops".to_string()) && seq.notes.contains(&"Steps: deploying, deploying, deploying".to_string()));

        let wrapped = parse(json!({"type": "porting_lib:conditional", "recipes": [{"fabric:load_conditions": [{"condition": "copycats:feature_enabled"}], "recipe": {"type": "minecraft:stonecutting", "count": 4, "ingredient": {"tag": "c:zinc_ingots"}, "result": "copycats:copycat_beam"}}]}));
        assert_eq!((wrapped.family, wrapped.wrapper.as_deref(), wrapped.conditional), ("stonecutting", Some("porting_lib:conditional"), true));
        assert_eq!(wrapped.result.unwrap().count, 4);

        let cutting = parse(json!({"type": "farmersdelight:cutting", "ingredients": [{"item": "minecraft:cake"}], "result": [{"item": "farmersdelight:cake_slice", "count": 7}], "tool": {"tag": "c:tools/knives"}}));
        assert_eq!(cutting.tools, vec![vec!["#c:tools/knives".to_string()]]);
        assert_eq!(cutting.result.unwrap().count, 7);

        let crusher = parse(json!({"type": "immersiveengineering:crusher", "secondaries": [{"chance": 0.5, "output": {"item": "minecraft:red_dye"}}], "result": {"base_ingredient": {"item": "minecraft:beetroot_seeds"}}, "input": {"item": "farmersdelight:wild_beetroots"}, "energy": 3200}));
        assert_eq!(crusher.result.unwrap().id, "minecraft:beetroot_seeds");
        assert_eq!((crusher.extras[0].id.as_str(), crusher.extras[0].chance), ("minecraft:red_dye", Some(0.5)));

        let station = |kind: &str, ids: &[&str]| guess_station(kind, &ids.iter().map(|id| Thing { id: id.to_string(), block: true, ..Default::default() }).collect::<Vec<_>>());
        assert_eq!(station("vinery:apple_mashing", &["vinery:apple_press", "vinery:apple_juice"]).as_deref(), Some("vinery:apple_press"));
        assert_eq!(station("create:item_copying", &["create:item_drain", "create:item_vault"]), None, "a shared word alone isn't a station");
    }
}
