//! Single revision authority for built-in settings, library and confirmed selection.
use super::{
    author_css,
    author_theme_v2::{AuthorFileV2, Lock, PackVariant, StylePack, Tweaks},
    rewrite_theme::{self, Theme},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    io::Read,
    path::Path,
};

/// 4: built-ins saved under 3 or earlier move to their distinct defaults (migrate_presets).
const SCHEMA: u32 = 4;
const ROLLBACK_FILE: &str = "rewrite-theme-v2.before-library.json";
pub const DEFAULT_ID: &str = "vesta";
pub const FILE: &str = "rewrite-theme-v2.json";
pub const MAX_INPUT: usize = 256 * 1024;
const MAX_STORE: usize = 3 * 1024 * 1024;
const MAX_CUSTOM_THEMES: usize = 64;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum AuthorFile {
    V1(AuthorFileV1),
    V2(AuthorFileV2),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct AuthorFileV1 {
    #[serde(rename = "type")]
    kind: String,
    format_version: u32,
    pub contract_version: u32,
    pub name: String,
    pub css: String,
    #[serde(default)]
    pub base: Theme,
}
impl AuthorFileV1 {
    fn validate(&self) -> Result<String, String> {
        if self.kind != "vesta-author-theme"
            || self.format_version != 1
            || self.contract_version != 1
        {
            return Err("Expected vesta-author-theme formatVersion 1, contractVersion 1; legacy files are unsupported".into());
        }
        validate_name(&self.name)?;
        self.base.validate()?;
        author_css::canonicalize(&self.css)
    }
}

pub(super) fn validate_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() || name.chars().count() > 128 || name.chars().any(char::is_control) {
        return Err("Author name must contain 1–128 printable characters".into());
    }
    Ok(())
}

impl AuthorFile {
    fn validate(&self) -> Result<String, String> {
        match self {
            Self::V1(file) => file.validate(),
            Self::V2(file) => file.validate(),
        }
    }

    fn name(&self) -> &str {
        match self {
            Self::V1(file) => &file.name,
            Self::V2(file) => &file.name,
        }
    }

    fn imported(&self, id: &str) -> Result<ImportedTheme, String> {
        let css = self.validate()?;
        let (name, contract_version, base, recipe) = match self {
            Self::V1(file) => (file.name.clone(), 1, Some(file.base.clone()), None),
            Self::V2(file) => {
                let mut recipe = file.clone();
                recipe.css = None;
                (file.name.clone(), 2, None, Some(recipe))
            }
        };
        Ok(ImportedTheme {
            id: id.to_owned(),
            name,
            contract_version,
            base,
            recipe,
            css,
            tweaks: Tweaks::default(),
        })
    }

    fn is_duplicate(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::V1(a), Self::V1(b)) => a.css == b.css && a.name == b.name,
            (Self::V2(a), Self::V2(b)) => a == b,
            _ => false,
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct OldEntry {
    pub id: String,
    source: AuthorFile,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct OldConfirmed {
    built_in: Theme,
    #[serde(rename = "selected")]
    _selected: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct OldStore {
    #[serde(rename = "type")]
    kind: String,
    schema_version: u32,
    pub revision: u64,
    pub built_in: Theme,
    imports: Vec<OldEntry>,
    pub selected: Option<String>,
    previous_confirmed: Option<OldConfirmed>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Entry {
    id: String,
    #[serde(flatten)]
    theme: LibraryTheme,
    /// The person's tweaks to this theme, kept beside its file (theme-tweaks.ts).
    /// Built-ins and their v1 copies keep theirs in their own values instead.
    #[serde(default, skip_serializing_if = "Tweaks::is_empty")]
    tweaks: Tweaks,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(
    tag = "source",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
enum LibraryTheme {
    Builtin {
        fine_tune: Theme,
    },
    File {
        document: AuthorFile,
    },
    Vscode {
        document: AuthorFile,
    },
    Remix {
        origin: String,
        document: RemixDocument,
    },
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum RemixDocument {
    File(AuthorFile),
    Builtin(BuiltinCopy),
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct BuiltinCopy {
    name: String,
    base: Theme,
}

impl RemixDocument {
    fn name(&self) -> &str {
        match self {
            Self::File(file) => file.name(),
            Self::Builtin(copy) => &copy.name,
        }
    }

    fn rename(&mut self, name: String) {
        match self {
            Self::File(file) => Self::rename_file(file, name),
            Self::Builtin(copy) => copy.name = name,
        }
    }

    fn rename_file(file: &mut AuthorFile, name: String) {
        match file {
            AuthorFile::V1(file) => file.name = name,
            AuthorFile::V2(file) => file.name = name,
        }
    }
}

impl Entry {
    fn file(&self) -> Option<&AuthorFile> {
        match &self.theme {
            LibraryTheme::File { document }
            | LibraryTheme::Vscode { document }
            | LibraryTheme::Remix {
                document: RemixDocument::File(document),
                ..
            } => Some(document),
            _ => None,
        }
    }

    fn builtin_base(&self) -> Option<&Theme> {
        match &self.theme {
            LibraryTheme::Remix {
                document: RemixDocument::Builtin(copy),
                ..
            } => Some(&copy.base),
            _ => match self.file() {
                Some(AuthorFile::V1(file)) => Some(&file.base),
                _ => None,
            },
        }
    }

    fn name(&self) -> Option<&str> {
        match &self.theme {
            LibraryTheme::Remix { document, .. } => Some(document.name()),
            _ => self.file().map(AuthorFile::name),
        }
    }

    /// Tweaks the theme locks: a v2 file's own, or a v1 file's built-in base's.
    fn locks(&self) -> Vec<Lock> {
        match self.file() {
            Some(AuthorFile::V2(file)) => file.locks.clone(),
            Some(AuthorFile::V1(file)) => Theme::locks(&file.base.id).to_vec(),
            None => Vec::new(),
        }
    }

    fn snapshot(&self) -> Result<LibraryItem, String> {
        let (source, origin) = match &self.theme {
            LibraryTheme::Builtin { fine_tune } => {
                fine_tune.validate()?;
                return Ok(LibraryItem::Builtin {
                    source: "builtin",
                    id: self.id.clone(),
                    fine_tune: fine_tune.clone(),
                });
            }
            LibraryTheme::File { .. } => ("file", None),
            LibraryTheme::Vscode { .. } => ("vscode", None),
            LibraryTheme::Remix { origin, .. } => ("remix", Some(origin.clone())),
        };
        let theme = match &self.theme {
            LibraryTheme::Remix {
                document: RemixDocument::Builtin(copy),
                ..
            } => {
                validate_name(&copy.name)?;
                copy.base.validate()?;
                ImportedTheme {
                    id: self.id.clone(),
                    name: copy.name.clone(),
                    contract_version: 1,
                    base: Some(copy.base.clone()),
                    recipe: None,
                    css: String::new(),
                    tweaks: Tweaks::default(),
                }
            }
            _ => {
                let mut theme = self
                    .file()
                    .ok_or("Missing theme document")?
                    .imported(&self.id)?;
                theme.tweaks = self.tweaks.clone().without(&self.locks());
                theme
            }
        };
        Ok(LibraryItem::Custom {
            source,
            origin,
            theme,
        })
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Store {
    #[serde(rename = "type")]
    kind: String,
    schema_version: u32,
    pub revision: u64,
    pub selected: String,
    preferred_mode: String,
    themes: Vec<Entry>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub enum LibraryItem {
    Builtin {
        source: &'static str,
        id: String,
        #[serde(rename = "fineTune")]
        fine_tune: Theme,
    },
    Custom {
        source: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        origin: Option<String>,
        #[serde(flatten)]
        theme: ImportedTheme,
    },
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedTheme {
    pub id: String,
    pub name: String,
    pub contract_version: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base: Option<Theme>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recipe: Option<AuthorFileV2>,
    pub css: String,
    #[serde(skip_serializing_if = "Tweaks::is_empty")]
    pub tweaks: Tweaks,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceSnapshot {
    pub revision: u64,
    pub built_in: Theme,
    pub selected: String,
    pub themes: Vec<LibraryItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed_theme: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    #[serde(skip)]
    pub(crate) safe_fallback: bool,
}
const HEADER_HELP: &str =
    "A .css theme must start with a header comment: /* @vesta-theme name: My theme */";

/// Authors write either the `.vestatheme` JSON envelope or a plain stylesheet whose first
/// comment is a `@vesta-theme` header (`name:`, optional `contract:` and `base:` lines).
/// Either form may give a partial `base`; it is merged over the deterministic defaults, and
/// unknown keys are still rejected.
pub fn parse_author_source(contents: &str) -> Result<AuthorFile, String> {
    let text = contents.trim_start_matches('\u{feff}');
    let mut value: serde_json::Value = if text.trim_start().starts_with('{') {
        serde_json::from_str(text).map_err(|e| format!("Invalid .vestatheme JSON: {e}"))?
    } else {
        css_envelope(text)?
    };
    if value["formatVersion"].as_u64() == Some(2) {
        return serde_json::from_str(text)
            .map(AuthorFile::V2)
            .map_err(|e| format!("Invalid v2 theme file: {e}"));
    }
    if let Some(base) = value.get_mut("base") {
        let partial = base
            .as_object()
            .ok_or("Theme base must be an object, e.g. { \"mode\": \"light\" }")?
            .clone();
        let mut full = serde_json::to_value(Theme::default()).map_err(|e| e.to_string())?;
        for (key, entry) in partial {
            full[key] = entry;
        }
        *base = full;
    }
    serde_json::from_value(value)
        .map(AuthorFile::V1)
        .map_err(|e| format!("Invalid theme file: {e}"))
}

fn css_envelope(text: &str) -> Result<serde_json::Value, String> {
    let body = text.trim_start().strip_prefix("/*").ok_or(HEADER_HELP)?;
    let end = body.find("*/").ok_or(HEADER_HELP)?;
    let (header, css) = (&body[..end], &body[end + 2..]);
    let mut name = None;
    let mut contract = 1u32;
    let mut base = None;
    let mut tagged = false;
    for (index, raw) in header.lines().enumerate() {
        let line = raw.trim().trim_start_matches('*').trim();
        if line.is_empty() {
            continue;
        }
        if !tagged {
            let rest = line.strip_prefix("@vesta-theme").ok_or(HEADER_HELP)?.trim();
            tagged = true;
            if rest.is_empty() {
                continue;
            }
            return Err(format!(
                "Theme header line {}: put each setting on its own line",
                index + 1
            ));
        }
        let (key, value) = line
            .split_once(':')
            .ok_or_else(|| format!("Theme header line {}: expected `key: value`", index + 1))?;
        let value = value.trim();
        match key.trim() {
            "name" => name = Some(value.to_string()),
            "contract" => {
                contract = value.parse().map_err(|_| {
                    format!("Theme header line {}: contract must be a number", index + 1)
                })?
            }
            "base" => {
                base = Some(
                    serde_json::from_str::<serde_json::Value>(value).map_err(|e| {
                        format!(
                            "Theme header line {}: base must be a JSON object ({e})",
                            index + 1
                        )
                    })?,
                )
            }
            other => {
                return Err(format!(
                    "Theme header line {}: unknown key `{other}` (use name, contract or base)",
                    index + 1
                ))
            }
        }
    }
    if !tagged {
        return Err(HEADER_HELP.into());
    }
    let mut value = serde_json::json!({
        "type": "vesta-author-theme",
        "formatVersion": 1,
        "contractVersion": contract,
        "name": name.ok_or("Theme header needs a `name:` line")?,
        "css": css.trim(),
    });
    if let Some(base) = base {
        value["base"] = base;
    }
    Ok(value)
}

pub fn bounded_read(path: &Path, max: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(max as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > max {
        return Err("Appearance file exceeds size limit".into());
    }
    Ok(bytes)
}
impl Store {
    fn fresh() -> Self {
        Self {
            kind: "vesta-rewrite-appearance".into(),
            schema_version: SCHEMA,
            revision: 0,
            selected: DEFAULT_ID.into(),
            preferred_mode: Theme::default().mode,
            themes: vec![],
        }
    }

    fn retain_builtin(&mut self, mut fine_tune: Theme) {
        // Paper was removed from the catalog and rendered with Vesta's definition.
        if fine_tune.id == "paper" {
            fine_tune.id = DEFAULT_ID.into();
        }
        self.themes.retain(|entry| entry.id != fine_tune.id);
        self.themes.push(Entry {
            id: fine_tune.id.clone(),
            theme: LibraryTheme::Builtin { fine_tune },
            tweaks: Tweaks::default(),
        });
    }

    fn migrate(old: OldStore) -> Result<Self, String> {
        if old.kind != "vesta-rewrite-appearance"
            || old.schema_version != 2
            || old.imports.len() > MAX_CUSTOM_THEMES
        {
            return Err("Invalid previous appearance store".into());
        }
        old.built_in.validate()?;
        let mut state = Self::fresh();
        state.revision = old.revision;
        if let Some(previous) = old.previous_confirmed {
            if previous.built_in.validate().is_ok() {
                state.retain_builtin(previous.built_in);
            }
        }
        state.preferred_mode = old.built_in.mode.clone();
        let id = old.built_in.id.clone();
        state.retain_builtin(old.built_in);
        state.selected =
            old.selected
                .unwrap_or_else(|| if id == "paper" { DEFAULT_ID.into() } else { id });
        state
            .themes
            .extend(old.imports.into_iter().map(|entry| Entry {
                id: entry.id,
                theme: LibraryTheme::File {
                    document: entry.source,
                },
                tweaks: Tweaks::default(),
            }));
        state.migrate_presets();
        Ok(state)
    }

    pub fn read(root: &Path) -> Result<Self, String> {
        if !root.join(FILE).exists() {
            let mut state = Self::fresh();
            let mut theme = rewrite_theme::read_v1(root)?;
            theme.migrate_preset_defaults();
            state.preferred_mode = theme.mode.clone();
            state.selected = if theme.id == "paper" {
                DEFAULT_ID.into()
            } else {
                theme.id.clone()
            };
            if root.join("rewrite-theme-v1.json").exists() {
                state.retain_builtin(theme);
            }
            return Ok(state);
        }
        let bytes = bounded_read(&root.join(FILE), MAX_STORE)?;
        let envelope: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|e| format!("Invalid appearance store: {e}"))?;
        let mut state = match envelope["schemaVersion"].as_u64() {
            Some(2) => Self::migrate(serde_json::from_slice(&bytes).map_err(|e| e.to_string())?)?,
            Some(3) => {
                let mut state =
                    serde_json::from_slice::<Self>(&bytes).map_err(|e| e.to_string())?;
                state.migrate_presets();
                state
            }
            Some(version) if version == u64::from(SCHEMA) => {
                serde_json::from_slice::<Self>(&bytes).map_err(|e| e.to_string())?
            }
            _ => {
                return Err("Unsupported appearance store version. Original file preserved".into())
            }
        };
        state.schema_version = SCHEMA;
        state.validate_structure()?;
        // Older painted Turf copies saved the palette without its built-in metadata.
        for entry in &mut state.themes {
            if let LibraryTheme::Remix {
                origin,
                document: RemixDocument::File(AuthorFile::V2(recipe)),
            } = &mut entry.theme
            {
                if origin == "turf" && recipe.style_pack.is_none() {
                    Self::keep_builtin_traits(&Theme::preset(origin), recipe);
                }
            }
        }
        Ok(state)
    }

    /// Saved built-ins from before each had its own look keep the values people changed and take
    /// the new defaults for the rest. Runs once: the next save writes the current schema.
    fn migrate_presets(&mut self) {
        for entry in &mut self.themes {
            if let LibraryTheme::Builtin { fine_tune } = &mut entry.theme {
                fine_tune.migrate_preset_defaults();
            }
        }
    }

    fn validate_structure(&self) -> Result<(), String> {
        if self.kind != "vesta-rewrite-appearance"
            || self.revision >= 9_007_199_254_740_991
            || self.themes.len() > MAX_CUSTOM_THEMES + Theme::BUILT_INS.len()
            || self.custom_count() > MAX_CUSTOM_THEMES
            || !["system", "light", "dark"].contains(&self.preferred_mode.as_str())
        {
            return Err("Invalid appearance store budget or revision".into());
        }
        let mut ids = HashSet::new();
        if self.themes.iter().any(|entry| {
            let valid_id = match &entry.theme {
                LibraryTheme::Builtin { fine_tune } => {
                    Theme::BUILT_INS.contains(&entry.id.as_str()) && entry.id == fine_tune.id
                }
                _ => uuid::Uuid::parse_str(&entry.id).is_ok(),
            };
            !valid_id || !ids.insert(&entry.id)
        }) {
            return Err("Invalid appearance library IDs".into());
        }
        Ok(())
    }

    fn custom_count(&self) -> usize {
        self.themes
            .iter()
            .filter(|entry| !matches!(entry.theme, LibraryTheme::Builtin { .. }))
            .count()
    }

    pub fn snapshot(&self) -> AppearanceSnapshot {
        let mut warning = None;
        let themes: Vec<_> = self
            .themes
            .iter()
            .filter_map(|entry| match entry.snapshot() {
                Ok(item) => Some(item),
                Err(_) => {
                    warning =
                        Some("A theme could not be loaded. Its original data was preserved".into());
                    None
                }
            })
            .collect();
        let available = themes.iter().any(|item| match item {
            LibraryItem::Builtin { id, .. } => id == &self.selected,
            LibraryItem::Custom { theme, .. } => theme.id == self.selected,
        }) || (Theme::BUILT_INS.contains(&self.selected.as_str())
            && self.entry(&self.selected).is_err());
        let failed_theme = (!available).then(|| {
            self.entry(&self.selected)
                .ok()
                .and_then(Entry::name)
                .filter(|name| validate_name(name).is_ok())
                .unwrap_or("Saved theme")
                .to_owned()
        });
        AppearanceSnapshot {
            revision: self.revision,
            built_in: if available {
                self.control_theme(&self.selected)
            } else {
                Theme::default()
            },
            selected: if available {
                self.selected.clone()
            } else {
                DEFAULT_ID.into()
            },
            themes,
            warning,
            failed_theme,
            safe_fallback: false,
        }
    }

    fn builtin(&self, id: &str) -> Result<Theme, String> {
        if !Theme::BUILT_INS.contains(&id) {
            return Err("Unknown built-in theme".into());
        }
        if let Ok(Entry {
            theme: LibraryTheme::Builtin { fine_tune },
            ..
        }) = self.entry(id)
        {
            fine_tune.validate()?;
            return Ok(fine_tune.clone());
        }
        Ok(Theme::preset(id))
    }

    /// The built-in values the launcher runs on. The colour mode is the launcher's, not the theme's.
    fn control_theme(&self, id: &str) -> Theme {
        let mut theme = match self.entry(id) {
            Ok(Entry {
                theme:
                    LibraryTheme::Remix {
                        document: RemixDocument::Builtin(copy),
                        ..
                    },
                ..
            }) => copy.base.clone(),
            _ => self.builtin(id).unwrap_or_default(),
        };
        theme.mode.clone_from(&self.preferred_mode);
        theme
    }

    fn entry(&self, id: &str) -> Result<&Entry, String> {
        self.themes
            .iter()
            .find(|entry| entry.id == id)
            .ok_or_else(|| "Unknown theme".into())
    }

    pub fn has_css(&self, id: &str) -> Result<bool, String> {
        if Theme::BUILT_INS.contains(&id) {
            self.builtin(id)?;
            return Ok(false);
        }
        match self.entry(id)?.snapshot()? {
            LibraryItem::Custom { theme, .. } => Ok(!theme.css.is_empty()),
            LibraryItem::Builtin { .. } => Ok(false),
        }
    }

    pub fn check(&self, expected: u64) -> Result<(), String> {
        if self.revision != expected {
            return Err(format!(
                "Appearance revision conflict: expected {expected}, current {}",
                self.revision
            ));
        }
        Ok(())
    }

    pub fn persist(&mut self, root: &Path) -> Result<AppearanceSnapshot, String> {
        self.revision = self
            .revision
            .checked_add(1)
            .filter(|r| *r < 9_007_199_254_740_991)
            .ok_or("Appearance revision exhausted")?;
        self.validate_structure()?;
        let bytes = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        if bytes.len() > MAX_STORE {
            return Err("Appearance library exceeds size limit".into());
        }
        let path = root.join(FILE);
        if !root.join(ROLLBACK_FILE).exists() && path.exists() {
            if let Ok(previous) = bounded_read(&path, MAX_STORE) {
                if serde_json::from_slice::<serde_json::Value>(&previous)
                    .is_ok_and(|v| v["schemaVersion"] == 2)
                {
                    write_atomic(&root.join(ROLLBACK_FILE), &previous, false)?;
                }
            }
        }
        write_atomic(&path, &bytes, true)?;
        Ok(self.snapshot())
    }

    fn add(&mut self, theme: LibraryTheme) -> Result<String, String> {
        if self.custom_count() >= MAX_CUSTOM_THEMES {
            return Err(format!(
                "Theme library is full ({MAX_CUSTOM_THEMES} custom themes)"
            ));
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.themes.push(Entry {
            id: id.clone(),
            theme,
            tweaks: Tweaks::default(),
        });
        Ok(id)
    }

    /// Keep the person's tweaks to a theme without making a copy of it. Locked
    /// tweaks are refused. Built-ins and their v1 copies keep theirs in update_builtin.
    pub fn tweak(&mut self, id: &str, tweaks: Tweaks) -> Result<(), String> {
        tweaks.validate()?;
        let entry = self.entry(id)?;
        if entry.file().is_none() {
            return Err("This theme has its own appearance settings".into());
        }
        let locks = entry.locks();
        if tweaks.clone().without(&locks) != tweaks {
            return Err("This theme does not allow that change".into());
        }
        if let Some(entry) = self.themes.iter_mut().find(|entry| entry.id == id) {
            entry.tweaks = tweaks;
        }
        Ok(())
    }

    pub fn import(&mut self, contents: &str) -> Result<(), String> {
        if contents.len() > MAX_INPUT {
            return Err("Theme file exceeds 256 KiB".into());
        }
        let document = parse_author_source(contents)?;
        self.add_import(document, false)?;
        Ok(())
    }

    pub(super) fn import_vscode(&mut self, recipe: AuthorFileV2) -> Result<(), String> {
        if recipe.css.is_some() {
            return Err("VS Code themes must contain only colors".into());
        }
        let id = self.add_import(AuthorFile::V2(recipe), true)?;
        self.select(&id)
    }

    fn add_import(&mut self, document: AuthorFile, vscode: bool) -> Result<String, String> {
        author_css::refuse_motion_tokens(&document.validate()?)?;
        if self.themes.iter().any(|entry| {
            matches!(&entry.theme,
            LibraryTheme::File { document: existing } | LibraryTheme::Vscode { document: existing }
            if existing.is_duplicate(&document))
        }) {
            return Err("This theme is already imported".into());
        }
        self.add(if vscode {
            LibraryTheme::Vscode { document }
        } else {
            LibraryTheme::File { document }
        })
    }

    pub fn select(&mut self, id: &str) -> Result<(), String> {
        self.has_css(id)?;
        self.selected = id.to_owned();
        Ok(())
    }

    /// The built-in values a theme is made of: its own, or the ones it was copied from.
    fn builtin_base(&self, id: &str) -> Option<Theme> {
        match self.entry(id).ok().and_then(Entry::builtin_base) {
            Some(base) => Some(base.clone()),
            None => self.builtin(id).ok(),
        }
    }

    fn keep_builtin_traits(base: &Theme, recipe: &mut AuthorFileV2) {
        if Theme::BUILT_INS.contains(&base.id.as_str()) {
            let turf = base.id == "turf";
            recipe.locks = Theme::locks(&base.id).to_vec();
            recipe.style_pack = turf.then_some(StylePack::Turf);
            recipe.variant = (turf && base.variant == "plain").then_some(PackVariant::Plain);
        }
    }

    pub fn remove(&mut self, id: &str) -> Result<(usize, Entry), String> {
        if Theme::BUILT_INS.contains(&id) {
            return Err("Built-in themes cannot be removed".into());
        }
        let index = self
            .themes
            .iter()
            .position(|entry| entry.id == id)
            .ok_or("Unknown theme")?;
        if self.selected == id {
            self.select(DEFAULT_ID)?;
        }
        Ok((index, self.themes.remove(index)))
    }

    pub fn undo_removal(
        &mut self,
        (index, entry): (usize, Entry),
        previous: &str,
    ) -> Result<(), String> {
        self.themes.insert(index, entry);
        self.select(previous)
    }

    pub fn remix(&mut self, id: &str, builtin_name: Option<String>) -> Result<String, String> {
        let mut document = if Theme::BUILT_INS.contains(&id) {
            RemixDocument::Builtin(BuiltinCopy {
                name: builtin_name.ok_or("Missing built-in theme name")?,
                base: self.builtin(id)?,
            })
        } else {
            let entry = self.entry(id)?;
            entry.snapshot()?;
            match &entry.theme {
                LibraryTheme::Remix { document, .. } => document.clone(),
                _ => RemixDocument::File(entry.file().ok_or("Missing theme document")?.clone()),
            }
        };
        let name = document.name();
        validate_name(name)?;
        let name = format!("My {}", name.trim().chars().take(125).collect::<String>());
        document.rename(name);
        // A copy looks like the theme it was made from, tweaks included.
        let tweaks = self
            .entry(id)
            .map(|entry| entry.tweaks.clone())
            .unwrap_or_default();
        let created = self.add(LibraryTheme::Remix {
            origin: id.to_owned(),
            document,
        })?;
        if let Some(entry) = self.themes.iter_mut().find(|entry| entry.id == created) {
            entry.tweaks = tweaks;
        }
        Ok(created)
    }

    /// Repaint a remix with a v2 recipe, keeping its part CSS. Built-in and imported themes are
    /// never edited: Make it your own copies them first.
    pub fn paint(&mut self, id: &str, mut recipe: AuthorFileV2) -> Result<(), String> {
        let entry = self.entry(id)?;
        if !matches!(entry.theme, LibraryTheme::Remix { .. }) {
            return Err("Only your own themes can be painted".into());
        }
        recipe.name = entry.name().unwrap_or("My theme").to_owned();
        match entry.file() {
            Some(AuthorFile::V2(source)) => {
                recipe.css.clone_from(&source.css);
                recipe.keep_motion(Some(source));
                recipe.locks.clone_from(&source.locks);
                recipe.settings.clone_from(&source.settings);
                recipe.style_pack = source.style_pack;
                recipe.variant = source.variant;
                recipe.base = source.base;
            }
            file => {
                recipe.css = match file {
                    Some(AuthorFile::V1(file)) if !file.css.trim().is_empty() => {
                        Some(file.css.clone())
                    }
                    _ => None,
                };
                if matches!(file, Some(AuthorFile::V1(_))) {
                    recipe.keep_motion(None);
                }
                if let Some(base) = self.builtin_base(id) {
                    Self::keep_builtin_traits(&base, &mut recipe);
                }
            }
        }
        recipe.validate()?;
        if let Some(Entry {
            theme: LibraryTheme::Remix { document, .. },
            ..
        }) = self.themes.iter_mut().find(|entry| entry.id == id)
        {
            *document = RemixDocument::File(AuthorFile::V2(recipe));
        }
        self.selected = id.to_owned();
        Ok(())
    }

    /// Any theme in the library can take another name; built-ins keep theirs.
    pub fn rename(&mut self, id: &str, name: &str) -> Result<(), String> {
        validate_name(name.trim())?;
        let name = name.trim().to_owned();
        match self
            .themes
            .iter_mut()
            .find(|entry| entry.id == id)
            .map(|entry| &mut entry.theme)
        {
            Some(LibraryTheme::Remix { document, .. }) => document.rename(name),
            Some(LibraryTheme::File { document } | LibraryTheme::Vscode { document }) => {
                RemixDocument::rename_file(document, name)
            }
            _ => return Err("Built-in themes keep their names".into()),
        }
        Ok(())
    }

    pub fn export(
        &self,
        id: &str,
        portable: Option<AuthorFileV2>,
    ) -> Result<(String, Vec<u8>), String> {
        self.has_css(id)?;
        let entry = self.entry(id).ok();
        let file = entry.and_then(Entry::file);
        // A file leaves as it looks: the person's tweaks are written into it.
        let mut theme = match file {
            Some(AuthorFile::V2(file)) => file.clone().with_tweaks(
                &entry
                    .map(|entry| entry.tweaks.clone().without(&entry.locks()))
                    .unwrap_or_default(),
            ),
            _ => {
                let mut recipe = portable.ok_or("Missing portable theme colors")?;
                if let Some(base) = self.builtin_base(id) {
                    Self::keep_builtin_traits(&base, &mut recipe);
                }
                recipe
            }
        };
        if let Some(name) = entry.and_then(Entry::name) {
            theme.name = name.to_owned();
        }
        theme.css = match file {
            Some(AuthorFile::V1(file)) => {
                theme.keep_motion(None);
                Some(file.css.clone())
            }
            Some(AuthorFile::V2(file)) => file.css.clone(),
            None => None,
        };
        theme.validate()?;
        let bytes = serde_json::to_vec_pretty(&theme).map_err(|e| e.to_string())?;
        if bytes.len() > MAX_INPUT {
            return Err("Theme file exceeds 256 KiB".into());
        }
        Ok((theme.name, bytes))
    }

    pub fn update_builtin(
        &mut self,
        mut updates: HashMap<String, serde_json::Value>,
    ) -> Result<(), String> {
        let selecting = updates.contains_key("id");
        let sets_mode = updates.contains_key("mode");
        let id = match updates.remove("id") {
            Some(value) => value
                .as_str()
                .filter(|id| Theme::BUILT_INS.contains(id))
                .ok_or("Unknown built-in theme")?
                .to_owned(),
            None => self.snapshot().selected,
        };
        let builtin = Theme::BUILT_INS.contains(&id.as_str());
        let mode_only = !selecting && updates.len() == 1 && updates.contains_key("mode");
        let theme = if builtin {
            self.builtin(&id)?
        } else {
            self.control_theme(&id)
        };
        let mut value = serde_json::to_value(&theme).map_err(|e| e.to_string())?;
        let fields = value.as_object_mut().ok_or("Invalid built-in theme")?;
        for (key, value) in updates {
            if !fields.contains_key(&key) {
                return Err(format!("Unknown rewrite theme field: {key}"));
            }
            fields.insert(key, value);
        }
        let mut theme: Theme = serde_json::from_value(value).map_err(|e| e.to_string())?;
        // A locked field always keeps the theme's own value (Turf's finish and bevel).
        theme.apply_locks();
        theme.validate()?;
        let mode = theme.mode.clone();
        if builtin {
            self.retain_builtin(theme);
            if selecting || self.selected == id {
                self.select(&id)?;
            }
        } else if let Some(Entry {
            theme:
                LibraryTheme::Remix {
                    document: RemixDocument::Builtin(copy),
                    ..
                },
            ..
        }) = self.themes.iter_mut().find(|entry| entry.id == id)
        {
            copy.base = theme;
        } else if !mode_only {
            // A theme from a file has no built-in values; only the launcher's colour mode applies.
            return Err("This theme has its own appearance settings".into());
        }
        if sets_mode {
            self.preferred_mode = mode;
        }
        Ok(())
    }
}

pub fn write_atomic(path: &Path, bytes: &[u8], replace: bool) -> Result<(), String> {
    use std::io::Write;
    let directory = path.parent().ok_or("File has no parent directory")?;
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    temp.write_all(bytes).map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| e.to_string())?;
    if replace {
        temp.persist(path)
    } else {
        temp.persist_noclobber(path)
    }
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn load_snapshot(root: &Path) -> AppearanceSnapshot {
    load_appearance(root, false)
}

pub(super) fn load_startup_snapshot(root: &Path) -> AppearanceSnapshot {
    load_appearance(root, true)
}

fn load_appearance(root: &Path, selected_only: bool) -> AppearanceSnapshot {
    match Store::read(root) {
        Ok(mut store) => {
            if selected_only {
                store.themes.retain(|theme| theme.id == store.selected);
            }
            store.snapshot()
        }
        Err(error) => {
            let mut snapshot = Store::fresh().snapshot();
            snapshot.warning = Some(error);
            snapshot.failed_theme = Some("Saved theme".into());
            snapshot.safe_fallback = true;
            snapshot
        }
    }
}

/// The recovery switch can disable a broken selection without deleting its document.
pub fn recover(root: &Path, revision_floor: u64) -> Result<AppearanceSnapshot, String> {
    match Store::read(root) {
        Ok(mut state) => {
            if state.selected != DEFAULT_ID
                || state.builtin(DEFAULT_ID).is_err()
                || state.revision < revision_floor
            {
                state.revision = state.revision.max(revision_floor);
                if state.builtin(DEFAULT_ID).is_err() {
                    state.retain_builtin(Theme::default());
                }
                state.select(DEFAULT_ID)?;
                state.persist(root)
            } else {
                Ok(state.snapshot())
            }
        }
        Err(_) => Ok(load_snapshot(root)),
    }
}

pub fn reset(
    root: &Path,
    expected: u64,
    revision_floor: u64,
) -> Result<AppearanceSnapshot, String> {
    match Store::read(root) {
        Ok(mut state) => {
            if expected != state.revision.max(revision_floor) {
                return Err("Appearance revision conflict. Reload before reset".into());
            }
            state.revision = state.revision.max(revision_floor);
            state.themes.retain(|entry| entry.id != DEFAULT_ID);
            state.select(DEFAULT_ID)?;
            state.persist(root)
        }
        Err(_) => {
            let path = root.join(FILE);
            if std::fs::metadata(&path).is_ok_and(|m| m.len() > MAX_STORE as u64) {
                return Err("Oversized appearance store preserved".into());
            }
            if let Ok(bytes) = bounded_read(&path, MAX_STORE) {
                if serde_json::from_slice::<serde_json::Value>(&bytes).is_ok_and(|v| {
                    v["schemaVersion"]
                        .as_u64()
                        .is_some_and(|v| v > u64::from(SCHEMA))
                }) {
                    return Err("Unsupported future appearance schema. Reset refused".into());
                }
            }
            if expected != revision_floor {
                return Err("Appearance revision conflict. Reload before reset".into());
            }
            if path.exists() {
                std::fs::copy(
                    &path,
                    root.join(format!(
                        "rewrite-theme-v2.corrupt-{}.json",
                        uuid::Uuid::new_v4()
                    )),
                )
                .map_err(|e| e.to_string())?;
            }
            let mut fresh = Store::fresh();
            fresh.revision = revision_floor;
            fresh.persist(root)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn imports(snapshot: &AppearanceSnapshot) -> Vec<&ImportedTheme> {
        snapshot
            .themes
            .iter()
            .filter_map(|item| match item {
                LibraryItem::Custom { theme, .. } => Some(theme),
                _ => None,
            })
            .collect()
    }
    fn file(name: &str, css: &str) -> String {
        serde_json::json!({"type":"vesta-author-theme","formatVersion":1,"contractVersion":1,"name":name,"css":css}).to_string()
    }
    #[test]
    fn actual_classic_file_imports_inactive_and_returns_only_canonical_css() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.import(include_str!(
            "../../../../apps/desktop-solid/examples/windows-2000.vestatheme"
        ))
        .unwrap();
        let saved = s.persist(root.path()).unwrap();
        assert_eq!(saved.selected, DEFAULT_ID);
        assert_eq!(imports(&saved).len(), 1);
        assert!(imports(&saved)[0].css.starts_with("@layer theme.author {"));
        assert!(imports(&saved)[0].css.contains("[data-vesta"));
        assert!(!imports(&saved)[0].css.contains("data-vesta-theme-example"));
        assert_eq!(imports(&saved)[0].contract_version, 2);
        assert!(imports(&saved)[0].base.is_none());
        assert_eq!(
            serde_json::to_value(&imports(&saved)[0].recipe).unwrap()["modes"],
            "light"
        );
        assert!(serde_json::to_value(&imports(&saved)[0].recipe)
            .unwrap()
            .get("css")
            .is_none());
        assert_eq!(
            serde_json::to_value(&saved.built_in).unwrap()["mode"],
            "system"
        );
        assert_eq!(
            imports(&Store::read(root.path()).unwrap().snapshot())[0].css,
            imports(&saved)[0].css
        );
    }
    #[test]
    fn v2_fixtures_round_trip_and_can_be_selected() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        for fixture in [
            include_str!("../../../../apps/desktop-solid/examples/harbour.vestatheme"),
            include_str!("../../../../apps/desktop-solid/examples/windows-2000.vestatheme"),
        ] {
            let input: serde_json::Value = serde_json::from_str(fixture).unwrap();
            store.import(fixture).unwrap();
            assert!(store.import(fixture).is_err());
            let entry = store.themes.last().unwrap();
            assert_eq!(serde_json::to_value(entry.file().unwrap()).unwrap(), input);
            let id = entry.id.clone();
            store.select(&id).unwrap();
            store.persist(root.path()).unwrap();
            store = Store::read(root.path()).unwrap();
            assert_eq!(store.selected, id);
            assert_eq!(
                serde_json::to_value(store.themes.last().unwrap().file().unwrap()).unwrap(),
                input
            );
        }
        let snapshot = store.snapshot();
        assert_eq!(imports(&snapshot)[0].css, "");
        assert_eq!(imports(&snapshot)[0].name, "Harbour");
        assert_eq!(imports(&snapshot)[1].contract_version, 2);
    }
    #[test]
    fn v2_rejects_bad_schema_and_resource_values() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        let valid: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../apps/desktop-solid/examples/harbour.vestatheme"
        ))
        .unwrap();
        for (key, bad) in [
            ("type", serde_json::json!("vesta-author-theme")),
            ("colors", serde_json::json!({"frame":"#123"})),
            ("shape", serde_json::json!({"bevel":"emboss"})),
            ("shape", serde_json::json!({"frameInset":33})),
            ("shape", serde_json::json!({"rail":"gradient"})),
            ("shape", serde_json::json!({"rail":null})),
            ("shape", serde_json::json!({"rail":{"sidebar":101}})),
            ("shape", serde_json::json!({"rail":{"titlebar":null}})),
            ("shape", serde_json::json!({"rail":{"joint":"round"}})),
            ("shape", serde_json::json!({"rail":{"gutter":1}})),
            ("motion", serde_json::Value::Null),
            ("motion", serde_json::json!({"template":"vesta"})),
            ("motion", serde_json::json!({"speed":2})),
            ("motion", serde_json::json!({"distance":-1})),
            ("motion", serde_json::json!({"enterScale":0})),
            ("motion", serde_json::json!({"pressScale":0.94})),
            ("motion", serde_json::json!({"stagger":61})),
            ("motion", serde_json::json!({"lift":4})),
            ("motion", serde_json::json!({"lift":null})),
            ("motion", serde_json::json!({"easing":"bounce"})),
            ("motion", serde_json::json!({"duration":200})),
            ("light", serde_json::json!({"motion":{}})),
            ("dark", serde_json::json!({"motion":{}})),
            ("light", serde_json::Value::Null),
            ("roles", serde_json::json!({"unknown":"#123"})),
            (
                "roles",
                serde_json::json!({"track":"#123; visibility:hidden"}),
            ),
            (
                "roles",
                serde_json::json!({"rail-edge":"url(data:image/png;base64,AA)"}),
            ),
            (
                "roles",
                serde_json::json!({"frame-pattern":"https://example.invalid/tile.png"}),
            ),
            (
                "roles",
                serde_json::json!({"edge-raised":"inset 0 0 2px #000"}),
            ),
            ("light", serde_json::json!({"colors":{"frame":"#1234"}})),
            // One colour is a solid background now; none is still invalid.
            ("background", serde_json::json!({"stops":[]})),
            (
                "background",
                serde_json::json!({"stops":["#123","#456","#789","#abc"]}),
            ),
            (
                "background",
                serde_json::json!({"stops":["#123","url(x.png)"]}),
            ),
            (
                "background",
                serde_json::json!({"stops":["#123","#456"],"angle":400}),
            ),
            (
                "background",
                serde_json::json!({"stops":["#123","#456"],"harmony":"rainbow"}),
            ),
            (
                "background",
                serde_json::json!({"stops":["#123","#456"],"image":"x.png"}),
            ),
            ("light", serde_json::json!({"background":{"stops":[]}})),
            (
                "fonts",
                serde_json::json!({"ui":"https://example.invalid/font"}),
            ),
            (
                "css",
                serde_json::json!("@font-face { font-family: Foo; src: url(foo.woff) }"),
            ),
            (
                "css",
                serde_json::json!(":root { --vesta-asset: url(https://example.invalid/image) }"),
            ),
        ] {
            let mut input = valid.clone();
            input[key] = bad;
            assert!(
                store.import(&input.to_string()).is_err(),
                "accepted {input}"
            );
        }
        for (modes, value) in [("light", "dark"), ("dark", "light")] {
            let mut input = valid.clone();
            input["modes"] = serde_json::json!(modes);
            input["defaultMode"] = serde_json::json!(value);
            assert!(store.import(&input.to_string()).is_err());
            input.as_object_mut().unwrap().remove("defaultMode");
            input[value] = serde_json::json!({});
            assert!(store.import(&input.to_string()).is_err());
        }
        assert!(store.themes.is_empty());
    }
    #[test]
    fn v2_background_round_trips_at_the_top_and_in_a_variant() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        let mut input: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../apps/desktop-solid/examples/harbour.vestatheme"
        ))
        .unwrap();
        input["background"] = serde_json::json!({"stops":["#1b2a33","#24364a","#2d2a44"],"angle":112.5,"harmony":"close"});
        input["light"] = serde_json::json!({"background":{"stops":["#dfe8ee","#e4e0f0"]}});
        store.import(&input.to_string()).unwrap();
        let entry = store.themes.last().unwrap();
        assert_eq!(serde_json::to_value(entry.file().unwrap()).unwrap(), input);
    }

    #[test]
    fn v2_motion_survives_remix_paint_and_export() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        let mut input: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../apps/desktop-solid/examples/harbour.vestatheme"
        ))
        .unwrap();
        input["motion"] = serde_json::json!({
            "template":"drift", "speed":1.1, "distance":12.0, "enterScale":0.95,
            "pressScale":0.97, "stagger":45.0, "lift":3.0, "easing":"spring"
        });
        store.import(&input.to_string()).unwrap();
        let original = store.themes.last().unwrap().id.clone();
        assert_eq!(
            serde_json::to_value(store.entry(&original).unwrap().file().unwrap()).unwrap(),
            input
        );
        let copy = store.remix(&original, None).unwrap();
        let (_, exported) = store.export(&copy, None).unwrap();
        let exported: serde_json::Value = serde_json::from_slice(&exported).unwrap();
        assert_eq!(exported["motion"], input["motion"]);

        store.paint(&copy, recipe("#e9a23b")).unwrap();
        store.persist(root.path()).unwrap();
        let store = Store::read(root.path()).unwrap();
        let (_, exported) = store.export(&copy, None).unwrap();
        let exported: serde_json::Value = serde_json::from_slice(&exported).unwrap();
        assert_eq!(exported["colors"]["accent"], "#e9a23b");
        assert_eq!(exported["motion"], input["motion"]);
    }
    #[test]
    fn classic_stylesheet_form_imports_like_the_envelope() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.import(include_str!(
            "../../../../apps/desktop-solid/examples/windows-2000.css"
        ))
        .unwrap();
        let saved = s.persist(root.path()).unwrap();
        assert_eq!(imports(&saved)[0].name, "Windows 2000");
        assert!(imports(&saved)[0].css.starts_with("@layer theme.author {"));
        let base = serde_json::to_value(&imports(&saved)[0].base).unwrap();
        assert_eq!(base["mode"], "light");
        assert_eq!(base["material"], "flat");
        // Unlisted settings come from the defaults.
        assert_eq!(base["id"], "vesta");
    }
    #[test]
    fn stylesheet_headers_report_their_line() {
        for (input, needle) in [
            ("a{color:red}", "header comment"),
            (
                "/* @vesta-theme\n * colour: red\n */ a{color:red}",
                "line 2: unknown key",
            ),
            (
                "/* @vesta-theme\n * base: {mode}\n */ a{color:red}",
                "line 2: base must be a JSON object",
            ),
            ("/* @vesta-theme */ a{color:red}", "needs a `name:` line"),
            (
                "/* @vesta-theme\n name: X\n base: {\"shade\": 1}\n */ a{color:red}",
                "unknown field",
            ),
        ] {
            let error = parse_author_source(input).unwrap_err();
            assert!(error.contains(needle), "{input:?} gave {error:?}");
        }
        let partial = parse_author_source(
            &file("Partial", "a{color:red}")
                .replace("\"css\"", "\"base\":{\"mode\":\"dark\"},\"css\""),
        )
        .unwrap();
        let AuthorFile::V1(partial) = partial else {
            panic!("expected a v1 theme")
        };
        assert_eq!(serde_json::to_value(&partial.base).unwrap()["mode"], "dark");
    }
    #[test]
    fn strict_envelope_bounds_and_reset_preserve_library() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        for bad in [
            "{}".to_owned(),
            file("", "a{color:red}"),
            file("Good", "a{color:red}").replace("formatVersion\":1", "formatVersion\":2"),
            file("Good", "a{color:red}").replace("contractVersion\":1", "contractVersion\":2"),
            " ".repeat(MAX_INPUT + 1),
        ] {
            assert!(s.import(&bad).is_err());
            assert!(s.themes.is_empty());
        }
        let mut unknown: serde_json::Value =
            serde_json::from_str(&file("Good", "a{color:red}")).unwrap();
        unknown["path"] = serde_json::json!("/tmp/file");
        assert!(s.import(&unknown.to_string()).is_err());
        s.import(&file("Good", "a{color:red}")).unwrap();
        s.select(&s.themes[0].id.clone()).unwrap();
        let saved = s.persist(root.path()).unwrap();
        let recovered = recover(root.path(), 0).unwrap();
        assert_eq!(recovered.selected, DEFAULT_ID);
        assert_eq!(imports(&recovered).len(), 1);
        assert_eq!(recovered.revision, saved.revision + 1);
        assert_eq!(
            recover(root.path(), 0).unwrap().revision,
            recovered.revision
        );
        let reset = reset(root.path(), recovered.revision, 0).unwrap();
        assert_eq!(imports(&reset).len(), 1);
        assert_eq!(reset.selected, DEFAULT_ID);
        let path = root.path().join("bounded");
        std::fs::write(&path, [0; 32]).unwrap();
        assert!(bounded_read(&path, 31).is_err());
    }
    #[test]
    fn builtin_mutations_share_revision_and_selection_authority() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.update_builtin(HashMap::from([("hue".into(), serde_json::json!(42))]))
            .unwrap();
        s.persist(root.path()).unwrap();
        s.select("slate").unwrap();
        assert_eq!(s.selected, "slate");
        assert!(s
            .update_builtin(HashMap::from([("id".into(), serde_json::json!("custom"))]))
            .is_err());
        s.persist(root.path()).unwrap();
        let mut s = Store::read(root.path()).unwrap();
        assert!(s.check(1).is_err());
        assert_eq!(
            serde_json::to_value(s.snapshot().built_in).unwrap()["hue"],
            220.0
        );
        s.select("vesta").unwrap();
        assert_eq!(
            serde_json::to_value(s.snapshot().built_in).unwrap()["hue"],
            42.0
        );
    }
    #[test]
    fn inactive_import_ids_revision_and_active_delete() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.import(&file("Classic", "a{color:red}")).unwrap();
        s.import(&file("Classic", "a{color:blue}")).unwrap();
        assert_ne!(s.themes[0].id, s.themes[1].id);
        assert_eq!(s.selected, DEFAULT_ID);
        let snap = s.persist(root.path()).unwrap();
        assert_eq!(snap.revision, 1);
        assert!(s.check(0).is_err());
        let id = s.themes[0].id.clone();
        s.select(&id).unwrap();
        s.persist(root.path()).unwrap();
        s.remove(&id).unwrap();
        s.persist(root.path()).unwrap();
        assert_eq!(Store::read(root.path()).unwrap().selected, DEFAULT_ID);
    }
    #[test]
    fn rejection_and_failed_write_preserve_disk() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.persist(root.path()).unwrap();
        let before = std::fs::read(root.path().join(FILE)).unwrap();
        assert!(s.import(&file("Bad", "a{--x:url(bad)}")).is_err());
        assert!(s
            .import(&file("Bad", "a{--x:image-set('bad' 1x)}"))
            .is_err());
        assert!(s.persist(&root.path().join("missing")).is_err());
        assert_eq!(before, std::fs::read(root.path().join(FILE)).unwrap());
    }
    #[test]
    fn corrupt_recovery_and_future_protection() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join(FILE), "bad").unwrap();
        assert!(load_snapshot(root.path()).warning.is_some());
        reset(root.path(), 0, 0).unwrap();
        std::fs::write(root.path().join(FILE), r#"{"schemaVersion":99}"#).unwrap();
        assert!(reset(root.path(), 0, 0).is_err());
    }
    #[test]
    fn revalidate_on_load_and_preserve_legacy() {
        let root = tempfile::tempdir().unwrap();
        let legacy = serde_json::json!({"schemaVersion":1,"theme":Theme::default()}).to_string();
        std::fs::write(root.path().join("rewrite-theme-v1.json"), &legacy).unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.import(&file("Good", "a{color:red}")).unwrap();
        s.selected = s.themes[1].id.clone();
        let LibraryTheme::File {
            document: AuthorFile::V1(source),
        } = &mut s.themes[1].theme
        else {
            panic!("expected a v1 theme")
        };
        source.css = "a{background:url(bad)}".into();
        s.persist(root.path()).unwrap();
        let snap = load_snapshot(root.path());
        assert_eq!(snap.selected, DEFAULT_ID);
        assert!(imports(&snap).is_empty());
        assert!(snap.warning.is_some());
        assert_eq!(
            legacy,
            std::fs::read_to_string(root.path().join("rewrite-theme-v1.json")).unwrap()
        );
    }

    #[test]
    fn migrates_v2_with_stable_ids_fine_tunes_and_byte_exact_rollback() {
        let root = tempfile::tempdir().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let mut retained = Theme::preset("slate");
        retained.mode = "light".into();
        let old = serde_json::to_vec(&serde_json::json!({
            "type": "vesta-rewrite-appearance", "schemaVersion": 2, "revision": 42,
            "builtIn": retained, "selected": id,
            "imports": [{"id": id, "source": serde_json::from_str::<serde_json::Value>(&file("X", "a{color:red}")).unwrap()}],
            "previousConfirmed": {"builtIn": Theme::preset("legacy"), "selected": null}
        })).unwrap();
        let path = root.path().join(FILE);
        std::fs::write(&path, &old).unwrap();
        let mut s = Store::read(root.path()).unwrap();
        assert_eq!(s.selected, id);
        assert_eq!(s.revision, 42);
        assert_eq!(s.builtin("slate").unwrap().id, "slate");
        assert_eq!(
            serde_json::to_value(s.builtin("legacy").unwrap()).unwrap()["weight"],
            "heavy"
        );
        assert_eq!(std::fs::read(&path).unwrap(), old);
        let snapshot = s.persist(root.path()).unwrap();
        assert_eq!(snapshot.revision, 43);
        assert_eq!(snapshot.built_in.mode, "light");
        assert_eq!(std::fs::read(root.path().join(ROLLBACK_FILE)).unwrap(), old);
        assert_eq!(Store::read(root.path()).unwrap().selected, id);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&std::fs::read(path).unwrap()).unwrap()
                ["schemaVersion"],
            SCHEMA
        );
        // A v2 store predates the distinct built-ins; a retained value that is already the new
        // default stays as it is.
        assert_eq!(
            serde_json::to_value(s.builtin("slate").unwrap()).unwrap()["frameInset"],
            0.0
        );
    }

    /// What a built-in stored before it had its own look: the shared defaults with its hue,
    /// material, background and weight.
    fn before_distinct(id: &str, material: &str, background: &str) -> serde_json::Value {
        let mut theme = serde_json::to_value(Theme::default()).unwrap();
        theme["id"] = id.into();
        theme["hue"] = serde_json::to_value(Theme::preset(id)).unwrap()["hue"].clone();
        theme["material"] = material.into();
        theme["gradient"] = (background != "none").into();
        theme["gradientType"] = if background == "linear" {
            "linear"
        } else {
            "radial"
        }
        .into();
        theme
    }

    #[test]
    fn saved_builtins_take_their_distinct_defaults_but_keep_changed_values() {
        let root = tempfile::tempdir().unwrap();
        let slate = before_distinct("slate", "flat", "none");
        let mono = before_distinct("mono", "flat", "none");
        let haze = before_distinct("haze", "frosted", "radial");
        let aurora = before_distinct("aurora", "glass", "linear");
        // Someone tuned Sorbet: a thinner frame, the frosted finish and heavy lines.
        let mut sorbet = before_distinct("sorbet", "glass", "linear");
        sorbet["frameInset"] = 6.0.into();
        sorbet["material"] = "frosted".into();
        sorbet["bevel"] = "soft".into();
        sorbet["mode"] = "light".into();
        let mut vesta = serde_json::to_value(Theme::default()).unwrap();
        vesta["frameInset"] = 4.0.into();
        let legacy = serde_json::to_value(Theme::preset("legacy")).unwrap();
        let themes: Vec<_> = [&slate, &mono, &haze, &aurora, &sorbet, &vesta, &legacy]
            .into_iter()
            .map(|theme| serde_json::json!({"id": theme["id"], "source": "builtin", "fineTune": theme}))
            .collect();
        let old = serde_json::to_vec(&serde_json::json!({
            "type": "vesta-rewrite-appearance", "schemaVersion": 3, "revision": 7,
            "selected": "sorbet", "preferredMode": "dark", "themes": themes,
        }))
        .unwrap();
        let path = root.path().join(FILE);
        std::fs::write(&path, &old).unwrap();
        let read = |s: &Store, id: &str| serde_json::to_value(s.builtin(id).unwrap()).unwrap();
        let preset = |id: &str| serde_json::to_value(Theme::preset(id)).unwrap();

        let mut s = Store::read(root.path()).unwrap();
        // Untouched built-ins now match their current defaults exactly.
        for id in ["slate", "mono", "haze", "aurora"] {
            assert_eq!(read(&s, id), preset(id), "{id}");
        }
        assert_eq!(read(&s, "haze")["gradientType"], "linear");
        assert_eq!(read(&s, "haze")["gradientAngle"], 180.0);
        // Values the person changed are kept; the rest of Sorbet moves on.
        let tuned = read(&s, "sorbet");
        assert_eq!(tuned["frameInset"], 6.0);
        assert_eq!(tuned["material"], "frosted");
        assert_eq!(tuned["bevel"], "soft");
        assert_eq!(tuned["mode"], "light");
        assert_eq!(tuned["weight"], "heavy");
        assert_eq!(tuned["boardEdgeWidth"], 2.0);
        assert_eq!(tuned["borderWidth"], 2.0);
        // Vesta and Legacy Vesta did not change, so nothing moves.
        assert_eq!(read(&s, "vesta"), vesta);
        assert_eq!(read(&s, "legacy"), legacy);
        assert_eq!(s.snapshot().built_in.id, "sorbet");
        // Reading alone leaves the file as it was.
        assert_eq!(std::fs::read(&path).unwrap(), old);

        // Once saved under the new schema, a value set back to the old default is the person's.
        s.persist(root.path()).unwrap();
        let mut saved = Store::read(root.path()).unwrap();
        let mut entry = read(&saved, "slate");
        entry["frameInset"] = 16.into();
        saved.retain_builtin(serde_json::from_value(entry).unwrap());
        saved.persist(root.path()).unwrap();
        let again = Store::read(root.path()).unwrap();
        assert_eq!(read(&again, "slate")["frameInset"], 16.0);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&std::fs::read(&path).unwrap()).unwrap()
                ["schemaVersion"],
            SCHEMA
        );
    }

    #[test]
    fn remix_rename_export_and_removal_undo_keep_identity() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.import(include_str!(
            "../../../../apps/desktop-solid/examples/harbour.vestatheme"
        ))
        .unwrap();
        let origin = s.themes[0].id.clone();
        let id = s.remix(&origin, None).unwrap();
        assert_eq!(s.entry(&id).unwrap().name(), Some("My Harbour"));
        s.rename(&id, "Quiet Harbour").unwrap();
        // An imported theme takes a new name too; a built-in keeps its own.
        s.rename(&origin, "  Harbour at night ").unwrap();
        assert_eq!(s.entry(&origin).unwrap().name(), Some("Harbour at night"));
        assert!(s.rename("slate", "Mine").is_err());
        s.select(&id).unwrap();
        s.persist(root.path()).unwrap();
        let mut s = Store::read(root.path()).unwrap();
        let (name, bytes) = s.export(&id, None).unwrap();
        assert_eq!(name, "Quiet Harbour");
        let exported = parse_author_source(std::str::from_utf8(&bytes).unwrap()).unwrap();
        assert!(matches!(exported, AuthorFile::V2(_)));
        exported.validate().unwrap();
        let removed = s.remove(&id).unwrap();
        assert_eq!(s.selected, DEFAULT_ID);
        s.undo_removal(removed, &id).unwrap();
        assert_eq!(s.selected, id);
        assert!(
            matches!(&s.entry(&id).unwrap().theme, LibraryTheme::Remix { origin: parent, .. } if parent == &origin)
        );
    }

    fn recipe(accent: &str) -> AuthorFileV2 {
        serde_json::from_value(serde_json::json!({
            "type": "vesta-theme", "formatVersion": 2, "name": "Draft",
            "colors": { "frame": "#101418", "paper": "#161b20", "ink": "#e8eef2", "accent": accent },
            "shape": { "corners": "round", "frameInset": 8 }
        }))
        .unwrap()
    }

    #[test]
    fn turf_copies_keep_pack_and_locks_when_painted_reloaded_and_exported() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        let copy = store.remix("turf", Some("Turf".into())).unwrap();
        let draft = || recipe("#1aa3b8");
        let grassless = store.remix("turf", Some("Turf".into())).unwrap();
        store.select(&grassless).unwrap();
        store
            .update_builtin(HashMap::from([(
                "variant".into(),
                serde_json::json!("plain"),
            )]))
            .unwrap();

        let check_export = |store: &Store, id: &str, portable| {
            let (_, bytes) = store.export(id, portable).unwrap();
            let exported: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(exported["stylePack"], "turf");
            assert_eq!(exported["locks"], serde_json::json!(["finish", "bevel"]));
            exported["variant"].clone()
        };
        assert!(check_export(&store, &copy, Some(draft())).is_null());
        assert_eq!(check_export(&store, &grassless, Some(draft())), "plain");
        // Twice: first from the built-in's values, then from the painted file.
        for id in [&copy, &grassless, &grassless] {
            store.paint(id, draft()).unwrap();
        }
        store.persist(root.path()).unwrap();
        let store = Store::read(root.path()).unwrap();
        assert_eq!(check_export(&store, &grassless, None), "plain");
        for id in [copy, grassless] {
            check_export(&store, &id, None);
            assert!(store.entry(&id).unwrap().locks().contains(&Lock::Finish));
        }
    }

    #[test]
    fn custom_theme_count_and_total_size_are_independent_limits() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        for _ in 0..64 {
            store.remix("vesta", Some("Vesta".into())).unwrap();
        }
        assert!(store.remix("vesta", Some("Vesta".into())).is_err());
        store.persist(root.path()).unwrap();
        assert_eq!(Store::read(root.path()).unwrap().custom_count(), 64);
        let before = std::fs::read(root.path().join(FILE)).unwrap();

        let mut large_store = Store::fresh();
        for index in 0..32 {
            let css = format!(
                ":scope {{ --vesta-color-accent: red; }}/*{}*/",
                "x".repeat(100 * 1024)
            );
            large_store
                .import(&file(&format!("Large {index}"), &css))
                .unwrap();
        }
        assert_eq!(
            large_store.persist(root.path()).unwrap_err(),
            "Appearance library exceeds size limit"
        );
        assert_eq!(std::fs::read(root.path().join(FILE)).unwrap(), before);
    }

    #[test]
    fn paint_never_edits_originals_and_repaints_its_remix() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        assert!(s.paint(DEFAULT_ID, recipe("#1aa3b8")).is_err());
        assert_eq!(s.custom_count(), 0, "painting never makes a copy");
        let id = s.remix(DEFAULT_ID, Some("Vesta".into())).unwrap();
        s.paint(&id, recipe("#1aa3b8")).unwrap();
        assert_eq!(s.selected, id);
        assert_eq!(s.entry(&id).unwrap().name(), Some("My Vesta"));
        assert!(s.entry(DEFAULT_ID).is_err(), "the built-in stays untouched");
        s.paint(&id, recipe("#e9a23b")).unwrap();
        assert_eq!(s.custom_count(), 1);
        let Some(AuthorFile::V2(painted)) = s.entry(&id).unwrap().file() else {
            panic!("expected a v2 remix")
        };
        assert_eq!(painted.name, "My Vesta");
        assert!(serde_json::to_string(painted).unwrap().contains("#e9a23b"));

        s.import(include_str!(
            "../../../../apps/desktop-solid/examples/windows-2000.vestatheme"
        ))
        .unwrap();
        let file = s.themes.last().unwrap().id.clone();
        let before = serde_json::to_string(s.entry(&file).unwrap().file().unwrap()).unwrap();
        assert!(s.paint(&file, recipe("#0a246a")).is_err());
        let copy = s.remix(&file, None).unwrap();
        s.paint(&copy, recipe("#0a246a")).unwrap();
        assert_eq!(
            before,
            serde_json::to_string(s.entry(&file).unwrap().file().unwrap()).unwrap()
        );
        let Some(AuthorFile::V2(copy)) = s.entry(&copy).unwrap().file() else {
            panic!("expected a v2 remix")
        };
        assert!(copy.css.is_some(), "part CSS travels with the paint");
        s.persist(root.path()).unwrap();
        assert!(load_snapshot(root.path()).warning.is_none());
    }

    #[test]
    fn colour_mode_belongs_to_the_launcher_not_the_theme() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        let mode = |store: &Store| store.snapshot().built_in.mode;
        store
            .update_builtin(HashMap::from([("mode".into(), serde_json::json!("light"))]))
            .unwrap();
        // A tuned built-in saved with another mode, a copy and a file theme all keep the launcher's.
        let mut sorbet = Theme::preset("sorbet");
        sorbet.mode = "dark".into();
        store.retain_builtin(sorbet);
        store.select("sorbet").unwrap();
        assert_eq!(mode(&store), "light");
        let copy = store.remix("slate", Some("Mine".into())).unwrap();
        store.select(&copy).unwrap();
        assert_eq!(mode(&store), "light");
        // Changing a theme's other values leaves the mode alone; changing the mode changes it everywhere.
        store
            .update_builtin(HashMap::from([("hue".into(), serde_json::json!(40))]))
            .unwrap();
        assert_eq!(mode(&store), "light");
        store
            .update_builtin(HashMap::from([("mode".into(), serde_json::json!("dark"))]))
            .unwrap();
        store.select("mono").unwrap();
        assert_eq!(mode(&store), "dark");
        // A failed change does not move it.
        store.select(&copy).unwrap();
        assert!(store
            .update_builtin(HashMap::from([
                ("mode".into(), serde_json::json!("light")),
                ("bogus".into(), serde_json::json!(1)),
            ]))
            .is_err());
        assert_eq!(mode(&store), "dark");
        store.persist(root.path()).unwrap();
        assert_eq!(mode(&Store::read(root.path()).unwrap()), "dark");
    }

    #[test]
    fn painted_recipe_persists_scheme_preference() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        let id = store.remix(DEFAULT_ID, Some("Vesta".into())).unwrap();
        store.paint(&id, recipe("#1aa3b8")).unwrap();
        let before = serde_json::to_value(store.entry(&id).unwrap().file().unwrap()).unwrap();
        for mode in ["light", "dark", "system"] {
            store
                .update_builtin(HashMap::from([("mode".into(), serde_json::json!(mode))]))
                .unwrap();
            store.persist(root.path()).unwrap();
            store = Store::read(root.path()).unwrap();
            let snapshot = store.snapshot();
            assert_eq!(snapshot.selected, id);
            assert_eq!(snapshot.built_in.mode, mode);
            assert_eq!(
                serde_json::to_value(store.entry(&id).unwrap().file().unwrap()).unwrap(),
                before
            );
        }
    }

    #[test]
    fn lights_and_a_built_ins_traits_are_checked_kept_and_exported() {
        let file = |extra: serde_json::Value| {
            let mut value = serde_json::json!({"type":"vesta-theme","formatVersion":2,"name":"Lit",
                "colors":{"frame":"#101418","paper":"#161b20","ink":"#e8eef2","accent":"#3aa0c8"}});
            value
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            serde_json::from_value::<AuthorFileV2>(value)
                .map_err(|error| error.to_string())
                .and_then(|file| file.validate().map(|_| file))
        };
        let light = serde_json::json!({"color":"#123456","x":62.0,"y":108.0,"size":40.0});
        let full = serde_json::json!({
            "background":{"lights":[light, {"color":"#abc","x":-25.0,"y":125.0}]},
            "light":{"background":{"lights":[light]}},
            "dark":{"background":{"stops":["#123","#456","#789"],"positions":[0.0,25.0,55.0]}},
            "translucency":60.0,"grain":20.0,"weight":"heavy","base":"turf",
            "palette":{"hue":207.0,"colour":60.0,"mix":"close"},
            "locks":["translucency","grain","weight"],
        });
        let saved = serde_json::to_value(file(full.clone()).unwrap()).unwrap();
        for (key, value) in full.as_object().unwrap() {
            assert_eq!(&saved[key], value, "{key}");
        }
        for bad in [
            serde_json::json!({"background":{}}),
            serde_json::json!({"background":{"lights":[]}}),
            serde_json::json!({"background":{"lights":[light, light, light, light]}}),
            serde_json::json!({"background":{"lights":[light],"stops":["#123"]}}),
            serde_json::json!({"background":{"lights":[light],"angle":90}}),
            serde_json::json!({"background":{"lights":[{"color":"red","x":0,"y":0}]}}),
            serde_json::json!({"background":{"lights":[{"color":"#123","x":126,"y":0}]}}),
            serde_json::json!({"background":{"lights":[{"color":"#123","x":0,"y":0,"size":101}]}}),
            serde_json::json!({"background":{"lights":[{"color":"#123","x":0,"y":0,"blur":1}]}}),
            serde_json::json!({"background":{"stops":["#123","#456"],"positions":[0]}}),
            serde_json::json!({"background":{"stops":["#123"],"positions":[101]}}),
            serde_json::json!({"translucency":101}),
            serde_json::json!({"grain":-1}),
            serde_json::json!({"weight":"bold"}),
            serde_json::json!({"base":"nope"}),
            serde_json::json!({"palette":{"hue":361,"colour":0,"mix":"own"}}),
            serde_json::json!({"palette":{"hue":1,"colour":0,"mix":"triadic"}}),
        ] {
            assert!(file(bad.clone()).is_err(), "{bad}");
        }
        for id in Theme::BUILT_INS {
            assert!(file(serde_json::json!({ "base": id })).is_ok(), "{id}");
        }

        // Painting again keeps the built-in a copy was made from, and its tweaks bake on export.
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        let id = store.remix(DEFAULT_ID, Some("Vesta".into())).unwrap();
        let mut painted = recipe("#1aa3b8");
        painted.base = file(serde_json::json!({"base":"vesta"})).unwrap().base;
        store.paint(&id, painted).unwrap();
        store.paint(&id, recipe("#e9a23b")).unwrap();
        let Some(AuthorFile::V2(source)) = store.entry(&id).unwrap().file() else {
            panic!("expected a v2 remix")
        };
        let tweaks: super::super::author_theme_v2::Tweaks =
            serde_json::from_value(serde_json::json!({"translucency":30.0,"weight":"light"}))
                .unwrap();
        tweaks.validate().unwrap();
        let baked = serde_json::to_value(source.clone().with_tweaks(&tweaks)).unwrap();
        assert_eq!(baked["base"], "vesta");
        assert_eq!(baked["translucency"], 30.0);
        assert_eq!(baked["weight"], "light");
    }

    #[test]
    fn builtin_fine_tune_reads_old_files_and_checks_new_fields() {
        let mut old = serde_json::to_value(Theme::preset("vesta")).unwrap();
        for key in ["corners", "bevel", "rail", "frameInset", "boardEdgeWidth"] {
            old.as_object_mut().unwrap().remove(key);
        }
        let theme: Theme = serde_json::from_value(old).unwrap();
        theme.validate().unwrap();
        let mut value = serde_json::to_value(&theme).unwrap();
        assert_eq!(value["frameInset"], 16.0);
        // Built-ins are edge-free unless the fine tune turns the sheet edge on.
        assert_eq!(value["boardEdgeWidth"], 0.0);
        value["rail"] = "titlebar".into();
        serde_json::from_value::<Theme>(value.clone())
            .unwrap()
            .validate()
            .unwrap();
        for bars in [
            serde_json::json!({"sidebar":0.0,"titlebar":40.0,"joint":"clean"}),
            serde_json::json!({"titlebar":40.0}),
            serde_json::json!({"library":true,"joint":"blend"}),
        ] {
            value["rail"] = bars.clone();
            let theme: Theme = serde_json::from_value(value.clone()).unwrap();
            theme.validate().unwrap();
            assert_eq!(serde_json::to_value(&theme).unwrap()["rail"], bars);
        }
        for bad in [
            serde_json::json!({"sidebar":-1}),
            serde_json::json!({"joint":"round"}),
            serde_json::json!({"gutter":1}),
        ] {
            value["rail"] = bad;
            assert!(serde_json::from_value::<Theme>(value.clone())
                .map_err(|error| error.to_string())
                .and_then(|theme| theme.validate())
                .is_err());
        }
        value["rail"] = "auto".into();
        value["frameInset"] = 40.into();
        assert!(serde_json::from_value::<Theme>(value.clone())
            .unwrap()
            .validate()
            .is_err());
        value["frameInset"] = 0.into();
        value["rail"] = "sideways".into();
        assert!(serde_json::from_value::<Theme>(value)
            .unwrap()
            .validate()
            .is_err());
    }

    fn tweak(value: serde_json::Value) -> Tweaks {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn tweaks_stay_beside_the_file_without_a_copy_and_locks_are_refused() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.import(
            &serde_json::json!({
                "type": "vesta-theme", "formatVersion": 2, "name": "Locked",
                "colors": { "frame": "#101418", "paper": "#161b20", "ink": "#e8eef2", "accent": "#3aa0c8" },
                "finish": "flat", "shape": { "bevel": "classic", "frameInset": 4 },
                "locks": ["finish", "bevel"]
            })
            .to_string(),
        )
        .unwrap();
        let id = s.themes.last().unwrap().id.clone();
        let before = serde_json::to_string(s.entry(&id).unwrap().file().unwrap()).unwrap();
        s.tweak(
            &id,
            tweak(serde_json::json!({ "frameInset": 20, "rail": "content", "texture": "grain" })),
        )
        .unwrap();
        assert_eq!(s.custom_count(), 1, "a tweak never makes a copy");
        assert_eq!(
            before,
            serde_json::to_string(s.entry(&id).unwrap().file().unwrap()).unwrap()
        );
        assert!(s
            .tweak(&id, tweak(serde_json::json!({ "finish": "glass" })))
            .is_err());
        assert!(s
            .tweak(&id, tweak(serde_json::json!({ "bevel": "pixel" })))
            .is_err());
        assert!(s
            .tweak(&id, tweak(serde_json::json!({ "frameInset": 40 })))
            .is_err());
        assert!(s
            .tweak(
                &id,
                tweak(serde_json::json!({ "rail": { "sidebar": 101 } }))
            )
            .is_err());
        assert!(serde_json::from_value::<Tweaks>(serde_json::json!({ "hue": 3 })).is_err());
        assert!(s
            .tweak("vesta", tweak(serde_json::json!({ "frameInset": 2 })))
            .is_err());

        // Saved and read back; the snapshot carries them for the page.
        s.persist(root.path()).unwrap();
        let mut s = Store::read(root.path()).unwrap();
        let item = s.snapshot().themes.into_iter().find_map(|item| match item {
            LibraryItem::Custom { theme, .. } if theme.id == id => Some(theme),
            _ => None,
        });
        assert_eq!(
            item.unwrap().tweaks,
            tweak(serde_json::json!({ "frameInset": 20, "rail": "content", "texture": "grain" }))
        );

        // A copy looks like the theme it came from; an export is written as it looks.
        let copy = s.remix(&id, None).unwrap();
        assert_eq!(s.entry(&copy).unwrap().tweaks, s.entry(&id).unwrap().tweaks);
        let (_, bytes) = s.export(&id, None).unwrap();
        let exported: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(exported["shape"]["frameInset"], 20.0);
        assert_eq!(exported["shape"]["rail"], "content");
        for rail in [
            serde_json::json!({ "sidebar": 0.0, "joint": "clean" }),
            serde_json::json!({ "sidebar": 15.0, "titlebar": 100.0 }),
        ] {
            let mut other = Store::read(root.path()).unwrap();
            other
                .tweak(&id, tweak(serde_json::json!({ "rail": rail })))
                .unwrap();
            let (_, bytes) = other.export(&id, None).unwrap();
            let exported: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(exported["shape"]["rail"], rail);
        }
        assert_eq!(exported["shape"]["bevel"], "classic");
        assert_eq!(exported["roles"]["frame-pattern"], "grain");
        assert_eq!(exported["locks"], serde_json::json!(["finish", "bevel"]));

        // Painting a remix keeps its tweaks apart; Reset clears them.
        s.paint(&copy, recipe("#e9a23b")).unwrap();
        assert!(!s.entry(&copy).unwrap().tweaks.is_empty());
        s.tweak(&copy, Tweaks::default()).unwrap();
        assert!(s.entry(&copy).unwrap().tweaks.is_empty());
        s.persist(root.path()).unwrap();
        assert!(load_snapshot(root.path()).warning.is_none());
    }

    #[test]
    fn one_colour_backgrounds_load_and_unknown_locks_and_settings_are_rejected() {
        let file = |extra: serde_json::Value| {
            let mut value = serde_json::json!({
                "type": "vesta-theme", "formatVersion": 2, "name": "Solid",
                "colors": { "frame": "#101418", "paper": "#161b20", "ink": "#e8eef2", "accent": "#3aa0c8" }
            });
            value
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            parse_author_source(&value.to_string()).and_then(|file| file.validate().map(|_| file))
        };
        assert!(file(serde_json::json!({ "background": { "stops": ["#123"] } })).is_ok());
        assert!(file(serde_json::json!({ "background": { "stops": [] } })).is_err());
        assert!(file(
            serde_json::json!({ "background": { "stops": ["#123", "#234", "#345", "#456"] } })
        )
        .is_err());
        assert!(file(serde_json::json!({ "locks": ["frameInset", "texture"] })).is_ok());
        assert!(file(serde_json::json!({ "locks": ["hue"] })).is_err());
        assert!(file(serde_json::json!({ "settings": [] })).is_ok());
        assert!(file(serde_json::json!({ "settings": ["rail", "border"] })).is_ok());
        assert!(file(serde_json::json!({ "settings": ["hue"] })).is_err());
        assert!(file(serde_json::json!({ "settings": null })).is_err());
        assert!(file(serde_json::json!({ "variant": "plain" })).is_ok());
        assert!(file(serde_json::json!({ "variant": "dusk" })).is_err());
    }

    #[test]
    fn a_files_own_settings_travel_with_copies_paints_and_exports() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        let mut value = serde_json::to_value(recipe("#1aa3b8")).unwrap();
        value["settings"] = serde_json::json!(["border"]);
        s.import(&value.to_string()).unwrap();
        let id = s.themes.last().unwrap().id.clone();
        let copy = s.remix(&id, None).unwrap();
        s.paint(&copy, recipe("#e9a23b")).unwrap();
        s.persist(root.path()).unwrap();
        let s = Store::read(root.path()).unwrap();
        for id in [id, copy] {
            let (_, bytes) = s.export(&id, None).unwrap();
            let exported: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(exported["settings"], serde_json::json!(["border"]));
        }
    }

    #[test]
    fn a_variant_is_stored_checked_and_cleared() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.select("aurora").unwrap();
        let mut set = |value: &str| {
            s.update_builtin(HashMap::from([(
                "variant".into(),
                serde_json::json!(value),
            )]))
            .map(|_| s.snapshot().built_in.variant)
        };
        assert_eq!(set("dusk").unwrap(), "dusk");
        assert!(set("nowhere").is_err());
        assert_eq!(set("auto").unwrap(), "auto");
        // Saved before variants existed.
        let mut old = serde_json::to_value(Theme::preset("aurora")).unwrap();
        old.as_object_mut().unwrap().remove("variant");
        assert_eq!(
            serde_json::from_value::<Theme>(old).unwrap().variant,
            "auto"
        );
    }

    #[test]
    fn turf_keeps_its_own_finish_and_bevel_whatever_is_asked() {
        let root = tempfile::tempdir().unwrap();
        let mut s = Store::read(root.path()).unwrap();
        s.select("turf").unwrap();
        s.update_builtin(HashMap::from([
            ("material".into(), serde_json::json!("glass")),
            ("bevel".into(), serde_json::json!("pixel")),
            ("frameInset".into(), serde_json::json!(12)),
        ]))
        .unwrap();
        let turf = serde_json::to_value(s.snapshot().built_in).unwrap();
        assert_eq!(turf["material"], "flat");
        assert_eq!(turf["bevel"], "auto");
        assert_eq!(turf["frameInset"], 12.0);
        // Other built-ins lock nothing.
        s.select("vesta").unwrap();
        s.update_builtin(HashMap::from([(
            "material".into(),
            serde_json::json!("flat"),
        )]))
        .unwrap();
        assert_eq!(
            serde_json::to_value(s.snapshot().built_in).unwrap()["material"],
            "flat"
        );
    }
}
