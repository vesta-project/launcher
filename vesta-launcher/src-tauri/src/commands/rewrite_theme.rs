//! Rewrite-only theme storage. Never reads or modifies legacy theme rows.
use super::author_theme_v2::{Bars, Lock};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::Path};

const FILE: &str = "rewrite-theme-v1.json";

/// The sidebar and titlebar: "auto" (the theme's own), a named choice (older files name more), or
/// their strengths and how they meet. The same shape as theme_rail in config.ts.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
enum Rail {
    Named(String),
    Bars(Bars),
}
impl Default for Rail {
    fn default() -> Self {
        Self::Named(auto())
    }
}
impl Rail {
    fn valid(&self) -> bool {
        match self {
            Self::Named(name) => {
                ["auto", "transparent", "solid", "titlebar", "content"].contains(&name.as_str())
            }
            Self::Bars(bars) => bars.valid(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Theme {
    pub(super) id: String,
    pub(super) mode: String,
    hue: f64,
    material: String,
    translucency: f64,
    grain: f64,
    gradient: bool,
    gradient_type: String,
    gradient_angle: f64,
    gradient_harmony: String,
    border_width: f64,
    /// Added after v1 shipped: files written before it read as "regular".
    #[serde(default = "regular_weight")]
    weight: String,
    /// Fine tune added with the Appearance studio. "auto" keeps the preset's own look.
    #[serde(default = "auto")]
    corners: String,
    #[serde(default = "auto")]
    bevel: String,
    #[serde(default)]
    rail: Rail,
    #[serde(default = "default_frame_inset")]
    frame_inset: f64,
    #[serde(default = "default_board_edge_width")]
    board_edge_width: f64,
    /// The theme's own variant in use (ThemeDefinition.variants in the frontend). "auto", or one
    /// another theme declares, is the theme's own look.
    #[serde(default = "auto")]
    pub(super) variant: String,
}
fn regular_weight() -> String {
    "regular".into()
}
fn auto() -> String {
    "auto".into()
}
fn default_frame_inset() -> f64 {
    16.0
}
fn default_board_edge_width() -> f64 {
    0.0
}
impl Default for Theme {
    fn default() -> Self {
        Self {
            id: "vesta".into(),
            mode: "system".into(),
            hue: 207.0,
            material: "glass".into(),
            translucency: 60.0,
            grain: 20.0,
            gradient: true,
            gradient_type: "radial".into(),
            gradient_angle: 135.0,
            gradient_harmony: "analogous".into(),
            border_width: 1.0,
            weight: regular_weight(),
            corners: auto(),
            bevel: auto(),
            rail: Rail::default(),
            frame_inset: default_frame_inset(),
            board_edge_width: default_board_edge_width(),
            variant: auto(),
        }
    }
}
impl Theme {
    pub(super) const BUILT_INS: &[&str] = &[
        "vesta", "slate", "mono", "aurora", "haze", "sorbet", "legacy", "turf",
    ];

    /// Each built-in's starting values, the same as presetValues(themeDefinitions) in the
    /// frontend (checks/theme-runtime.test.js reads this table and compares). Columns: id, hue,
    /// material, background, gradient angle, weight, frame inset, page edge, line weight, grain,
    /// translucency. Corners, bevel and sidebar stay "auto": the theme's own, resolved there.
    #[rustfmt::skip]
    const PRESETS: &[(&str, f64, &str, &str, f64, &str, f64, f64, f64, f64, f64)] = &[
        ("vesta", 207., "glass", "radial", 135., "regular", 16., 0., 1., 20., 60.),
        ("slate", 220., "flat", "none", 135., "regular", 0., 1., 1., 20., 60.),
        ("mono", 207., "flat", "none", 135., "regular", 12., 2., 2., 20., 60.),
        ("aurora", 285., "glass", "linear", 135., "light", 28., 0., 1., 10., 75.),
        ("haze", 235., "frosted", "linear", 180., "regular", 24., 0., 1., 45., 40.),
        ("sorbet", 330., "flat", "linear", 135., "heavy", 20., 2., 2., 20., 60.),
        ("legacy", 187., "glass", "linear", 135., "heavy", 16., 0., 1., 20., 60.),
        ("turf", 142., "flat", "none", 135., "heavy", 0., 0., 1., 20., 60.),
    ];

    /// What each built-in stored by default before the built-ins got their own frame, page edge,
    /// lines, weight, grain and translucency (commit 1941a77e). Columns: id, material, background,
    /// gradient angle, weight; everything else was the shared default. Vesta and Legacy Vesta did
    /// not change, and Turf came later.
    const PRESETS_BEFORE_DISTINCT: &[(&str, &str, &str, f64, &str)] = &[
        ("slate", "flat", "none", 135., "regular"),
        ("mono", "flat", "none", 135., "regular"),
        ("aurora", "glass", "linear", 135., "regular"),
        ("haze", "frosted", "radial", 135., "regular"),
        ("sorbet", "glass", "linear", 135., "regular"),
    ];

    /// A built-in saved before PRESETS_BEFORE_DISTINCT gave way to PRESETS moves to its current
    /// defaults wherever a value still equals what the theme stored then, so people who picked it
    /// see the new look without pressing Reset. A value they changed themselves is kept.
    pub(super) fn migrate_preset_defaults(&mut self) {
        let Some(&(_, material, background, angle, weight)) = Self::PRESETS_BEFORE_DISTINCT
            .iter()
            .find(|row| row.0 == self.id)
        else {
            return;
        };
        let new = Self::preset(&self.id);
        let old = Self {
            material: material.into(),
            gradient: background != "none",
            gradient_type: if background == "linear" {
                "linear"
            } else {
                "radial"
            }
            .into(),
            gradient_angle: angle,
            weight: weight.into(),
            ..Self::default()
        };
        if self.material == old.material {
            self.material.clone_from(&new.material);
        }
        if self.gradient == old.gradient {
            self.gradient = new.gradient;
        }
        if self.gradient_type == old.gradient_type {
            self.gradient_type.clone_from(&new.gradient_type);
        }
        if self.weight == old.weight {
            self.weight.clone_from(&new.weight);
        }
        for (value, before, now) in [
            (
                &mut self.gradient_angle,
                old.gradient_angle,
                new.gradient_angle,
            ),
            (&mut self.frame_inset, old.frame_inset, new.frame_inset),
            (
                &mut self.board_edge_width,
                old.board_edge_width,
                new.board_edge_width,
            ),
            (&mut self.border_width, old.border_width, new.border_width),
            (&mut self.grain, old.grain, new.grain),
            (&mut self.translucency, old.translucency, new.translucency),
        ] {
            if *value == before {
                *value = now;
            }
        }
    }

    /// Every variant a built-in declares, the same as ThemeDefinition.variants in the frontend
    /// (checks/theme-runtime.test.js compares).
    const VARIANTS: &[&str] = &["auto", "dusk", "ice", "plain"];

    /// The tweaks each built-in locks, the same as ThemeDefinition.locks in the frontend
    /// (checks/theme-runtime.test.js reads this table and compares). Themes not listed lock none.
    const LOCKS: &[(&str, &[Lock])] = &[("turf", &[Lock::Finish, Lock::Bevel])];

    pub(super) fn locks(id: &str) -> &'static [Lock] {
        Self::LOCKS
            .iter()
            .find(|row| row.0 == id)
            .map_or(&[], |row| row.1)
    }

    /// A locked field always keeps the theme's own value, whatever was asked for.
    pub(super) fn apply_locks(&mut self) {
        let own = Self::preset(&self.id);
        for lock in Self::locks(&self.id) {
            match lock {
                Lock::Finish => self.material.clone_from(&own.material),
                Lock::Corners => self.corners.clone_from(&own.corners),
                Lock::Bevel => self.bevel.clone_from(&own.bevel),
                Lock::Border => self.border_width = own.border_width,
                Lock::FrameInset => self.frame_inset = own.frame_inset,
                Lock::BoardEdgeWidth => self.board_edge_width = own.board_edge_width,
                Lock::Rail => self.rail.clone_from(&own.rail),
                Lock::Translucency => self.translucency = own.translucency,
                Lock::Grain => self.grain = own.grain,
                Lock::Weight => self.weight.clone_from(&own.weight),
                Lock::Texture => {}
            }
        }
    }

    // Presets without a retained fine tune use the same defaults as themeDefinitions.
    pub(super) fn preset(id: &str) -> Self {
        let (_, hue, material, background, angle, weight, inset, edge, border, grain, translucency) =
            Self::PRESETS
                .iter()
                .find(|preset| preset.0 == id)
                .copied()
                .unwrap_or(Self::PRESETS[0]);
        Self {
            id: id.into(),
            hue,
            material: material.into(),
            gradient: background != "none",
            gradient_type: if background == "linear" {
                "linear"
            } else {
                "radial"
            }
            .into(),
            gradient_angle: angle,
            weight: weight.into(),
            frame_inset: inset,
            board_edge_width: edge,
            border_width: border,
            grain,
            translucency,
            ..Self::default()
        }
    }

    pub(crate) fn validate(&self) -> Result<(), String> {
        // Retain readable Paper documents from the earlier rewrite preset catalog.
        if ![
            "vesta", "slate", "mono", "aurora", "haze", "sorbet", "legacy", "turf", "paper",
        ]
        .contains(&self.id.as_str())
            || !["system", "light", "dark"].contains(&self.mode.as_str())
            || !["glass", "frosted", "flat"].contains(&self.material.as_str())
            || !["linear", "radial"].contains(&self.gradient_type.as_str())
            || !["none", "analogous", "complementary", "triadic"]
                .contains(&self.gradient_harmony.as_str())
            || !["light", "regular", "heavy"].contains(&self.weight.as_str())
            || !["auto", "square", "soft", "round"].contains(&self.corners.as_str())
            || !["auto", "flat", "soft", "classic", "pixel", "none"].contains(&self.bevel.as_str())
            || !self.rail.valid()
            || !Self::VARIANTS.contains(&self.variant.as_str())
        {
            return Err("Unsupported rewrite theme value".into());
        }
        for (value, max) in [
            (self.hue, 360.0),
            (self.translucency, 100.0),
            (self.grain, 100.0),
            (self.gradient_angle, 360.0),
            (self.border_width, 6.0),
            (self.frame_inset, 32.0),
            (self.board_edge_width, 3.0),
        ] {
            if !value.is_finite() || value < 0.0 || value > max {
                return Err("Theme value outside supported range".into());
            }
        }
        Ok(())
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ThemeDocument {
    schema_version: u32,
    theme: Theme,
}

pub(crate) fn read_v1(root: &Path) -> Result<Theme, String> {
    let path = root.join(FILE);
    if !path.exists() {
        return Ok(Theme::default());
    }
    let bytes = super::author_theme_store::bounded_read(&path, 16384)?;
    if bytes.len() > 16384 {
        return Err("Rewrite theme file exceeds size limit".into());
    }
    let document: ThemeDocument = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if document.schema_version != 1 {
        return Err("Unsupported rewrite theme schema".into());
    }
    document.theme.validate()?;
    Ok(document.theme)
}
#[tauri::command]
pub async fn get_rewrite_theme() -> Result<Theme, String> {
    Ok(super::author_themes::get_author_theme_state()
        .await?
        .built_in)
}

#[tauri::command]
pub async fn update_rewrite_theme(
    app: tauri::AppHandle,
    updates: HashMap<String, serde_json::Value>,
    expected_revision: u64,
) -> Result<super::author_theme_store::AppearanceSnapshot, String> {
    super::author_themes::update_builtin(app, updates, expected_revision).await
}
