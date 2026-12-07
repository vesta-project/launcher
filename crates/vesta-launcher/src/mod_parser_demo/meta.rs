//! DEMO (VES-242): mod metadata from every loader format a jar can carry. A single jar often
//! carries several (Architectury and multi-loader builds ship fabric.mod.json, quilt.mod.json,
//! mods.toml and neoforge.mods.toml side by side), so a jar yields a list.

use super::jar::JarSession;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dependency {
    pub id: String,
    /// "required", "optional", "recommends", "suggests", "incompatible" or "discouraged".
    pub kind: &'static str,
    pub range: Option<String>,
    pub side: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModMeta {
    /// "fabric", "quilt", "forge", "neoforge" or "legacy-forge" (mcmod.info).
    pub loader: &'static str,
    /// The file this came from.
    pub source: &'static str,
    pub id: String,
    pub name: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub authors: Vec<String>,
    pub license: Option<String>,
    /// Icon path inside the jar, when it exists there.
    pub icon: Option<String>,
    pub minecraft: Option<String>,
    /// Loader version range (fabricloader, quilt_loader, loaderVersion / forge / neoforge dependency).
    pub loader_version: Option<String>,
    pub environment: Option<String>,
    pub dependencies: Vec<Dependency>,
    pub provides: Vec<String>,
    /// Entrypoint key -> classes (Fabric/Quilt). Forge finds @Mod classes by scanning.
    pub entrypoints: Vec<(String, Vec<String>)>,
    pub mixins: Vec<String>,
    pub access_widener: Option<String>,
    /// Nested jar paths this metadata declares.
    pub jars: Vec<String>,
    pub homepage: Option<String>,
    pub warnings: Vec<String>,
}

pub const META_FILES: [&str; 5] = ["fabric.mod.json", "quilt.mod.json", "META-INF/mods.toml", "META-INF/neoforge.mods.toml", "mcmod.info"];

/// TOML as JSON values, so Forge metadata reads like the other formats. Dates become strings.
fn toml_json(value: toml::Value) -> Value {
    match value {
        toml::Value::String(s) => Value::String(s),
        toml::Value::Integer(i) => Value::from(i),
        toml::Value::Float(f) => Value::from(f),
        toml::Value::Boolean(b) => Value::Bool(b),
        toml::Value::Datetime(d) => Value::String(d.to_string()),
        toml::Value::Array(items) => Value::Array(items.into_iter().map(toml_json).collect()),
        toml::Value::Table(table) => Value::Object(table.into_iter().map(|(k, v)| (k, toml_json(v))).collect()),
    }
}

/// Every metadata file in the jar, parsed. Parse failures become a ModMeta with a warning.
pub fn read_all(jar: &mut JarSession, has: &dyn Fn(&str) -> bool) -> Vec<ModMeta> {
    let mut out = Vec::new();
    let manifest = if has("META-INF/MANIFEST.MF") { jar.text("META-INF/MANIFEST.MF").ok() } else { None };
    for file in META_FILES {
        if !has(file) {
            continue;
        }
        let text = match jar.text(file) {
            Ok(text) => text,
            Err(error) => {
                out.push(broken(file, format!("Could not read: {error:#}")));
                continue;
            }
        };
        let parsed = match file {
            "fabric.mod.json" => super::jar::lenient_json(&text).map(|v| vec![fabric(&v)]).map_err(|e| e.to_string()),
            "quilt.mod.json" => super::jar::lenient_json(&text).map(|v| vec![quilt(&v)]).map_err(|e| e.to_string()),
            "mcmod.info" => super::jar::lenient_json(&text).map(|v| legacy(&v)).map_err(|e| e.to_string()),
            _ => text.parse::<toml::Table>().map(|t| forge(&toml_json(toml::Value::Table(t)), file, manifest.as_deref())).map_err(|e| match e.span() {
                Some(span) => format!("line {}: {}", text.as_bytes()[..span.start.min(text.len())].iter().filter(|b| **b == b'\n').count() + 1, e.message()),
                None => e.message().to_string(),
            }),
        };
        match parsed {
            Ok(metas) => out.extend(metas),
            Err(error) => out.push(broken(file, format!("Not valid {}: {error}", if file.ends_with(".toml") { "TOML" } else { "JSON" }))),
        }
    }
    for meta in &mut out {
        if let Some(icon) = meta.icon.clone() {
            let path = icon.trim_start_matches('/').to_string();
            if has(&path) {
                meta.icon = Some(path);
            } else {
                meta.warnings.push(format!("Icon {icon} is not in the jar"));
                meta.icon = None;
            }
        }
    }
    out
}

fn broken(file: &'static str, warning: String) -> ModMeta {
    ModMeta { loader: loader_of(file), source: file, id: String::new(), warnings: vec![warning], ..Default::default() }
}

fn loader_of(file: &str) -> &'static str {
    match file {
        "fabric.mod.json" => "fabric",
        "quilt.mod.json" => "quilt",
        "META-INF/neoforge.mods.toml" => "neoforge",
        "META-INF/mods.toml" => "forge",
        _ => "legacy-forge",
    }
}

fn s(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// A string or a list of strings, joined (version ranges, licenses).
fn joined(v: Option<&Value>, sep: &str) -> Option<String> {
    match v? {
        Value::Array(items) => {
            let parts: Vec<String> = items.iter().filter_map(|i| s(Some(i))).collect();
            (!parts.is_empty()).then(|| parts.join(sep))
        }
        other => s(Some(other)),
    }
}

/// Fabric people: `"name"` or `{ "name": ..., "contact": ... }`.
fn people(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::Array(items)) => items.iter().filter_map(|p| s(Some(p)).or_else(|| s(p.get("name")))).collect(),
        Some(Value::Object(map)) => map.keys().cloned().collect(),
        Some(Value::String(text)) => text.split(',').map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect(),
        _ => vec![],
    }
}

/// Fabric icons: a path, or `{ "16": path, "128": path }` (largest wins).
fn icon(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()),
        Value::Object(map) => map.iter().max_by_key(|(k, _)| k.parse::<u32>().unwrap_or(0)).and_then(|(_, v)| s(Some(v))),
        _ => None,
    }
}

fn fabric(v: &Value) -> ModMeta {
    let mut meta = ModMeta {
        loader: "fabric",
        source: "fabric.mod.json",
        id: s(v.get("id")).unwrap_or_default(),
        name: s(v.get("name")),
        version: s(v.get("version")),
        description: s(v.get("description")),
        authors: people(v.get("authors")),
        license: joined(v.get("license"), ", "),
        icon: icon(v.get("icon")),
        environment: s(v.get("environment")),
        access_widener: s(v.get("accessWidener")),
        homepage: s(v.pointer("/contact/homepage")),
        ..Default::default()
    };
    if meta.id.is_empty() {
        meta.warnings.push("fabric.mod.json has no id".into());
    }
    for (key, kind) in [("depends", "required"), ("recommends", "recommends"), ("suggests", "suggests"), ("breaks", "incompatible"), ("conflicts", "discouraged")] {
        for (id, range) in v.get(key).and_then(Value::as_object).into_iter().flatten() {
            let range = joined(Some(range), " || ");
            match id.as_str() {
                "minecraft" if kind == "required" => meta.minecraft = range.clone(),
                "fabricloader" if kind == "required" => meta.loader_version = range.clone(),
                _ => {}
            }
            meta.dependencies.push(Dependency { id: id.clone(), kind, range, side: None });
        }
    }
    meta.provides = v.get("provides").and_then(Value::as_array).into_iter().flatten().filter_map(|p| s(Some(p))).collect();
    for (key, list) in v.get("entrypoints").and_then(Value::as_object).into_iter().flatten() {
        let classes = list.as_array().into_iter().flatten().filter_map(|e| s(Some(e)).or_else(|| s(e.get("value")))).collect();
        meta.entrypoints.push((key.clone(), classes));
    }
    meta.mixins = v.get("mixins").and_then(Value::as_array).into_iter().flatten().filter_map(|m| s(Some(m)).or_else(|| s(m.get("config")))).collect();
    meta.jars = v.get("jars").and_then(Value::as_array).into_iter().flatten().filter_map(|j| s(j.get("file"))).collect();
    meta
}

fn quilt(v: &Value) -> ModMeta {
    let q = v.get("quilt_loader").cloned().unwrap_or(Value::Null);
    let md = q.get("metadata").cloned().unwrap_or(Value::Null);
    let mut meta = ModMeta {
        loader: "quilt",
        source: "quilt.mod.json",
        id: s(q.get("id")).unwrap_or_default(),
        name: s(md.get("name")),
        version: s(q.get("version")),
        description: s(md.get("description")),
        authors: people(md.get("contributors")),
        license: joined(md.get("license"), ", ").or_else(|| s(md.pointer("/license/id"))),
        icon: icon(md.get("icon")),
        environment: s(v.pointer("/minecraft/environment")),
        access_widener: joined(v.get("access_widener"), ", "),
        homepage: s(md.pointer("/contact/homepage")),
        ..Default::default()
    };
    let deps = |list: Option<&Value>, default_kind: &'static str, meta: &mut ModMeta| {
        for dep in list.and_then(Value::as_array).into_iter().flatten() {
            let (id, range, optional) = match dep {
                Value::String(text) => (text.clone(), None, false),
                obj => (s(obj.get("id")).unwrap_or_default(), joined(obj.get("versions"), " || "), obj.get("optional").and_then(Value::as_bool).unwrap_or(false)),
            };
            // "group:id" form.
            let id = id.rsplit(':').next().unwrap_or(&id).to_string();
            let kind = if default_kind == "required" && optional { "optional" } else { default_kind };
            match id.as_str() {
                "minecraft" if kind == "required" => meta.minecraft = range.clone(),
                "quilt_loader" if kind == "required" => meta.loader_version = range.clone(),
                _ => {}
            }
            meta.dependencies.push(Dependency { id, kind, range, side: None });
        }
    };
    deps(q.get("depends"), "required", &mut meta);
    deps(q.get("breaks"), "incompatible", &mut meta);
    meta.provides = q.get("provides").and_then(Value::as_array).into_iter().flatten().filter_map(|p| s(Some(p)).or_else(|| s(p.get("id")))).collect();
    for (key, list) in q.get("entrypoints").and_then(Value::as_object).into_iter().flatten() {
        let classes = match list {
            Value::Array(items) => items.iter().filter_map(|e| s(Some(e)).or_else(|| s(e.get("value")))).collect(),
            other => s(Some(other)).or_else(|| s(other.get("value"))).into_iter().collect(),
        };
        meta.entrypoints.push((key.clone(), classes));
    }
    meta.mixins = match v.get("mixin") {
        Some(Value::Array(items)) => items.iter().filter_map(|m| s(Some(m))).collect(),
        other => s(other).into_iter().collect(),
    };
    meta.jars = q.get("jars").and_then(Value::as_array).into_iter().flatten().filter_map(|j| s(Some(j))).collect();
    meta
}

/// `Key: value` from META-INF/MANIFEST.MF (continuation lines start with a space).
pub fn manifest_value(manifest: &str, key: &str) -> Option<String> {
    let mut lines = manifest.lines().peekable();
    while let Some(line) = lines.next() {
        if let Some(rest) = line.strip_prefix(key).and_then(|r| r.strip_prefix(':')) {
            let mut value = rest.trim().to_string();
            while lines.peek().is_some_and(|l| l.starts_with(' ')) {
                value.push_str(lines.next().unwrap().trim_start_matches(' '));
            }
            return Some(value);
        }
    }
    None
}

fn forge(v: &Value, file: &'static str, manifest: Option<&str>) -> Vec<ModMeta> {
    let loader = loader_of(file);
    let jar_version = manifest.and_then(|m| manifest_value(m, "Implementation-Version"));
    let fill = |text: Option<String>| -> Option<String> {
        let text = text?;
        if text.contains("${file.jarVersion}") {
            Some(match &jar_version {
                Some(version) => text.replace("${file.jarVersion}", version),
                None => text,
            })
        } else {
            Some(text)
        }
    };
    let mut manifest_mixins: Vec<String> = manifest
        .and_then(|m| manifest_value(m, "MixinConfigs"))
        .map(|list| list.split(',').map(|m| m.trim().to_string()).filter(|m| !m.is_empty()).collect())
        .unwrap_or_default();
    let mut toml_mixins: Vec<String> = v.get("mixins").and_then(Value::as_array).into_iter().flatten().filter_map(|m| s(m.get("config"))).collect();
    toml_mixins.append(&mut manifest_mixins);
    let mut out = Vec::new();
    let mods = v.get("mods").and_then(Value::as_array).cloned().unwrap_or_default();
    if mods.is_empty() {
        out.push(broken(file, format!("{file} declares no [[mods]]")));
    }
    for m in mods {
        let id = s(m.get("modId")).unwrap_or_default();
        let mut meta = ModMeta {
            loader,
            source: file,
            id: id.clone(),
            name: s(m.get("displayName")),
            version: fill(s(m.get("version"))),
            description: s(m.get("description")),
            authors: people(m.get("authors")),
            license: s(v.get("license")),
            icon: s(m.get("logoFile")).or_else(|| s(v.get("logoFile"))),
            loader_version: s(v.get("loaderVersion")),
            homepage: s(m.get("displayURL")),
            mixins: toml_mixins.clone(),
            ..Default::default()
        };
        if id.is_empty() {
            meta.warnings.push(format!("{file} has a [[mods]] entry without modId"));
        }
        // [[dependencies.<modId>]]; dependencies of other mods in the same file are skipped.
        for dep in v.pointer(&format!("/dependencies/{id}")).and_then(Value::as_array).into_iter().flatten() {
            let Some(dep_id) = s(dep.get("modId")) else { continue };
            let kind = match s(dep.get("type")).map(|t| t.to_ascii_lowercase()).as_deref() {
                Some("required") => "required",
                Some("optional") => "optional",
                Some("incompatible") => "incompatible",
                Some("discouraged") => "discouraged",
                _ => match dep.get("mandatory").and_then(Value::as_bool) {
                    Some(false) => "optional",
                    _ => "required",
                },
            };
            let range = s(dep.get("versionRange"));
            match dep_id.as_str() {
                "minecraft" if kind == "required" => meta.minecraft = range.clone(),
                "forge" | "neoforge" if kind == "required" => meta.loader_version = range.clone().or(meta.loader_version),
                _ => {}
            }
            meta.dependencies.push(Dependency { id: dep_id, kind, range, side: s(dep.get("side")) });
        }
        if meta.version.as_deref().is_some_and(|v| v.contains("${")) {
            meta.warnings.push("Version is a placeholder the manifest does not fill".into());
        }
        out.push(meta);
    }
    out
}

/// mcmod.info: a bare array, or `{ "modListVersion": 2, "modList": [...] }`.
fn legacy(v: &Value) -> Vec<ModMeta> {
    let list = match v {
        Value::Array(items) => items.clone(),
        other => other.get("modList").and_then(Value::as_array).cloned().unwrap_or_default(),
    };
    list.iter()
        .map(|m| {
            let mut meta = ModMeta {
                loader: "legacy-forge",
                source: "mcmod.info",
                id: s(m.get("modid")).unwrap_or_default(),
                name: s(m.get("name")),
                version: s(m.get("version")),
                description: s(m.get("description")),
                authors: people(m.get("authorList").or_else(|| m.get("authors"))),
                icon: s(m.get("logoFile")),
                minecraft: s(m.get("mcversion")),
                homepage: s(m.get("url")),
                ..Default::default()
            };
            let mut seen = std::collections::HashSet::new();
            for (key, kind) in [("requiredMods", "required"), ("dependencies", "optional")] {
                for dep in m.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(|d| s(Some(d))) {
                    // "modid@[1.0,)" form.
                    let (id, range) = dep.split_once('@').map(|(a, b)| (a.to_string(), Some(b.to_string()))).unwrap_or((dep.clone(), None));
                    if seen.insert(id.clone()) {
                        meta.dependencies.push(Dependency { id, kind, range, side: None });
                    }
                }
            }
            meta
        })
        .collect()
}
