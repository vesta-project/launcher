//! Reads VS Code colour data into the portable Vesta v2 contract.
use super::{author_theme_store::MAX_INPUT, author_theme_v2::AuthorFileV2};
use serde_json::{json, Map, Value};
use std::{
    collections::BTreeMap,
    io::{Cursor, Read},
};
use zip::{CompressionMethod, ZipArchive};

pub(super) const MAX_VSIX_INPUT: usize = 16 * 1024 * 1024;
const MAX_ENTRIES: usize = 1024;
const MAX_ENTRY_SIZE: u64 = 8 * 1024 * 1024;
const MAX_ARCHIVE_SIZE: u64 = 32 * 1024 * 1024;
const MAX_JSON_TOTAL: usize = 4 * 1024 * 1024;
const MAX_THEMES: usize = 32;
const MAX_INCLUDE_DEPTH: usize = 8;
const NOT_A_THEME: &str = "This doesn't look like a VS Code color theme.";

fn jsonc(text: &str) -> Result<Value, String> {
    let mut bytes = text.trim_start_matches('\u{feff}').as_bytes().to_vec();
    let (mut i, mut previous, mut before_previous) = (0, None, None);
    while i < bytes.len() {
        match bytes[i] {
            b'"' => {
                // Keep strings byte-for-byte, including comment markers and escaped quotes.
                (before_previous, previous) = (previous, Some(i));
                i += 1;
                while i < bytes.len() {
                    let byte = bytes[i];
                    i += 1;
                    if byte == b'"' {
                        break;
                    }
                    if byte == b'\\' {
                        i += 1;
                    }
                }
                continue;
            }
            b'/' if bytes.get(i + 1) == Some(&b'/') => {
                let start = i;
                while i < bytes.len() && !matches!(bytes[i], b'\r' | b'\n') {
                    i += 1;
                }
                bytes[start..i].fill(b' ');
                continue;
            }
            b'/' if bytes.get(i + 1) == Some(&b'*') => {
                let start = i;
                i += 2;
                while i + 1 < bytes.len() && bytes[i..i + 2] != *b"*/" {
                    i += 1;
                }
                if i + 1 >= bytes.len() {
                    return Err("Unterminated comment in VS Code theme".into());
                }
                i += 2;
                bytes[start..i].fill(b' ');
                continue;
            }
            byte if byte.is_ascii_whitespace() => {}
            byte => {
                if matches!(byte, b']' | b'}') {
                    if let (Some(comma), Some(before)) = (previous, before_previous) {
                        if bytes[comma] == b',' && !matches!(bytes[before], b'[' | b'{') {
                            bytes[comma] = b' ';
                        }
                    }
                }
                (before_previous, previous) = (previous, Some(i));
            }
        }
        i += 1;
    }
    serde_json::from_slice(&bytes).map_err(|_| "Invalid JSON in VS Code theme".into())
}

#[derive(Clone, Copy)]
struct Rgb([u8; 3]);

impl Rgb {
    const BLACK: Self = Self([0; 3]);
    const WHITE: Self = Self([255; 3]);

    fn hex(self) -> String {
        let [r, g, b] = self.0;
        format!("#{r:02x}{g:02x}{b:02x}")
    }

    fn composite(self, front: Self, alpha: u8) -> Self {
        let alpha = u16::from(alpha);
        Self(std::array::from_fn(|i| {
            ((u16::from(front.0[i]) * alpha + u16::from(self.0[i]) * (255 - alpha) + 127) / 255)
                as u8
        }))
    }

    fn linear(self) -> [f64; 3] {
        self.0.map(|value| {
            let value = f64::from(value) / 255.0;
            if value <= 0.04045 {
                value / 12.92
            } else {
                ((value + 0.055) / 1.055).powf(2.4)
            }
        })
    }

    fn luminance(self) -> f64 {
        let [r, g, b] = self.linear();
        0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    // Matches the runtime's Oklab mix when an alpha colour sits on a derived layer.
    fn mix(self, other: Self, amount: f64) -> Self {
        fn lab(color: Rgb) -> [f64; 3] {
            let [r, g, b] = color.linear();
            let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
            let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
            let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
            [
                0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
                1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
            ]
        }
        let from = lab(self);
        let to = lab(other);
        let [light, a, b] = std::array::from_fn(|i| from[i] + (to[i] - from[i]) * amount);
        let l = (light + 0.3963377774 * a + 0.2158037573 * b).powi(3);
        let m = (light - 0.1055613458 * a - 0.0638541728 * b).powi(3);
        let s = (light - 0.0894841775 * a - 1.2914855480 * b).powi(3);
        Self(
            [
                4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
            ]
            .map(|value| {
                let value = value.clamp(0.0, 1.0);
                let srgb = if value <= 0.0031308 {
                    12.92 * value
                } else {
                    1.055 * value.powf(1.0 / 2.4) - 0.055
                };
                (srgb * 255.0).round() as u8
            }),
        )
    }
}

fn hex_color(value: &Value, background: Rgb) -> Option<Rgb> {
    let digits = value.as_str()?.strip_prefix('#')?.as_bytes();
    let digit = |b: u8| char::from(b).to_digit(16).map(|v| v as u8);
    let (rgba, count) = match digits.len() {
        3 | 4 => (
            digits
                .iter()
                .map(|b| digit(*b).map(|v| v * 17))
                .collect::<Option<Vec<_>>>()?,
            digits.len(),
        ),
        6 | 8 => (
            digits
                .chunks_exact(2)
                .map(|pair| Some(digit(pair[0])? * 16 + digit(pair[1])?))
                .collect::<Option<Vec<_>>>()?,
            digits.len() / 2,
        ),
        _ => return None,
    };
    Some(background.composite(
        Rgb([rgba[0], rgba[1], rgba[2]]),
        if count == 4 { rgba[3] } else { 255 },
    ))
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Mode {
    Light,
    Dark,
    HighContrastLight,
    HighContrastDark,
}

impl Mode {
    fn from_ui_theme(kind: &str) -> Option<Self> {
        match kind {
            "vs" => Some(Self::Light),
            "vs-dark" => Some(Self::Dark),
            "hc-light" | "hc-black" => theme_type(kind),
            _ => None,
        }
    }

    fn is_light(self) -> bool {
        matches!(self, Self::Light | Self::HighContrastLight)
    }

    fn opposite(self) -> Self {
        match self {
            Self::Light => Self::Dark,
            Self::Dark => Self::Light,
            Self::HighContrastLight => Self::HighContrastDark,
            Self::HighContrastDark => Self::HighContrastLight,
        }
    }
}

#[derive(Default)]
struct Palette {
    colors: Map<String, Value>,
    kind: Option<Mode>,
}

fn name(value: &Value) -> Option<&str> {
    ["label", "name"].iter().find_map(|key| {
        value[*key]
            .as_str()
            .map(str::trim)
            .filter(|v| !v.is_empty())
    })
}

fn file_stem(filename: &str) -> &str {
    filename.rsplit_once('.').map_or(filename, |(stem, _)| stem)
}

fn theme_type(kind: &str) -> Option<Mode> {
    match kind {
        "light" => Some(Mode::Light),
        "dark" => Some(Mode::Dark),
        "hc-light" => Some(Mode::HighContrastLight),
        "hc-black" => Some(Mode::HighContrastDark),
        _ => None,
    }
}

impl Palette {
    fn extend(&mut self, document: &Value) {
        if let Some(colors) = document["colors"].as_object() {
            self.colors.extend(colors.clone());
        }
        if let Some(mode) = document["type"].as_str().and_then(theme_type) {
            self.kind = Some(mode);
        }
    }

    fn mode(&self, ui_theme: Option<Mode>) -> Mode {
        self.kind.or(ui_theme).unwrap_or_else(|| {
            let paper = self
                .colors
                .get("editor.background")
                .and_then(|value| hex_color(value, Rgb::BLACK));
            if paper.is_some_and(|p| p.luminance() >= 0.179) {
                Mode::Light
            } else {
                Mode::Dark
            }
        })
    }

    fn recipe(self, name: &str, mode: Mode) -> Result<AuthorFileV2, String> {
        if !self.colors.contains_key("editor.background")
            && !self.colors.contains_key("editor.foreground")
        {
            return Err(NOT_A_THEME.into());
        }

        let get = |keys: &[&str], background| {
            keys.iter()
                .find_map(|key| self.colors.get(*key))
                .and_then(|v| hex_color(v, background))
        };
        let light = mode.is_light();
        let high_contrast = matches!(mode, Mode::HighContrastLight | Mode::HighContrastDark);
        let deep = if light { Rgb::WHITE } else { Rgb::BLACK };
        let default_paper = if light { Rgb([248; 3]) } else { Rgb([30; 3]) };
        let paper = get(&["editor.background"], default_paper).unwrap_or(default_paper);
        let frame = get(
            &[
                "titleBar.activeBackground",
                "activityBar.background",
                "sideBar.background",
            ],
            paper,
        )
        .unwrap_or_else(|| paper.mix(deep, 0.04));
        let ink = get(&["editor.foreground", "foreground"], paper).unwrap_or_else(|| {
            if paper.luminance() >= 0.179 {
                Rgb::BLACK
            } else {
                Rgb::WHITE
            }
        });
        let accent = get(
            &[
                "button.background",
                "focusBorder",
                "activityBarBadge.background",
                "textLink.foreground",
            ],
            paper,
        )
        .unwrap_or(Rgb([0, 120, 212]));

        let mut roles = BTreeMap::new();
        let mut role = |role, keys: &[&str], background| {
            let color = get(keys, background);
            if let Some(color) = color {
                roles.insert(role, color.hex());
            }
            color
        };

        let sidebar = role("sidebar", &["sideBar.background"], paper)
            .unwrap_or_else(|| paper.mix(frame, 0.55));
        role(
            "card",
            &["editorWidget.background", "sideBar.background"],
            paper,
        );
        let raised = role("raised", &["button.secondaryBackground"], paper)
            .unwrap_or_else(|| paper.mix(ink, 0.09));
        let well =
            role("well", &["input.background"], paper).unwrap_or_else(|| paper.mix(deep, 0.28));
        let selected = role("selected", &["list.activeSelectionBackground"], sidebar)
            .unwrap_or_else(|| paper.mix(accent, 0.22));
        let overlay = role(
            "overlay",
            &[
                "menu.background",
                "quickInput.background",
                "editorWidget.background",
            ],
            paper,
        )
        .unwrap_or_else(|| raised.mix(accent, 0.08));
        let badge = role("badge", &["badge.background"], paper).unwrap_or(accent);
        let console = role("console", &["terminal.background"], well).unwrap_or(well);
        if self.colors.contains_key("descriptionForeground") {
            role("ink-muted", &["descriptionForeground"], paper);
        } else {
            role("ink-muted", &["sideBar.foreground"], sidebar);
        }

        for (target, keys, background) in [
            (
                "frame-ink",
                &["titleBar.activeForeground", "activityBar.foreground"][..],
                frame,
            ),
            (
                "overlay-ink",
                &["menu.foreground", "quickInput.foreground"],
                overlay,
            ),
            ("tooltip", &["editorHoverWidget.background"], paper),
            (
                "ink-faint",
                &["disabledForeground", "editorLineNumber.foreground"],
                paper,
            ),
            ("on-accent", &["button.foreground"], accent),
            ("accent-hover", &["button.hoverBackground"], paper),
            ("accent-ink", &["textLink.foreground"], paper),
            ("focus", &["focusBorder"], paper),
            ("raised-ink", &["button.secondaryForeground"], raised),
            ("well-line", &["input.border"], well),
            ("placeholder-ink", &["input.placeholderForeground"], well),
            ("progress", &["progressBar.background"], paper),
            (
                "selected-ink",
                &["list.activeSelectionForeground"],
                selected,
            ),
            ("hover", &["list.hoverBackground"], sidebar),
            (
                "rail-marker",
                &["activityBar.activeBorder", "activityBar.activeBackground"],
                frame,
            ),
            ("badge-ink", &["badge.foreground"], badge),
            (
                "line",
                &[
                    "panel.border",
                    "editorGroup.border",
                    "sideBar.border",
                    "widget.border",
                ],
                paper,
            ),
            (
                "line-strong",
                if high_contrast {
                    &["contrastBorder", "input.border"]
                } else {
                    &["input.border"]
                },
                paper,
            ),
            (
                "danger",
                &[
                    "errorForeground",
                    "editorError.foreground",
                    "terminal.ansiRed",
                ],
                paper,
            ),
            (
                "warning",
                &["editorWarning.foreground", "terminal.ansiYellow"],
                paper,
            ),
            (
                "success",
                &[
                    "terminal.ansiGreen",
                    "gitDecoration.addedResourceForeground",
                ],
                paper,
            ),
            (
                "info",
                &["editorInfo.foreground", "terminal.ansiBlue"],
                paper,
            ),
            ("console-ink", &["terminal.foreground"], console),
            ("console-error", &["terminal.ansiRed"], console),
            ("console-warning", &["terminal.ansiYellow"], console),
            ("console-info", &["terminal.ansiBlue"], console),
            ("console-muted", &["terminal.ansiBrightBlack"], console),
            (
                "console-selection",
                &["terminal.selectionBackground", "editor.selectionBackground"],
                console,
            ),
            ("shadow", &["widget.shadow"], paper),
        ] {
            role(target, keys, background);
        }
        if let Some(track) = get(&["scrollbarSlider.background"], paper) {
            let a = track.luminance();
            let b = paper.luminance();
            if (a.max(b) + 0.05) / (a.min(b) + 0.05) >= 1.4 {
                roles.insert("track", track.hex());
            }
        }
        let mode = if light { "light" } else { "dark" };
        let shape = if high_contrast {
            json!({"bevel": "flat", "focusWidth": 2})
        } else {
            json!({})
        };
        let recipe: AuthorFileV2 = serde_json::from_value(json!({
            "type": "vesta-theme", "formatVersion": 2, "name": name,
            "colors": {"frame": frame.hex(), "paper": paper.hex(), "ink": ink.hex(), "accent": accent.hex()},
            "roles": roles, "modes": mode, "defaultMode": mode, "finish": "flat", "contrast": "clamp", "shape": shape,
        })).map_err(|error| error.to_string())?;
        recipe.validate()?;
        Ok(recipe)
    }
}

pub(super) fn loose_theme(text: &str, filename: &str) -> Result<AuthorFileV2, String> {
    let document = jsonc(text)?;
    let mut palette = Palette::default();
    palette.extend(&document);
    let mode = palette.mode(None);
    palette.recipe(name(&document).unwrap_or_else(|| file_stem(filename)), mode)
}

// ZIP names are case-sensitive and relative to the containing document. A leading
// "./" is common in extension manifests. Parent components are never accepted.
fn relative_path(parent: &str, path: &str) -> Result<String, String> {
    if path.contains(['\\', ':']) || path.chars().any(char::is_control) {
        return Err("Invalid path in VS Code package".into());
    }
    let path = path.strip_prefix("./").unwrap_or(path);
    if path.split('/').any(|part| matches!(part, "" | "." | "..")) {
        return Err("Invalid path in VS Code package".into());
    }
    Ok(format!("{parent}/{path}"))
}

struct Package {
    zip: ZipArchive<Cursor<Vec<u8>>>,
    remaining: usize,
}

impl Package {
    fn document(&mut self, path: &str) -> Result<Value, String> {
        let index = self
            .zip
            .index_for_name(path)
            .ok_or_else(|| format!("VS Code package is missing {path}"))?;
        {
            let entry = self
                .zip
                .by_index_raw(index)
                .map_err(|_| "Could not read VS Code package entry")?;
            if !entry.is_file()
                || !matches!(
                    entry.compression(),
                    CompressionMethod::Stored | CompressionMethod::Deflated
                )
            {
                return Err("Unsupported theme entry in VS Code package".into());
            }
        }
        let entry = self
            .zip
            .by_index(index)
            .map_err(|_| "Could not read VS Code package entry")?;
        let limit = MAX_INPUT.min(self.remaining);
        if entry.size() > limit as u64 {
            return Err("VS Code package exceeds its theme data limit".into());
        }
        let mut bytes = Vec::new();
        entry
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "Could not read VS Code theme data")?;
        if bytes.len() > limit {
            return Err("VS Code package exceeds its theme data limit".into());
        }
        self.remaining -= bytes.len();
        jsonc(std::str::from_utf8(&bytes).map_err(|_| "Theme file must be UTF-8")?)
    }

    fn include(
        &mut self,
        path: &str,
        chain: &mut Vec<String>,
        palette: &mut Palette,
    ) -> Result<Value, String> {
        if chain.iter().any(|entry| entry == path) {
            return Err("VS Code theme includes form a loop".into());
        }
        if chain.len() >= MAX_INCLUDE_DEPTH {
            return Err("VS Code theme includes are nested too deeply".into());
        }
        let document = self.document(path)?;
        if let Some(include) = document.get("include") {
            let include = include.as_str().ok_or("Invalid include in VS Code theme")?;
            let parent = path.rsplit_once('/').ok_or("Invalid theme path")?.0;
            let path_to_include = relative_path(parent, include)?;
            chain.push(path.to_owned());
            self.include(&path_to_include, chain, palette)?;
            chain.pop();
        }
        palette.extend(&document);
        Ok(document)
    }
}

struct PackageTheme {
    palette: Palette,
    label: String,
    pair_name: String,
    ui_mode: Option<Mode>,
}

fn pair_name(label: &str) -> String {
    label
        .split(|ch: char| {
            ch.is_whitespace() || matches!(ch, '-' | '_' | '(' | ')' | '[' | ']' | '–' | '—')
        })
        .filter(|word| {
            !word.is_empty()
                && !matches!(
                    word.trim_end_matches('+').to_ascii_lowercase().as_str(),
                    "dark" | "light" | "darker" | "lighter"
                )
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn pair_themes(themes: Vec<PackageTheme>) -> Result<Vec<AuthorFileV2>, String> {
    let mut groups = BTreeMap::<(String, Mode), Vec<usize>>::new();
    for (index, theme) in themes.iter().enumerate() {
        if !theme.pair_name.is_empty() {
            let mode = theme.ui_mode.unwrap_or_else(|| theme.palette.mode(None));
            groups
                .entry((theme.pair_name.to_lowercase(), mode))
                .or_default()
                .push(index);
        }
    }
    let mut themes: Vec<_> = themes.into_iter().map(Some).collect();
    let mut result = Vec::new();
    for index in 0..themes.len() {
        let Some(theme) = themes[index].take() else {
            continue;
        };
        let mode = theme.ui_mode.unwrap_or_else(|| theme.palette.mode(None));
        let key = theme.pair_name.to_lowercase();
        // Ambiguous groups stay separate. Never choose a palette based on manifest order.
        if let (Some([_]), Some([other])) = (
            groups.get(&(key.clone(), mode)).map(Vec::as_slice),
            groups.get(&(key, mode.opposite())).map(Vec::as_slice),
        ) {
            if let Some(other) = themes[*other].take() {
                let (light, dark, light_mode) = if mode.is_light() {
                    (theme, other, mode)
                } else {
                    (other, theme, mode.opposite())
                };
                let name = dark.pair_name;
                let light = light.palette.recipe(&light.label, light_mode)?;
                let dark = dark.palette.recipe(&dark.label, light_mode.opposite())?;
                result.push(AuthorFileV2::vscode_pair(name, light, dark)?);
                continue;
            }
        }
        let mode = theme.palette.mode(theme.ui_mode);
        result.push(theme.palette.recipe(&theme.label, mode)?);
    }
    Ok(result)
}

pub(super) fn package_themes(bytes: Vec<u8>) -> Result<Vec<AuthorFileV2>, String> {
    if bytes.len() > MAX_VSIX_INPUT {
        return Err("VS Code package exceeds 16 MiB".into());
    }
    let (count, directory_start) = directory_bounds(&bytes)?;
    let mut zip = piston_lib::utils::zip::open_unprefixed_zip(Cursor::new(bytes))
        .map_err(|_| "Could not open VS Code package")?;
    if zip.len() != count || zip.central_directory_start() != directory_start {
        return Err("Invalid or duplicate entries in VS Code package".into());
    }
    let mut total = 0u64;
    for index in 0..zip.len() {
        let file = zip
            .by_index_raw(index)
            .map_err(|_| "Could not read VS Code package entry")?;
        let path = file.name().strip_suffix('/').unwrap_or(file.name());
        relative_path("", path)?;
        total = total.saturating_add(file.size());
        if file.size() > MAX_ENTRY_SIZE || total > MAX_ARCHIVE_SIZE {
            return Err("VS Code package exceeds its uncompressed size limit".into());
        }
    }
    let mut package = Package {
        zip,
        remaining: MAX_JSON_TOTAL,
    };
    let manifest = package.document("extension/package.json")?;
    let themes = manifest["contributes"]["themes"]
        .as_array()
        .filter(|themes| !themes.is_empty())
        .ok_or("This VS Code package does not contain any color themes")?;
    if themes.len() > MAX_THEMES {
        return Err("VS Code package contains too many color themes".into());
    }
    let contributions = themes
        .iter()
        .map(|theme| {
            let reference = theme["path"]
                .as_str()
                .ok_or("Missing theme path in VS Code package")?;
            let path = relative_path("extension", reference)?;
            let mut palette = Palette::default();
            let document = package.include(&path, &mut Vec::new(), &mut palette)?;
            let filename = path
                .rsplit('/')
                .next()
                .expect("package path has a filename");
            let manifest_label =
                name(theme).filter(|name| !(name.starts_with('%') && name.ends_with('%')));
            let label = name(&document)
                .or(manifest_label)
                .unwrap_or_else(|| file_stem(filename));
            Ok::<_, String>(PackageTheme {
                palette,
                label: label.to_owned(),
                pair_name: pair_name(manifest_label.unwrap_or(label)),
                ui_mode: theme["uiTheme"].as_str().and_then(Mode::from_ui_theme),
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    pair_themes(contributions)
}

// Enforce the entry budget before zip allocates its central directory. A package
// within our size and entry limits fits in a standard single-disk ZIP directory.
fn directory_bounds(bytes: &[u8]) -> Result<(usize, u64), String> {
    const END_SIZE: usize = 22;
    const INVALID: &str = "Invalid ZIP directory in VS Code package";
    let last = bytes.len().checked_sub(END_SIZE).ok_or(INVALID)?;
    let first = last.saturating_sub(u16::MAX as usize);
    let end_at = (first..=last)
        .rev()
        .find(|&at| {
            let end = &bytes[at..at + END_SIZE];
            end.starts_with(b"PK\x05\x06")
                && at + END_SIZE + usize::from(u16::from_le_bytes([end[20], end[21]]))
                    == bytes.len()
        })
        .ok_or(INVALID)?;
    let end = &bytes[end_at..end_at + END_SIZE];
    if end[4..8] != [0; 4]
        || end[8..10] != end[10..12]
        || (end_at >= 20 && &bytes[end_at - 20..end_at - 16] == b"PK\x06\x07")
    {
        return Err(INVALID.into());
    }
    let count = usize::from(u16::from_le_bytes([end[10], end[11]]));
    if count > MAX_ENTRIES {
        return Err("VS Code package contains too many entries".into());
    }
    let size = u32::from_le_bytes(end[12..16].try_into().map_err(|_| INVALID)?);
    let start = u32::from_le_bytes(end[16..20].try_into().map_err(|_| INVALID)?);
    if start.checked_add(size).map(|at| at as usize) != Some(end_at) {
        return Err(INVALID.into());
    }
    Ok((count, u64::from(start)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{write::SimpleFileOptions, ZipWriter};

    const DARK: &str = include_str!("fixtures/vscode/dark.jsonc");
    const LIGHT: &str = include_str!("fixtures/vscode/light.jsonc");
    const HC: &str = include_str!("fixtures/vscode/high-contrast.jsonc");
    const ALPHA: &str = include_str!("fixtures/vscode/alpha.jsonc");
    const INCLUDE: &str = include_str!("fixtures/vscode/include.jsonc");
    const MAPPED_DARK: &str =
        include_str!("../../../../apps/desktop-solid/checks/fixtures/vscode-dark-v2.json");

    fn mapped(input: &str) -> Value {
        serde_json::to_value(loose_theme(input, "test.jsonc").unwrap()).unwrap()
    }

    fn archive<'a>(files: impl IntoIterator<Item = (&'a str, &'a str)>) -> Vec<u8> {
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        for (path, contents) in files {
            writer
                .start_file(
                    path,
                    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
                )
                .unwrap();
            writer.write_all(contents.as_bytes()).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    fn single(path: &str) -> String {
        json!({"contributes":{"themes":[{"path":path,"label":"Package label","uiTheme":"vs"}]}})
            .to_string()
    }

    #[test]
    fn dark_fixture_matches_frontend_contract() {
        assert_eq!(
            mapped(DARK),
            serde_json::from_str::<Value>(MAPPED_DARK).unwrap()
        );
    }

    #[test]
    fn light_and_high_contrast_fixtures() {
        let light = mapped(LIGHT);
        assert_eq!(light["modes"], "light");
        assert_eq!(light["name"], "Apricot Paper");
        let hc = mapped(HC);
        assert_eq!(hc["modes"], "dark");
        assert_eq!(hc["shape"], json!({"bevel":"flat","focusWidth":2}));
        assert_eq!(hc["roles"]["line-strong"], "#cfebff");
        assert_eq!(hc["roles"]["well-line"], "#8797a0");
    }

    #[test]
    fn alpha_colors_composite_on_their_layers() {
        let theme = mapped(ALPHA);
        assert_eq!(theme["name"], "Alpha /* stays in the name */ //");
        assert_eq!(theme["colors"]["frame"], "#800000");
        assert_eq!(theme["colors"]["ink"], "#808080");
        assert_eq!(theme["roles"]["frame-ink"], "#c08080");
        assert_eq!(theme["roles"]["overlay-ink"], "#80a080");
        assert_eq!(theme["roles"]["on-accent"], "#8080c0");
        assert_eq!(theme["roles"]["well-line"], "#8080c0");
        assert_eq!(theme["roles"]["tooltip"], "#800000");
        assert!(theme["roles"].get("track").is_none());
        let visible_track = ALPHA.replace("#ffffff10", "#ffffff80");
        assert_eq!(mapped(&visible_track)["roles"]["track"], "#808080");
    }

    #[test]
    fn checks_theme_identity_and_jsonc_syntax() {
        assert_eq!(
            loose_theme(r##"{"colors":{"foreground":"#fff"}}"##, "no.json").unwrap_err(),
            NOT_A_THEME
        );
        assert!(loose_theme(r##"{"colors":{"editor.background":"#abc"}}"##, "yes.json").is_ok());
        assert!(loose_theme(r##"{"colors":{"editor.foreground":"#abc"}}"##, "yes.json").is_ok());
        assert_eq!(
            jsonc("\u{feff}[1, /* closed */,]").unwrap_err(),
            "Invalid JSON in VS Code theme"
        );
        assert_eq!(jsonc("\u{feff}[1, /* closed */]").unwrap(), json!([1]));
        assert!(jsonc("[,]").is_err());
        assert!(jsonc("/* open").is_err());
    }

    #[test]
    fn reads_single_and_multiple_theme_contributions() {
        let themes = package_themes(archive([
            (
                "extension/package.json",
                single("./colors/dark.jsonc").as_str(),
            ),
            ("extension/colors/dark.jsonc", DARK),
            ("extension/ignored.js", "this is deliberately not JSON"),
        ]))
        .unwrap();
        assert_eq!(themes.len(), 1);
        assert_eq!(serde_json::to_value(&themes[0]).unwrap(), mapped(DARK));

        let manifest = json!({"contributes":{"themes":[
            {"path":"dark.jsonc","uiTheme":"vs"},
            {"path":"light.jsonc","uiTheme":"hc-light"}
        ]}})
        .to_string();
        let themes = package_themes(archive([
            ("extension/package.json", manifest.as_str()),
            ("extension/dark.jsonc", DARK),
            ("extension/light.jsonc", LIGHT),
        ]))
        .unwrap();
        assert_eq!(
            themes
                .iter()
                .map(|theme| theme.name.as_str())
                .collect::<Vec<_>>(),
            ["Harbor at Night", "Apricot Paper"]
        );
        assert_eq!(
            serde_json::to_value(&themes[1]).unwrap()["shape"]["focusWidth"],
            2
        );
    }

    fn named_package(themes: &[(&str, &str)]) -> Vec<AuthorFileV2> {
        let contributions: Vec<_> = themes
            .iter()
            .enumerate()
            .map(|(index, (label, ui_theme))| {
                json!({
                    "label": label, "uiTheme": ui_theme, "path": format!("{index}.jsonc"),
                })
            })
            .collect();
        let manifest = json!({"contributes": {"themes": contributions}}).to_string();
        let mut files = vec![("extension/package.json".to_owned(), manifest)];
        for (index, (label, ui_theme)) in themes.iter().enumerate() {
            let light = *ui_theme == "vs";
            let mut document = json!({"name": label, "colors": {
                "editor.background": if light { "#fff" } else { "#111" },
            }});
            if light {
                document["colors"]["input.background"] = json!("#eee");
            }
            files.push((format!("extension/{index}.jsonc"), document.to_string()));
        }
        package_themes(archive(
            files
                .iter()
                .map(|(path, data)| (path.as_str(), data.as_str())),
        ))
        .unwrap()
    }

    #[test]
    fn pairs_exact_names_and_names_with_dark_in_the_middle() {
        let themes = named_package(&[
            ("Exact", "vs-dark"),
            ("Exact", "vs"),
            ("Gruvbox Dark Medium", "vs-dark"),
            ("Gruvbox Light Medium", "vs"),
            ("Gruvbox (Light) Hard", "vs"),
            ("Gruvbox Dark+ Hard", "vs-dark"),
        ]);
        assert_eq!(
            themes
                .iter()
                .map(|theme| theme.name.as_str())
                .collect::<Vec<_>>(),
            ["Exact", "Gruvbox Medium", "Gruvbox Hard"]
        );
        for theme in themes {
            let value = serde_json::to_value(theme).unwrap();
            assert_eq!(value["modes"], "both");
            assert_eq!(value["light"]["colors"]["paper"], "#ffffff");
            assert_eq!(value["dark"]["colors"]["paper"], "#111111");
            assert_eq!(value["light"]["roles"]["well"], "#eeeeee");
            assert!(value["dark"]["roles"]["well"].is_null());
            assert!(value["roles"].is_null());
        }
    }

    #[test]
    fn keeps_unpaired_and_ambiguous_variants_in_manifest_order() {
        let themes = named_package(&[
            ("Darkwater Dark", "vs-dark"),
            ("Water Light", "vs"),
            ("Paper Dark", "vs-dark"),
            ("Paper Light", "vs"),
            ("Paper Lighter", "vs"),
            ("Darkwater Light", "hc-light"),
        ]);
        assert_eq!(
            themes
                .iter()
                .map(|theme| theme.name.as_str())
                .collect::<Vec<_>>(),
            [
                "Darkwater Dark",
                "Water Light",
                "Paper Dark",
                "Paper Light",
                "Paper Lighter",
                "Darkwater Light"
            ]
        );
        assert!(themes.iter().all(|theme| !theme.has_vscode_pair()));
    }

    #[test]
    fn swaps_paired_palettes_and_persists_one_entry_that_can_be_painted() {
        use super::super::author_theme_store::{load_snapshot, load_startup_snapshot, Store};
        let mut theme =
            named_package(&[("Paper Light", "vs"), ("Paper Dark", "vs-dark")]).remove(0);
        let original = theme.clone();
        theme.swap_vscode_variants().unwrap();
        let swapped = serde_json::to_value(&theme).unwrap();
        assert_eq!(swapped["light"]["colors"]["paper"], "#111111");
        assert_eq!(swapped["dark"]["colors"]["paper"], "#ffffff");
        assert_eq!(swapped["dark"]["roles"]["well"], "#eeeeee");
        assert_eq!(swapped["colors"]["paper"], "#ffffff");
        let mut swapped_back = theme.clone();
        swapped_back.swap_vscode_variants().unwrap();
        assert_eq!(swapped_back, original);
        assert!(loose_theme(LIGHT, "light.jsonc")
            .unwrap()
            .swap_vscode_variants()
            .is_err());

        let root = tempfile::tempdir().unwrap();
        let mut store = Store::read(root.path()).unwrap();
        store.import_vscode(theme.clone()).unwrap();
        store.persist(root.path()).unwrap();
        let snapshot = load_snapshot(root.path());
        assert_eq!(snapshot.themes.len(), 1);
        let id = store.selected.clone();
        let copy = store.paint(&id, theme, None).unwrap();
        let (name, bytes) = store.export(&copy, None).unwrap();
        assert_eq!(name, "My Paper");
        assert!(serde_json::from_slice::<AuthorFileV2>(&bytes)
            .unwrap()
            .has_vscode_pair());
        store.persist(root.path()).unwrap();
        let startup = load_startup_snapshot(root.path());
        assert_eq!(startup.selected, copy);
        let startup = serde_json::to_value(startup).unwrap();
        assert_eq!(startup["themes"].as_array().unwrap().len(), 1);
        assert_eq!(startup["themes"][0]["recipe"]["modes"], "both");
    }

    #[test]
    fn resolves_include_chains_with_child_overrides() {
        let themes = package_themes(archive([
            (
                "extension/package.json",
                single("colors/include.jsonc").as_str(),
            ),
            ("extension/colors/include.jsonc", INCLUDE),
            (
                "extension/colors/shared/middle.jsonc",
                r##"{"include":"base.jsonc","colors":{"button.background":"#f0b452"}}"##,
            ),
            (
                "extension/colors/shared/base.jsonc",
                r##"{"colors":{"editor.background":"#201b1c","editor.foreground":"#000"}}"##,
            ),
        ]))
        .unwrap();
        let theme = serde_json::to_value(&themes[0]).unwrap();
        assert_eq!(theme["name"], "Package label");
        assert_eq!(theme["modes"], "light");
        assert_eq!(theme["colors"]["paper"], "#201b1c");
        assert_eq!(theme["colors"]["ink"], "#f2f0ee");
        assert_eq!(theme["colors"]["accent"], "#f0b452");
    }

    #[test]
    fn rejects_include_loops_and_depth() {
        let looped = package_themes(archive([
            ("extension/package.json", single("a.jsonc").as_str()),
            ("extension/a.jsonc", r#"{"include":"b.jsonc"}"#),
            ("extension/b.jsonc", r#"{"include":"./a.jsonc"}"#),
        ]));
        assert!(looped.unwrap_err().contains("loop"));

        let paths = (0..=MAX_INCLUDE_DEPTH)
            .map(|index| format!("extension/{index}.jsonc"))
            .collect::<Vec<_>>();
        let includes = (0..=MAX_INCLUDE_DEPTH)
            .map(|index| json!({"include":format!("{}.jsonc", index + 1)}).to_string())
            .collect::<Vec<_>>();
        let manifest = single("0.jsonc");
        let files = std::iter::once(("extension/package.json", manifest.as_str())).chain(
            paths
                .iter()
                .zip(includes.iter())
                .map(|(path, include)| (path.as_str(), include.as_str())),
        );
        assert!(package_themes(archive(files))
            .unwrap_err()
            .contains("nested too deeply"));
    }

    #[test]
    fn rejects_traversal_in_entries_manifest_and_includes() {
        for path in [
            "/theme.json",
            "../theme.json",
            "colors/../../theme.json",
            "C:/theme.json",
            r"colors\..\theme.json",
            r"\theme.json",
        ] {
            let package = archive([("extension/package.json", single(path).as_str())]);
            assert!(
                package_themes(package)
                    .unwrap_err()
                    .contains("Invalid path"),
                "{path}"
            );
            let child = json!({"include":path}).to_string();
            let package = archive([
                ("extension/package.json", single("theme.json").as_str()),
                ("extension/theme.json", child.as_str()),
            ]);
            assert!(
                package_themes(package)
                    .unwrap_err()
                    .contains("Invalid path"),
                "{path}"
            );
            assert!(
                package_themes(archive([(path, DARK)]))
                    .unwrap_err()
                    .contains("Invalid path"),
                "{path}"
            );
        }
    }

    #[test]
    fn rejects_oversized_entries_archive_totals_and_theme_data() {
        let contents = "x".repeat(MAX_ENTRY_SIZE as usize + 1);
        assert!(
            package_themes(archive([("extension/big.txt", contents.as_str())]))
                .unwrap_err()
                .contains("uncompressed size")
        );
        let contents = "x".repeat(MAX_ENTRY_SIZE as usize);
        let names = ["one.txt", "two.txt", "three.txt", "four.txt", "five.txt"];
        assert!(
            package_themes(archive(names.map(|path| (path, contents.as_str()))))
                .unwrap_err()
                .contains("uncompressed size")
        );
        let too_large = " ".repeat(MAX_INPUT + 1);
        assert!(package_themes(archive([
            ("extension/package.json", single("theme.json").as_str()),
            ("extension/theme.json", &too_large),
        ]))
        .unwrap_err()
        .contains("theme data limit"));
        assert!(package_themes(vec![0; MAX_VSIX_INPUT + 1])
            .unwrap_err()
            .contains("16 MiB"));
    }

    #[test]
    fn rejects_too_many_entries_and_missing_manifest() {
        let names = (0..=MAX_ENTRIES)
            .map(|index| format!("extension/{index}"))
            .collect::<Vec<_>>();
        let package = archive(names.iter().map(|name| (name.as_str(), "")));
        assert!(package_themes(package)
            .unwrap_err()
            .contains("too many entries"));
        assert!(package_themes(archive([("extension/theme.json", DARK)]))
            .unwrap_err()
            .contains("missing extension/package.json"));
    }

    #[test]
    fn store_selects_persists_remixes_and_exports_v2() {
        use super::super::author_theme_store::{load_snapshot, Store};
        let root = tempfile::tempdir().unwrap();
        let mut state = Store::read(root.path()).unwrap();
        let theme = loose_theme(DARK, "dark.jsonc").unwrap();
        state.import_vscode(theme.clone()).unwrap();
        let id = state.selected.clone();
        state.persist(root.path()).unwrap();
        let snapshot = serde_json::to_value(load_snapshot(root.path())).unwrap();
        assert_eq!(snapshot["selected"], id);
        assert_eq!(snapshot["themes"][0]["source"], "vscode");
        let mut state = Store::read(root.path()).unwrap();
        let (_, exported) = state.export(&id, None).unwrap();
        assert_eq!(
            serde_json::from_slice::<AuthorFileV2>(&exported).unwrap(),
            theme
        );
        let remix = state.remix(&id, None).unwrap();
        let (name, _) = state.export(&remix, None).unwrap();
        assert_eq!(name, "My Harbor at Night");
    }
}
