//! DEMO (VES-242): instance-wide view and warnings. A "world" is everything the instance's
//! enabled mods (nested jars included) and the client jar provide: mod ids, asset paths,
//! items, blocks and tags. Warnings check one jar's references against it.

use super::content::{full_id, recipe_refs, split_id};
use super::jar::Jar;
use super::meta::ModMeta;
use super::{index_file, versions, Indexed, JarReport};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex};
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
    pub assets: HashSet<String>,
    pub items: HashSet<String>,
    pub blocks: HashSet<String>,
    /// `registry|ns:id`.
    pub tags: HashSet<String>,
    pub provided: HashMap<String, Vec<Provider>>,
    pub by_ns: HashMap<String, Vec<Arc<Jar>>>,
    /// Built from the whole instance (not just one jar and vanilla).
    pub complete: bool,
}

static WORLDS: LazyLock<Mutex<HashMap<i32, Arc<World>>>> = LazyLock::new(Default::default);

pub fn cached_world(instance_id: i32) -> Option<Arc<World>> {
    WORLDS.lock().ok()?.get(&instance_id).cloned()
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

impl World {
    pub fn build(mods: &[(String, &Indexed)], vanilla: Option<&Indexed>, loader: &Option<String>, complete: bool) -> World {
        let mut world = World { assets: HashSet::new(), items: HashSet::new(), blocks: HashSet::new(), tags: HashSet::new(), provided: HashMap::new(), by_ns: HashMap::new(), complete };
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
            world.assets.extend(v.jars[0].paths().filter(|p| p.starts_with("assets/")).map(str::to_string));
            add_content(&mut world, &v.report);
            world.by_ns.entry("minecraft".into()).or_default().push(v.jars[0].clone());
        }
        for (file, indexed) in mods {
            for jar in &indexed.jars {
                let mut namespaces = HashSet::new();
                for path in jar.paths().filter(|p| p.starts_with("assets/")) {
                    world.assets.insert(path.to_string());
                    if let Some(ns) = path.split('/').nth(1) {
                        namespaces.insert(ns.to_string());
                    }
                }
                for ns in namespaces {
                    world.by_ns.entry(ns).or_default().push(jar.clone());
                }
            }
            let mut reports = Vec::new();
            walk_reports(&indexed.report, None, &mut reports);
            for (report, nested) in reports {
                add_content(&mut world, report);
                for meta in active(&report.metas, loader) {
                    let provider = Provider { file: file.clone(), version: meta.version.clone(), nested: nested.map(str::to_string) };
                    for id in std::iter::once(&meta.id).chain(meta.provides.iter()) {
                        world.provided.entry(id.clone()).or_default().push(provider.clone());
                    }
                }
            }
        }
        world
    }
}

/// Finds assets across this jar (and its nested jars), the client jar and the instance.
pub struct Resolver<'a> {
    own: &'a [Arc<Jar>],
    vanilla: Option<Arc<Jar>>,
    world: Option<Arc<World>>,
}

impl<'a> Resolver<'a> {
    pub fn new(own: &'a [Arc<Jar>], vanilla: Option<Arc<Jar>>, world: Option<Arc<World>>) -> Self {
        Resolver { own, vanilla, world }
    }

    pub fn find(&self, path: &str) -> Option<Arc<Jar>> {
        if let Some(jar) = self.own.iter().find(|j| j.contains(path)) {
            return Some(jar.clone());
        }
        if let Some(v) = self.vanilla.as_ref().filter(|v| v.contains(path)) {
            return Some(v.clone());
        }
        let ns = path.split('/').nth(1)?;
        self.world.as_ref()?.by_ns.get(ns)?.iter().find(|j| j.contains(path)).cloned()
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
    /// References into namespaces nothing here could check (other mods before the instance is
    /// indexed, or the loader's own jar).
    pub unverified: usize,
    pub instance_checked: bool,
    pub vanilla_checked: bool,
    pub millis: u64,
}

impl Warnings {
    fn push(&mut self, kind: &'static str, severity: &'static str, message: String, file: Option<&str>, reference: Option<&str>) {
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

pub fn warnings_for(indexed: &Indexed, loader: &Option<String>, minecraft: &str, vanilla: Option<&Arc<Jar>>, world: Option<&World>) -> Warnings {
    let started = Instant::now();
    let own_world;
    let vanilla_indexed = vanilla_index(vanilla);
    let world = match world {
        Some(w) => w,
        None => {
            own_world = World::build(&[(indexed.report.file.clone(), indexed)], vanilla_indexed.as_deref(), loader, false);
            &own_world
        }
    };
    let mut w = Warnings { instance_checked: world.complete, vanilla_checked: vanilla.is_some(), ..Default::default() };
    let own_ns: HashSet<&str> = indexed.report.content.namespaces.iter().map(|n| n.name.as_str()).collect();
    // Something we can't see might provide it: another mod (instance not indexed) or the loader.
    let unknowable = |ns: &str| loader_namespace(ns, loader) || (ns == "minecraft" && vanilla.is_none()) || (!world.complete && ns != "minecraft" && !own_ns.contains(ns));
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
                    None if !world.complete => w.unverified += 1,
                    None => w.push("unmet-dependency", "error", format!("{} requires {}{}, which is not installed", meta.id, dep.id, dep.range.as_deref().map(|r| format!(" {r}")).unwrap_or_default()), Some(meta.source), Some(&dep.id)),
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
    let own_assets = |path: &str| indexed.jars.iter().any(|j| j.contains(path));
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
            if own_assets(&path) || world.assets.contains(&path) {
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
            let kind = if asset.target == "model" { "missing-model" } else { "missing-texture" };
            w.push(kind, "warning", format!("{} {} not found", if kind == "missing-model" { "Model" } else { "Texture" }, asset.id), Some(&asset.file), Some(&asset.id));
        }
        for t in &r.content.things {
            let real = t.seen.iter().any(|s| matches!(*s, "recipe" | "tag" | "loot"));
            if t.item && t.item_model.is_none() && real && !t.block {
                let (ns, p) = split_id(&t.id);
                let paths = [format!("assets/{ns}/models/item/{p}.json"), format!("assets/{ns}/items/{p}.json")];
                if paths.iter().any(|path| own_assets(path) || world.assets.contains(path)) {
                    continue;
                }
                if unknowable(ns) || !own_ns.contains(ns) && !world.complete {
                    w.unverified += 1;
                    continue;
                }
                w.push("no-model", "info", format!("Item {} has no item model (renders as the missing model)", t.id), None, Some(&t.id));
            }
            if t.block && t.blockstate.is_none() && t.loot.is_some() {
                let (ns, p) = split_id(&t.id);
                let path = format!("assets/{ns}/blockstates/{p}.json");
                if own_assets(&path) || world.assets.contains(&path) {
                    continue;
                }
                if unknowable(ns) || !own_ns.contains(ns) && !world.complete {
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
    w.millis = started.elapsed().as_millis() as u64;
    w
}

/// The client jar as an index (vanilla items, blocks, tags), cached like any jar.
fn vanilla_index(vanilla: Option<&Arc<Jar>>) -> Option<Arc<Indexed>> {
    let jar = vanilla?;
    static VANILLA: LazyLock<Mutex<Vec<(usize, Arc<Indexed>)>>> = LazyLock::new(Default::default);
    let key = Arc::as_ptr(jar) as usize;
    if let Some((_, hit)) = VANILLA.lock().ok()?.iter().find(|(k, _)| *k == key) {
        return Some(hit.clone());
    }
    let report = JarReport { file: "client jar".into(), size: 0, metas: vec![], nested: vec![], content: super::content::index(jar), error: None, millis: 0 };
    let indexed = Arc::new(Indexed { report, jars: vec![jar.clone()] });
    VANILLA.lock().ok()?.push((key, indexed.clone()));
    Some(indexed)
}

// ---- Report ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchResult {
    pub indexed: usize,
    pub errors: Vec<(String, String)>,
    pub millis: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModRow {
    file: String,
    enabled: bool,
    size: u64,
    ids: Vec<String>,
    name: Option<String>,
    version: Option<String>,
    /// Metadata formats in the jar.
    formats: Vec<&'static str>,
    namespaces: Vec<String>,
    counts: BTreeMap<&'static str, usize>,
    nested: usize,
    warnings: BTreeMap<&'static str, usize>,
    unverified: usize,
    error: Option<String>,
    parse_millis: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NamespaceRow {
    name: String,
    /// Owners by mod id (or file): jar-in-jar copies of one library count once.
    owners: Vec<String>,
    files: Vec<String>,
    /// Shared by design (minecraft, c, forge, ...).
    expected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCollision {
    a: String,
    b: String,
    count: usize,
    samples: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateId {
    id: String,
    /// "duplicate" (two top-level jars), "jij-clash" (nested copies with different versions)
    /// or "jij-shadowed" (a top-level jar and a nested copy with a different version).
    kind: &'static str,
    providers: Vec<Provider>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceReport {
    mods: Vec<ModRow>,
    totals: BTreeMap<String, usize>,
    namespaces: Vec<NamespaceRow>,
    file_collisions: Vec<FileCollision>,
    duplicates: Vec<DuplicateId>,
    warnings: BTreeMap<&'static str, usize>,
    /// Warnings for every mod, flattened (capped per mod).
    warning_list: Vec<(String, Warning)>,
    vanilla_checked: bool,
    timings: BTreeMap<&'static str, u64>,
}

pub fn report(instance_id: i32, dir: &Path, loader: &Option<String>, minecraft: &str) -> anyhow::Result<InstanceReport> {
    use rayon::prelude::*;
    let mut timings = BTreeMap::new();
    let started = Instant::now();
    let mut files: Vec<(String, bool, std::path::PathBuf)> = std::fs::read_dir(dir)?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let lower = name.to_ascii_lowercase();
            (lower.ends_with(".jar") || lower.ends_with(".jar.disabled")).then(|| (name, lower.ends_with(".jar"), e.path()))
        })
        .collect();
    files.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));
    let indexed: Vec<(String, bool, anyhow::Result<Arc<Indexed>>)> = files.par_iter().map(|(name, enabled, path)| (name.clone(), *enabled, index_file(path))).collect();
    timings.insert("index", started.elapsed().as_millis() as u64);

    let t = Instant::now();
    let vanilla = super::vanilla_for(minecraft);
    let vanilla_indexed = vanilla_index(vanilla.as_ref());
    timings.insert("vanilla", t.elapsed().as_millis() as u64);
    let t = Instant::now();
    let enabled: Vec<(String, Arc<Indexed>)> = indexed.iter().filter(|(_, e, _)| *e).filter_map(|(n, _, r)| r.as_ref().ok().map(|i| (n.clone(), i.clone()))).collect();
    let refs: Vec<(String, &Indexed)> = enabled.iter().map(|(n, i)| (n.clone(), i.as_ref())).collect();
    let world = Arc::new(World::build(&refs, vanilla_indexed.as_deref(), loader, true));
    if let Ok(mut worlds) = WORLDS.lock() {
        worlds.insert(instance_id, world.clone());
    }
    timings.insert("world", t.elapsed().as_millis() as u64);

    let t = Instant::now();
    let per_mod: Vec<Option<Warnings>> = indexed
        .par_iter()
        .map(|(_, enabled, r)| match (enabled, r) {
            (true, Ok(i)) => Some(warnings_for(i, loader, minecraft, vanilla.as_ref(), Some(&world))),
            _ => None,
        })
        .collect();
    timings.insert("warnings", t.elapsed().as_millis() as u64);

    let t = Instant::now();
    let mut totals: BTreeMap<String, usize> = BTreeMap::new();
    let mut mods = Vec::new();
    let mut warning_totals: BTreeMap<&'static str, usize> = BTreeMap::new();
    let mut warning_list = Vec::new();
    for ((name, enabled, result), warnings) in indexed.iter().zip(per_mod) {
        let size = files.iter().find(|f| &f.0 == name).and_then(|f| super::jar::stamp(&f.2).ok()).map(|s| s.1).unwrap_or(0);
        match result {
            Ok(i) => {
                let r = &i.report;
                let act = active(&r.metas, loader);
                let mut nested = Vec::new();
                walk_reports(r, None, &mut nested);
                if *enabled {
                    *totals.entry("mods".into()).or_default() += 1;
                    *totals.entry("nested jars".into()).or_default() += nested.len() - 1;
                    for (k, v) in &r.content.counts {
                        *totals.entry((*k).to_string()).or_default() += v;
                    }
                }
                let w = warnings.unwrap_or_default();
                for (k, v) in &w.counts {
                    *warning_totals.entry(k).or_default() += v;
                }
                if warning_list.len() < 4000 {
                    warning_list.extend(w.list.iter().take(40).map(|x| (name.clone(), x.clone())));
                }
                mods.push(ModRow {
                    file: name.clone(),
                    enabled: *enabled,
                    size,
                    ids: act.iter().map(|m| m.id.clone()).collect(),
                    name: act.first().and_then(|m| m.name.clone()).or_else(|| r.metas.first().and_then(|m| m.name.clone())),
                    version: act.first().and_then(|m| m.version.clone()),
                    formats: r.metas.iter().map(|m| m.loader).collect(),
                    namespaces: r.content.namespaces.iter().map(|n| n.name.clone()).collect(),
                    counts: r.content.counts.clone(),
                    nested: nested.len() - 1,
                    warnings: w.counts,
                    unverified: w.unverified,
                    error: r.error.clone(),
                    parse_millis: r.millis,
                });
            }
            Err(error) => mods.push(ModRow {
                file: name.clone(), enabled: *enabled, size, ids: vec![], name: None, version: None, formats: vec![], namespaces: vec![],
                counts: BTreeMap::new(), nested: 0, warnings: BTreeMap::new(), unverified: 0, error: Some(format!("{error:#}")), parse_millis: 0,
            }),
        }
    }
    *totals.entry("disabled".into()).or_default() += files.iter().filter(|f| !f.1).count();

    // Owners: the active mod id of whichever jar (top-level or nested) carries the files.
    let owner_of = |r: &JarReport, file: &str| active(&r.metas, loader).first().map(|m| m.id.clone()).unwrap_or_else(|| file.to_string());
    let mut ns_owners: BTreeMap<String, (HashSet<String>, HashSet<String>)> = BTreeMap::new();
    let mut path_owner: HashMap<String, String> = HashMap::new();
    let mut pairs: HashMap<(String, String), (usize, Vec<String>)> = HashMap::new();
    for (file, i) in &enabled {
        let mut reports = Vec::new();
        walk_reports(&i.report, None, &mut reports);
        for (r, _) in reports {
            let owner = owner_of(r, file);
            for ns in &r.content.namespaces {
                let entry = ns_owners.entry(ns.name.clone()).or_default();
                entry.0.insert(owner.clone());
                entry.1.insert(file.clone());
            }
        }
        // File-level collisions between different mods (top-level jars), ignoring files the game merges.
        let owner = owner_of(&i.report, file);
        for path in i.jars[0].paths() {
            if !(path.starts_with("assets/") || path.starts_with("data/")) || merged(path) {
                continue;
            }
            match path_owner.get(path) {
                None => { path_owner.insert(path.to_string(), owner.clone()); }
                Some(first) if *first != owner => {
                    let key = if *first < owner { (first.clone(), owner.clone()) } else { (owner.clone(), first.clone()) };
                    let e = pairs.entry(key).or_default();
                    e.0 += 1;
                    if e.1.len() < 5 { e.1.push(path.to_string()); }
                }
                _ => {}
            }
        }
    }
    let expected_ns = ["minecraft", "c", "forge", "neoforge", "fabric", "common", "realms"];
    let namespaces: Vec<NamespaceRow> = ns_owners
        .into_iter()
        .map(|(name, (owners, files))| {
            let mut owners: Vec<String> = owners.into_iter().collect();
            owners.sort();
            let mut files: Vec<String> = files.into_iter().collect();
            files.sort();
            NamespaceRow { expected: expected_ns.contains(&name.as_str()), name, owners, files }
        })
        .collect();
    let mut file_collisions: Vec<FileCollision> = pairs.into_iter().map(|((a, b), (count, samples))| FileCollision { a, b, count, samples }).collect();
    file_collisions.sort_by(|x, y| y.count.cmp(&x.count));

    let mut duplicates = Vec::new();
    let mut ids: Vec<(&String, &Vec<Provider>)> = world.provided.iter().collect();
    ids.sort_by(|a, b| a.0.cmp(b.0));
    for (id, providers) in ids {
        if providers.len() < 2 {
            continue;
        }
        let top: Vec<&Provider> = providers.iter().filter(|p| p.nested.is_none()).collect();
        let distinct_top_files: HashSet<&str> = top.iter().map(|p| p.file.as_str()).collect();
        let versions: HashSet<Option<&str>> = providers.iter().map(|p| p.version.as_deref()).collect();
        let kind = if distinct_top_files.len() > 1 {
            "duplicate"
        } else if versions.len() < 2 {
            continue;
        } else if top.is_empty() {
            "jij-clash"
        } else {
            "jij-shadowed"
        };
        duplicates.push(DuplicateId { id: id.clone(), kind, providers: providers.clone() });
    }
    timings.insert("collisions", t.elapsed().as_millis() as u64);
    timings.insert("total", started.elapsed().as_millis() as u64);
    totals.insert("asset paths".into(), world.assets.len());
    Ok(InstanceReport { mods, totals, namespaces, file_collisions, duplicates, warnings: warning_totals, warning_list, vanilla_checked: vanilla.is_some(), timings })
}

/// Files the game merges across mods rather than one replacing another.
fn merged(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    parts.get(2).is_some_and(|f| matches!(*f, "tags" | "lang" | "atlases" | "sounds.json" | "particles" | "font"))
        || path.ends_with("/sounds.json")
}
