//! DEMO (VES-242): warnings for one mod. Its "world" is what this jar (nested jars included)
//! and the client jar provide: mod ids, asset paths, items, blocks and tags. References into
//! other mods' namespaces are counted as unverified, never flagged.

use super::content::{full_id, recipe_refs, split_id};
use super::jar::Jar;
use super::meta::ModMeta;
use super::{versions, Indexed, JarReport};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::cell::RefCell;
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::Instant;

const LIST_CAP: usize = 400;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub file: String,
    pub version: Option<String>,
    /// Nested jar path, when the id comes from jar-in-jar.
    pub nested: Option<String>,
}

pub struct World {
    pub items: HashSet<String>,
    pub blocks: HashSet<String>,
    /// `registry|ns:id`.
    pub tags: HashSet<String>,
    pub provided: HashMap<String, Vec<Provider>>,
}

/// The metadata the instance's loader reads from this jar (Quilt also reads Fabric's,
/// NeoForge 1.20.1 still reads mods.toml).
pub fn active<'a>(metas: &'a [ModMeta], loader: &Option<String>) -> Vec<&'a ModMeta> {
    let order: &[&str] = match loader.as_deref() {
        Some("fabric") => &["fabric"],
        Some("quilt") => &["quilt", "fabric"],
        Some("forge") => &["forge", "legacy-forge"],
        Some("neoforge") => &["neoforge", "forge"],
        _ => &["fabric", "quilt", "neoforge", "forge", "legacy-forge"],
    };
    for kind in order {
        let found: Vec<&ModMeta> = metas.iter().filter(|m| m.loader == *kind && !m.id.is_empty()).collect();
        if !found.is_empty() {
            return found;
        }
    }
    vec![]
}

fn walk_reports<'a>(report: &'a JarReport, parent: Option<&'a str>, out: &mut Vec<(&'a JarReport, Option<&'a str>)>) {
    out.push((report, parent));
    for nested in &report.nested {
        walk_reports(nested, Some(&nested.file), out);
    }
}

/// What the client jar provides, for the problems check: its ids only (the full content index
/// it is built from is dropped). Shared between sessions on the same version while any is open.
pub struct VanillaWorld {
    pub jar: Arc<Jar>,
    pub items: HashSet<String>,
    pub blocks: HashSet<String>,
    pub tags: HashSet<String>,
}

pub fn vanilla_world(version: &str, jar: &Arc<Jar>) -> Arc<VanillaWorld> {
    static CACHE: LazyLock<Mutex<HashMap<String, Weak<VanillaWorld>>>> = LazyLock::new(Default::default);
    if let Some(hit) = CACHE.lock().ok().and_then(|c| c.get(version).and_then(Weak::upgrade)).filter(|w| Arc::ptr_eq(&w.jar, jar)) {
        return hit;
    }
    let content = super::content::index(jar, &["minecraft"]);
    let world = Arc::new(VanillaWorld {
        jar: jar.clone(),
        items: content.things.iter().filter(|t| t.item).map(|t| t.id.clone()).collect(),
        blocks: content.things.iter().filter(|t| t.block).map(|t| t.id.clone()).collect(),
        tags: content.tags.iter().map(|t| format!("{}|{}", t.registry, t.id)).collect(),
    });
    if let Ok(mut cache) = CACHE.lock() {
        cache.retain(|_, w| w.strong_count() > 0);
        cache.insert(version.to_string(), Arc::downgrade(&world));
    }
    world
}

impl World {
    pub fn build(file: &str, indexed: &Indexed, vanilla: Option<&VanillaWorld>, loader: &Option<String>) -> World {
        let mut world = World { items: HashSet::new(), blocks: HashSet::new(), tags: HashSet::new(), provided: HashMap::new() };
        let add_content = |world: &mut World, report: &JarReport| {
            for t in &report.content.things {
                if t.item { world.items.insert(t.id.clone()); }
                if t.block { world.blocks.insert(t.id.clone()); }
            }
            for tag in &report.content.tags {
                world.tags.insert(format!("{}|{}", tag.registry, tag.id));
            }
        };
        if let Some(v) = vanilla {
            world.items.extend(v.items.iter().cloned());
            world.blocks.extend(v.blocks.iter().cloned());
            world.tags.extend(v.tags.iter().cloned());
        }
        {
            let mut reports = Vec::new();
            walk_reports(&indexed.report, None, &mut reports);
            for (report, nested) in reports {
                add_content(&mut world, report);
                for meta in active(&report.metas, loader) {
                    let provider = Provider { file: file.to_string(), version: meta.version.clone(), nested: nested.map(str::to_string) };
                    for id in std::iter::once(&meta.id).chain(meta.provides.iter()) {
                        world.provided.entry(id.clone()).or_default().push(provider.clone());
                    }
                }
            }
        }
        world
    }
}

/// Finds assets across this jar (and its nested jars) and the client jar. A nested jar that
/// a lookup lands in is opened once and kept only for this resolver's lifetime (one call).
pub struct Resolver<'a> {
    own: &'a Indexed,
    vanilla: Option<Arc<Jar>>,
    opened: RefCell<HashMap<usize, Arc<Jar>>>,
    /// Other mods' jars, by asset namespace, once the instance world is built.
    others: Option<Arc<super::world::InstanceWorld>>,
    opened_ns: RefCell<HashMap<String, Option<Arc<Jar>>>>,
}

impl<'a> Resolver<'a> {
    pub fn new(own: &'a Indexed, vanilla: Option<Arc<Jar>>, others: Option<Arc<super::world::InstanceWorld>>) -> Self {
        Resolver { own, vanilla, opened: RefCell::default(), others, opened_ns: RefCell::default() }
    }

    pub fn find(&self, path: &str) -> Option<Arc<Jar>> {
        if self.own.jar.contains(path) {
            return Some(self.own.jar.clone());
        }
        if let Some(index) = self.own.nested.iter().position(|n| n.assets.contains(path)) {
            if let Some(jar) = self.opened.borrow().get(&index) {
                return Some(jar.clone());
            }
            let jar = super::open_nested(&self.own.jar, &self.own.nested[index].chain).ok()?;
            self.opened.borrow_mut().insert(index, jar.clone());
            return Some(jar);
        }
        if let Some(v) = self.vanilla.as_ref().filter(|v| v.contains(path)) {
            return Some(v.clone());
        }
        // Another mod's jar, by the path's asset namespace (opened once per call).
        let others = self.others.as_ref()?;
        let ns = path.strip_prefix("assets/")?.split('/').next()?;
        let jar = self.opened_ns.borrow_mut().entry(ns.to_string()).or_insert_with(|| others.open_assets(ns)).clone()?;
        jar.contains(path).then_some(jar)
    }

    fn json(&self, path: &str) -> Option<Value> {
        self.find(path)?.reader().json(path).ok()
    }

    /// (jar, texture path) for an item's inventory icon. Flat: a 3D block shows one face.
    pub fn icon(&self, id: &str) -> Option<(Arc<Jar>, String)> {
        let (ns, path) = split_id(id);
        let mut model = None;
        if let Some(def) = self.json(&format!("assets/{ns}/items/{path}.json")) {
            let mut ids = Vec::new();
            super::content::model_ids(&def, &mut ids);
            model = ids.into_iter().next().map(|m| full_id(&m));
        }
        if model.is_none() && self.find(&format!("assets/{ns}/models/item/{path}.json")).is_some() {
            model = Some(format!("{ns}:item/{path}"));
        }
        if model.is_none() {
            if let Some(state) = self.json(&format!("assets/{ns}/blockstates/{path}.json")) {
                let mut ids = Vec::new();
                super::content::model_ids(&state, &mut ids);
                model = ids.into_iter().next().map(|m| full_id(&m));
            }
        }
        let mut current = model?;
        let mut textures: HashMap<String, String> = HashMap::new();
        for _ in 0..16 {
            let (mns, mpath) = split_id(&current);
            if mpath.starts_with("builtin/") {
                break;
            }
            let Some(json) = self.json(&format!("assets/{mns}/models/{mpath}.json")) else { break };
            for (key, value) in json.get("textures").and_then(Value::as_object).into_iter().flatten() {
                let v = value.as_str().or_else(|| value.get("sprite").and_then(Value::as_str));
                if let Some(v) = v {
                    textures.entry(key.clone()).or_insert_with(|| v.to_string());
                }
            }
            match json.get("parent").and_then(Value::as_str) {
                Some(parent) => current = full_id(parent),
                None => break,
            }
        }
        let resolve = |key: &str| {
            let mut value = textures.get(key)?.clone();
            for _ in 0..16 {
                match value.strip_prefix('#') {
                    Some(next) => value = textures.get(next)?.clone(),
                    None => return Some(value),
                }
            }
            None
        };
        let keys = ["layer0", "all", "side", "texture", "front", "top", "end", "cross", "plant", "particle"];
        let texture = keys.iter().find_map(|k| resolve(k)).or_else(|| textures.keys().find_map(|k| resolve(k)))?;
        let (tns, tpath) = split_id(&texture);
        let file = format!("assets/{tns}/textures/{tpath}.png");
        self.find(&file).map(|jar| (jar, file))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Warning {
    /// missing-texture, missing-model, no-model, broken-recipe, unmet-dependency,
    /// incompatible, version-mismatch, wrong-loader, invalid-file.
    pub kind: &'static str,
    /// "error", "warning" or "info".
    pub severity: &'static str,
    pub message: String,
    pub file: Option<String>,
    pub reference: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Warnings {
    pub list: Vec<Warning>,
    pub counts: BTreeMap<&'static str, usize>,
    /// References into other mods' namespaces or the loader's jar, which this view does not open.
    pub unverified: usize,
    /// Missing references inside files the game never loads (a blockstate or item model for
    /// something the mod no longer registers), not flagged.
    pub unused: usize,
    pub vanilla_checked: bool,
    pub millis: u64,
    /// (kind, file, reference) already reported: a blockstate naming one model in 12 variants
    /// is one problem.
    #[serde(skip)]
    seen: HashSet<(&'static str, Option<String>, Option<String>)>,
}

impl Warnings {
    pub fn push(&mut self, kind: &'static str, severity: &'static str, message: String, file: Option<&str>, reference: Option<&str>) {
        if !self.seen.insert((kind, file.map(str::to_string), reference.map(str::to_string))) {
            return;
        }
        *self.counts.entry(kind).or_default() += 1;
        if self.list.len() < LIST_CAP {
            self.list.push(Warning { kind, severity, message, file: file.map(str::to_string), reference: reference.map(str::to_string) });
        }
    }
}

/// Namespaces provided by the loader jar (not in the mods folder), so never verifiable here.
fn loader_namespace(ns: &str, loader: &Option<String>) -> bool {
    match loader.as_deref() {
        Some("forge") => matches!(ns, "forge" | "c"),
        Some("neoforge") => matches!(ns, "neoforge" | "c" | "forge"),
        _ => false,
    }
}

pub fn warnings_for(indexed: &Indexed, loader: &Option<String>, minecraft: &str, vanilla: Option<&VanillaWorld>) -> Warnings {
    let started = Instant::now();
    let world = &World::build(&indexed.report.file, indexed, vanilla, loader);
    let vanilla_has = |path: &str| vanilla.is_some_and(|v| v.jar.contains(path));
    let mut w = Warnings { vanilla_checked: vanilla.is_some(), ..Default::default() };
    // Compat recipes under data/<other mod>/ name that mod's items; see `content::owns`.
    let ids: Vec<&str> = indexed.report.metas.iter().map(|m| m.id.as_str()).filter(|id| !id.is_empty()).collect();
    let own_ns: HashSet<&str> = indexed.report.content.namespaces.iter().filter(|n| super::content::owns(n, &ids)).map(|n| n.name.as_str()).chain(ids.iter().copied()).collect();
    // Something we can't see might provide it: another mod or the loader.
    let unknowable = |ns: &str| loader_namespace(ns, loader) || (ns == "minecraft" && vanilla.is_none()) || (ns != "minecraft" && !own_ns.contains(ns));
    let report = &indexed.report;

    // Metadata: loader, Minecraft version, dependencies.
    let active = active(&report.metas, loader);
    if active.is_empty() && !report.metas.is_empty() {
        // A file for this loader that failed to parse is a broken file, not the wrong loader.
        let unreadable: Vec<&ModMeta> = report.metas.iter().filter(|m| m.id.is_empty() && loader.as_deref().is_none_or(|l| m.loader == l || (l == "quilt" && m.loader == "fabric"))).collect();
        if !unreadable.is_empty() {
            for meta in unreadable {
                let why = meta.warnings.first().cloned().unwrap_or_else(|| "no mod id".into());
                w.push("invalid-file", "error", format!("{} could not be read: {why}", meta.source), Some(meta.source), None);
            }
        } else {
            let formats: Vec<&str> = report.metas.iter().map(|m| m.loader).collect();
            w.push("wrong-loader", "error", format!("No metadata for {} (has {})", loader.as_deref().unwrap_or("this loader"), formats.join(", ")), None, None);
        }
    }
    if let Some(error) = &report.error {
        w.push("wrong-loader", "warning", error.clone(), None, None);
    }
    for meta in &active {
        for warning in &meta.warnings {
            let severity = if warning.to_ascii_lowercase().contains("icon") { "info" } else { "warning" };
            w.push("invalid-file", severity, warning.clone(), Some(meta.source), None);
        }
        if let Some(range) = &meta.minecraft {
            if versions::satisfies(minecraft, range) == Some(false) {
                w.push("version-mismatch", "error", format!("{} wants Minecraft {range}; instance is {minecraft}", meta.id), Some(meta.source), Some("minecraft"));
            }
        }
        for dep in &meta.dependencies {
            if matches!(dep.id.as_str(), "minecraft" | "java" | "fabricloader" | "fabric-loader" | "quilt_loader" | "forge" | "neoforge" | "javafml") {
                continue;
            }
            let providers = world.provided.get(&dep.id);
            match dep.kind {
                "required" => match providers {
                    None => w.unverified += 1,
                    Some(list) => {
                        if let Some(range) = &dep.range {
                            let checks: Vec<Option<bool>> = list.iter().map(|p| p.version.as_deref().and_then(|v| versions::satisfies(v, range))).collect();
                            if !checks.is_empty() && checks.iter().all(|c| *c == Some(false)) {
                                let have: Vec<String> = list.iter().filter_map(|p| p.version.clone()).collect();
                                w.push("unmet-dependency", "error", format!("{} requires {} {range}; installed {}", meta.id, dep.id, have.join(", ")), Some(meta.source), Some(&dep.id));
                            }
                        }
                    }
                },
                "incompatible" => {
                    if let Some(list) = providers {
                        let hit = list.iter().any(|p| dep.range.as_deref().map(|r| p.version.as_deref().and_then(|v| versions::satisfies(v, r)) != Some(false)).unwrap_or(true));
                        if hit && dep.id != meta.id {
                            w.push("incompatible", "error", format!("{} is incompatible with {}{}, which is installed", meta.id, dep.id, dep.range.as_deref().map(|r| format!(" {r}")).unwrap_or_default()), Some(meta.source), Some(&dep.id));
                        }
                    }
                }
                _ => {}
            }
        }
    }

    // Assets.
    let mut reports = Vec::new();
    walk_reports(report, None, &mut reports);
    let own_assets = |path: &str| indexed.has_asset(path) || vanilla_has(path);
    // What the game actually loads: blockstates of registered blocks and models of registered
    // items. Registration lives in code, so use the data as evidence: a block has a loot table
    // or is in a block tag; an item is in a recipe, a tag or a loot table. Leftover files (a
    // blockstate for a block that became an item, an item model for a removed item) have none.
    let mut blocks_in_use: HashSet<&str> = HashSet::new();
    let mut items_in_use: HashSet<&str> = HashSet::new();
    for (r, _) in &reports {
        for t in &r.content.things {
            if t.loot.is_some() {
                blocks_in_use.insert(&t.id);
            }
            if t.seen.iter().any(|s| matches!(*s, "recipe" | "tag" | "loot")) {
                items_in_use.insert(&t.id);
            }
        }
        for tag in r.content.tags.iter().filter(|t| t.registry == "block") {
            blocks_in_use.extend(tag.values.iter().map(|v| v.trim_end_matches('?')).filter(|v| !v.starts_with('#')));
        }
    }
    let unused_file = |file: &str| {
        let parts: Vec<&str> = file.split('/').collect();
        let id = |stem: &str| format!("{}:{}", parts[1], stem.trim_end_matches(".json"));
        match parts.as_slice() {
            ["assets", _, "blockstates", stem] => !blocks_in_use.contains(id(stem).as_str()),
            ["assets", _, "models", "item", stem] | ["assets", _, "items", stem] => !items_in_use.contains(id(stem).as_str()),
            _ => false,
        }
    };
    let mut unused_refs: HashSet<(&str, &str)> = HashSet::new();
    // Template models: a parent's placeholder texture never shows when every model built on it
    // sets that variable itself (Vinery's drawer.json names drawer_side; each drawer replaces it).
    let mut children: HashMap<String, Vec<&[String]>> = HashMap::new();
    for (r, _) in &reports {
        for a in r.content.asset_refs.iter().filter(|a| a.target == "model" && a.file.contains("/models/")) {
            let (ns, p) = split_id(&a.id);
            children.entry(format!("assets/{ns}/models/{p}.json")).or_default().push(&a.keys);
        }
    }
    // Model files anything in the jar names (blockstate, item definition, parent, override).
    let named_models: HashSet<String> = reports
        .iter()
        .flat_map(|(r, _)| r.content.asset_refs.iter())
        .filter(|a| a.target == "model")
        .map(|a| {
            let (ns, p) = split_id(&a.id);
            format!("assets/{ns}/models/{p}.json")
        })
        .collect();
    let overridden = |file: &str, key: &str| children.get(file).is_some_and(|kids| kids.iter().all(|k| k.iter().any(|x| x == key)));
    for (r, _) in &reports {
        for (file, error) in &r.content.invalid {
            w.push("invalid-file", "warning", format!("Not valid: {error}"), Some(file), None);
        }
        for asset in &r.content.asset_refs {
            let (ns, p) = split_id(&asset.id);
            if p.starts_with("builtin/") {
                continue;
            }
            let path = if asset.target == "model" { format!("assets/{ns}/models/{p}.json") } else { format!("assets/{ns}/textures/{p}.png") };
            if own_assets(&path) {
                continue;
            }
            if unknowable(ns) {
                w.unverified += 1;
                continue;
            }
            // Trim and other atlas-generated sprites are not files; don't flag them.
            if asset.target == "texture" && p.starts_with("trims/") {
                continue;
            }
            if unused_file(&asset.file) || (asset.target == "texture" && asset.keys.first().is_some_and(|k| overridden(&asset.file, k))) {
                unused_refs.insert((&asset.file, &asset.id));
                continue;
            }
            let kind = if asset.target == "model" { "missing-model" } else { "missing-texture" };
            let what = if kind == "missing-model" { "Model" } else { "Texture" };
            // A block model no file in the jar points at is either a leftover or loaded from
            // code (Create's partial models): can't tell which, so it's a note, not a warning.
            if asset.file.contains("/models/block/") && !named_models.contains(asset.file.as_str()) {
                w.push(kind, "info", format!("{what} {} not found, in a model no file points at (a leftover, or loaded from code)", asset.id), Some(&asset.file), Some(&asset.id));
                continue;
            }
            w.push(kind, "warning", format!("{what} {} not found", asset.id), Some(&asset.file), Some(&asset.id));
        }
        for t in &r.content.things {
            let real = t.seen.iter().any(|s| matches!(*s, "recipe" | "tag" | "loot"));
            if t.item && t.item_model.is_none() && real && !t.block {
                let (ns, p) = split_id(&t.id);
                let paths = [format!("assets/{ns}/models/item/{p}.json"), format!("assets/{ns}/items/{p}.json")];
                if paths.iter().any(|path| own_assets(path)) {
                    continue;
                }
                if unknowable(ns) {
                    w.unverified += 1;
                    continue;
                }
                w.push("no-model", "info", format!("Item {} has no item model (renders as the missing model)", t.id), None, Some(&t.id));
            }
            if t.block && t.blockstate.is_none() && t.loot.is_some() {
                let (ns, p) = split_id(&t.id);
                let path = format!("assets/{ns}/blockstates/{p}.json");
                if own_assets(&path) {
                    continue;
                }
                if unknowable(ns) {
                    w.unverified += 1;
                    continue;
                }
                w.push("no-model", "info", format!("Block {} has a loot table but no blockstate", t.id), t.loot.as_deref(), Some(&t.id));
            }
        }
        // Recipes.
        for recipe in &r.content.recipes {
            if recipe.conditional {
                continue;
            }
            if let Some(error) = &recipe.error {
                w.push("broken-recipe", "warning", format!("{}: {error}", recipe.id), Some(&recipe.path), None);
            }
            for reference in recipe_refs(recipe) {
                let (tag, id) = match reference.strip_prefix('#') { Some(t) => (true, t), None => (false, reference) };
                let (ns, _) = split_id(id);
                let found = if tag { world.tags.contains(&format!("item|{id}")) } else { world.items.contains(id) || world.blocks.contains(id) };
                if found || id == "minecraft:air" {
                    continue;
                }
                if unknowable(ns) {
                    w.unverified += 1;
                    continue;
                }
                if tag {
                    // An empty tag is legal; the recipe just can't be crafted with it.
                    w.push("broken-recipe", "info", format!("{} uses tag {reference}, which no mod defines (empty tag)", recipe.id), Some(&recipe.path), Some(reference));
                } else {
                    w.push("broken-recipe", "warning", format!("{} uses {reference}, which nothing provides", recipe.id), Some(&recipe.path), Some(reference));
                }
            }
        }
    }
    w.unused = unused_refs.len();
    w.millis = started.elapsed().as_millis() as u64;
    w
}

#[cfg(test)]
mod tests {
    use super::super::{index_jar, Indexed, Jar};
    use std::io::Write;
    use std::sync::Arc;
    use zip::{write::SimpleFileOptions, ZipWriter};

    /// Repro: Vinery 1.5.6 reported 47 missing models. All came from leftover files the game
    /// never loads (wine_bottle's blockstate from when it was a block; it is an item now), and
    /// one blockstate repeated the same models across its variants.
    #[test]
    fn leftover_blockstates_are_not_flagged_and_repeats_count_once() {
        let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let files = [
            ("fabric.mod.json", r#"{"schemaVersion":1,"id":"vinery","version":"1.5.6"}"#),
            // An item now (recipe, item model); its old blockstate names a model that's gone.
            ("assets/vinery/blockstates/wine_bottle.json", r#"{"variants":{"":{"model":"vinery:block/wine_bottle"}}}"#),
            ("assets/vinery/models/item/wine_bottle.json", r#"{"parent":"minecraft:item/generated","textures":{"layer0":"vinery:item/wine_bottle"}}"#),
            ("assets/vinery/textures/item/wine_bottle.png", ""),
            ("data/vinery/recipe/wine_bottle.json", r#"{"type":"minecraft:crafting_shapeless","ingredients":[{"item":"minecraft:glass"}],"result":{"id":"vinery:wine_bottle"}}"#),
            // A real block (it has a loot table) whose model is missing, named in two variants.
            ("assets/vinery/blockstates/press.json", r#"{"variants":{"facing=north":{"model":"vinery:block/press"},"facing=south":{"model":"vinery:block/press","y":180}}}"#),
            ("data/vinery/loot_table/blocks/press.json", r#"{"pools":[]}"#),
        ];
        for (path, body) in files {
            zip.start_file(path, SimpleFileOptions::default()).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        let jar = Arc::new(Jar::from_bytes(zip.finish().unwrap().into_inner()).unwrap());
        let mut nested = Vec::new();
        let report = index_jar(&jar, "vinery.jar".into(), 0, &[], &mut nested);
        let indexed = Indexed { report, jar, nested };
        let w = super::warnings_for(&indexed, &Some("fabric".into()), "1.21.1", None);
        let missing: Vec<_> = w.list.iter().filter(|x| x.kind == "missing-model").map(|x| x.reference.clone().unwrap()).collect();
        assert_eq!(missing, ["vinery:block/press"], "{:#?}", w.list);
        assert_eq!(w.counts.get("missing-model"), Some(&1));
        assert_eq!(w.unused, 1);
    }
}
