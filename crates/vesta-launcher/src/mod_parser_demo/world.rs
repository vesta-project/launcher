//! DEMO (VES-242): what the whole instance provides, for recipe cards. A mod's recipes name
//! tags that other jars fill (`c:iron_nuggets` lives in Fabric API's convention tags) and items
//! from other mods, and compat recipes only load when another mod is present. Built on first
//! use from every enabled jar in the mods folder (nested jars included) and the client jar;
//! only item tags, mod ids and asset namespaces are kept. Shared while any session holds it.

use super::jar::{Jar, MAX_ENTRY_BYTES};
use super::{instance, meta, MAX_NESTING};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::{Instant, SystemTime};

pub struct InstanceWorld {
    /// Item tag id -> its values as written (`ns:id`, `#ns:tag`, optional ones end in `?`),
    /// merged across every jar that adds to it.
    pub item_tags: HashMap<String, Vec<String>>,
    /// Mod ids that load (ids and `provides` of the loader's metadata, top-level and nested).
    pub mods: HashSet<String>,
    /// Namespaces some jar ships assets or data for.
    pub namespaces: HashSet<String>,
    /// Asset namespace -> the jar that ships it (top-level file plus nested chain), for icons.
    pub asset_jars: HashMap<String, (PathBuf, Vec<String>)>,
    pub millis: u64,
}

type Stamp = Vec<(String, SystemTime, u64)>;
static CACHE: LazyLock<Mutex<HashMap<PathBuf, (Stamp, Weak<InstanceWorld>)>>> = LazyLock::new(Default::default);

fn enabled_jars(dir: &Path) -> Stamp {
    let mut out: Stamp = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if !name.to_ascii_lowercase().ends_with(".jar") {
                return None;
            }
            let meta = e.metadata().ok()?;
            Some((name, meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len()))
        })
        .collect();
    out.sort();
    out
}

/// The world for a mods folder, reused while the folder's jars are unchanged.
pub fn instance_world(dir: &Path, loader: &Option<String>, vanilla: Option<&Arc<Jar>>) -> Arc<InstanceWorld> {
    let stamp = enabled_jars(dir);
    if let Some(hit) = CACHE.lock().ok().and_then(|c| c.get(dir).filter(|(s, _)| *s == stamp).and_then(|(_, w)| w.upgrade())) {
        return hit;
    }
    let world = Arc::new(build(dir, &stamp, loader, vanilla));
    if let Ok(mut cache) = CACHE.lock() {
        cache.retain(|_, (_, w)| w.strong_count() > 0);
        cache.insert(dir.to_path_buf(), (stamp, Arc::downgrade(&world)));
    }
    world
}

#[derive(Default)]
struct Found {
    tags: Vec<(String, Vec<String>)>,
    mods: Vec<String>,
    namespaces: HashSet<String>,
    asset_ns: Vec<(String, Vec<String>)>,
}

fn build(dir: &Path, jars: &Stamp, loader: &Option<String>, vanilla: Option<&Arc<Jar>>) -> InstanceWorld {
    use rayon::prelude::*;
    let started = Instant::now();
    let found: Vec<(PathBuf, Found)> = jars
        .par_iter()
        .filter_map(|(name, _, _)| {
            let path = dir.join(name);
            let jar = Jar::open(&path).ok()?;
            let mut found = Found::default();
            scan(&jar, &[], loader, &mut found);
            Some((path, found))
        })
        .collect();
    let mut world = InstanceWorld { item_tags: HashMap::new(), mods: HashSet::new(), namespaces: HashSet::new(), asset_jars: HashMap::new(), millis: 0 };
    let add = |world: &mut InstanceWorld, path: Option<&PathBuf>, found: Found| {
        for (id, values) in found.tags {
            let merged = world.item_tags.entry(id).or_default();
            for v in values {
                if !merged.contains(&v) {
                    merged.push(v);
                }
            }
        }
        world.mods.extend(found.mods);
        world.namespaces.extend(found.namespaces);
        if let Some(path) = path {
            for (ns, chain) in found.asset_ns {
                world.asset_jars.entry(ns).or_insert_with(|| (path.clone(), chain));
            }
        }
    };
    if let Some(jar) = vanilla {
        let mut found = Found::default();
        scan(jar, &[], &None, &mut found);
        add(&mut world, None, found);
    }
    for (path, found) in found {
        add(&mut world, Some(&path), found);
    }
    world.mods.extend(["minecraft", "java"].map(String::from));
    world.millis = started.elapsed().as_millis() as u64;
    world
}

fn scan(jar: &Jar, chain: &[String], loader: &Option<String>, out: &mut Found) {
    let mut session = jar.reader();
    let metas = meta::read_all(&mut session, &|p| jar.contains(p));
    for m in instance::active(&metas, loader) {
        out.mods.push(m.id.clone());
        out.mods.extend(m.provides.iter().cloned());
    }
    let mut tag_files = Vec::new();
    let mut asset_ns = HashSet::new();
    for path in jar.paths() {
        let mut parts = path.splitn(5, '/');
        let (root, ns, kind, sub) = (parts.next(), parts.next(), parts.next(), parts.next());
        match (root, ns) {
            (Some("assets"), Some(ns)) if kind.is_some() => {
                if asset_ns.insert(ns.to_string()) {
                    out.namespaces.insert(ns.to_string());
                }
            }
            (Some("data"), Some(ns)) if kind.is_some() => {
                out.namespaces.insert(ns.to_string());
                if kind == Some("tags") && matches!(sub, Some("items" | "item")) && path.ends_with(".json") {
                    tag_files.push(path.to_string());
                }
            }
            _ => {}
        }
    }
    out.asset_ns.extend(asset_ns.into_iter().map(|ns| (ns, chain.to_vec())));
    for (path, parsed) in tag_files.iter().zip(jar.json_many(&tag_files)) {
        let Ok(json) = parsed else { continue };
        let parts: Vec<&str> = path.split('/').collect();
        let id = format!("{}:{}", parts[1], parts[4..].join("/").trim_end_matches(".json"));
        let values = json
            .get("values")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| match v {
                Value::String(s) => Some(super::content::tag_value(s)),
                obj => obj.get("id").and_then(Value::as_str).map(|s| {
                    let optional = obj.get("required").and_then(Value::as_bool) == Some(false);
                    format!("{}{}", super::content::tag_value(s), if optional { "?" } else { "" })
                }),
            })
            .collect();
        out.tags.push((id, values));
    }
    if chain.len() < MAX_NESTING {
        for inner_path in super::nested_paths(jar, &metas, &mut session) {
            let Ok(inner) = session.read(&inner_path, MAX_ENTRY_BYTES).and_then(Jar::from_bytes) else { continue };
            let chain: Vec<String> = chain.iter().cloned().chain(std::iter::once(inner_path)).collect();
            scan(&inner, &chain, loader, out);
        }
    }
}

impl InstanceWorld {
    /// A tag's items, nested tags expanded. Optional entries count only when some jar ships
    /// their namespace.
    pub fn members(&self, tag: &str, cap: usize) -> Vec<String> {
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        self.expand(tag, &mut seen, &mut out, cap);
        out
    }

    fn expand(&self, tag: &str, seen: &mut HashSet<String>, out: &mut Vec<String>, cap: usize) {
        if !seen.insert(tag.to_string()) || seen.len() > 64 {
            return;
        }
        for value in self.item_tags.get(tag).into_iter().flatten() {
            if out.len() >= cap {
                return;
            }
            let optional = value.ends_with('?');
            let value = value.trim_end_matches('?');
            if let Some(inner) = value.strip_prefix('#') {
                self.expand(inner, seen, out, cap);
            } else if !optional || self.namespaces.contains(super::content::split_id(value).0) {
                if !out.iter().any(|o| o == value) {
                    out.push(value.to_string());
                }
            }
        }
    }

    /// The jar that ships `assets/<ns>/...`, opened (nested ones read out of their parent).
    pub fn open_assets(&self, ns: &str) -> Option<Arc<Jar>> {
        let (path, chain) = self.asset_jars.get(ns)?;
        let top = Jar::open(path).ok()?;
        super::open_nested(&top, chain).ok()
    }
}
