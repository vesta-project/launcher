//! v2 checks the author data before it can enter a generated stylesheet.
//! Role derivation and scheme selection live in the frontend.
use super::{author_css, author_theme_store::validate_name};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

// An optional field may be absent. If present, it must use its advertised type.
fn present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct AuthorFileV2 {
    #[serde(rename = "type")]
    kind: String,
    format_version: u32,
    pub name: String,
    colors: Colors,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    modes: Option<Modes>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    default_mode: Option<Mode>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    finish: Option<Finish>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    contrast: Option<Contrast>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    shape: Option<Shape>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    light: Option<Variant>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    dark: Option<Variant>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    roles: Roles,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    fonts: Option<Fonts>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    background: Option<Background>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    motion: Option<Motion>,
    /// How see-through pages are, and the frame's grain, 0 to 100.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    translucency: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    grain: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    weight: Option<Weight>,
    /// The built-in this was made from: it keeps its spacing, corners, shadows and frame tint.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) base: Option<Base>,
    /// The main colour the theme's colours were made from (theme-palette.ts).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    palette: Option<Palette>,
    /// Personal tweaks this theme does not allow (theme-tweaks.ts): the Appearance page hides
    /// them and the store refuses them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(super) locks: Vec<Lock>,
    /// The tweaks the Appearance page offers under this theme's name. Left out, it offers a frame
    /// and corners where the theme sets neither. An empty list offers nothing.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) settings: Option<Vec<Lock>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) style_pack: Option<StylePack>,
    /// How the style pack is drawn. "plain" leaves out Turf's grass.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub(super) variant: Option<PackVariant>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub css: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum StylePack {
    Turf,
}

/// The built-ins a theme can be made from (themeDefinitions in theme-model.ts).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Base {
    Vesta,
    Slate,
    Mono,
    Aurora,
    Haze,
    Sorbet,
    Legacy,
    Turf,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum PackVariant {
    Plain,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Colors {
    frame: String,
    paper: String,
    ink: String,
    accent: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Variant {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    colors: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    roles: Roles,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    background: Option<Background>,
}

/// A background behind the frame: one to three lights, or one to three hex stops in a straight
/// line (one is a solid colour). `harmony` is kept from older files.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Background {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    lights: Option<Vec<Light>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    stops: Option<Vec<String>>,
    /// Where each stop sits, in percent. Left out, they are spread evenly.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    positions: Option<Vec<f64>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    angle: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    harmony: Option<Harmony>,
}

/// A soft light: its middle's colour, where that is, and how far it reaches, in percent of the
/// window. The middle may sit a little outside it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Light {
    color: String,
    x: f64,
    y: f64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    size: Option<f64>,
}

impl Light {
    fn valid(&self) -> bool {
        is_hex(&self.color)
            && [self.x, self.y]
                .iter()
                .all(|at| (-25. ..=125.).contains(at))
            && self.size.is_none_or(|size| (5. ..=100.).contains(&size))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Palette {
    hue: f64,
    colour: f64,
    mix: Mix,
}

impl Background {
    fn validate(&self) -> Result<(), String> {
        let stops = match (&self.lights, &self.stops) {
            (Some(lights), None) => {
                if !(1..=3).contains(&lights.len()) || !lights.iter().all(Light::valid) {
                    return Err("Theme background needs one to three valid lights".into());
                }
                if self.angle.is_some() || self.positions.is_some() {
                    return Err("Theme lights take no angle or positions".into());
                }
                return Ok(());
            }
            (None, Some(stops)) => stops,
            _ => return Err("Theme background needs either lights or stops".into()),
        };
        if !(1..=3).contains(&stops.len()) || !stops.iter().all(|stop| is_hex(stop)) {
            return Err("Theme background needs one to three #RGB or #RRGGBB stops".into());
        }
        if self.positions.as_ref().is_some_and(|positions| {
            positions.len() != stops.len() || !positions.iter().all(|at| (0. ..=100.).contains(at))
        }) {
            return Err("Theme background positions outside supported range".into());
        }
        if self
            .angle
            .is_some_and(|angle| !angle.is_finite() || !(0. ..=360.).contains(&angle))
        {
            return Err("Theme background angle outside supported range".into());
        }
        Ok(())
    }
}

macro_rules! preset {
    ($name:ident: $($value:ident),+) => {
        #[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
        #[serde(rename_all = "lowercase")]
        enum $name { $($value),+ }
    };
}
preset!(Modes: Light, Dark, Both);
preset!(Mode: Light, Dark);
preset!(Finish: Glass, Frosted, Flat);
preset!(Contrast: Clamp);
preset!(Corners: Square, Soft, Round);
preset!(Bevel: Flat, Soft, Classic, Pixel, None);
preset!(RailName: Transparent, Solid, Content);
preset!(Joint: Blend, Clean);
preset!(Font: System, Tahoma);
preset!(Harmony: Free, Close, Opposite, Spread);
preset!(Pattern: None, Grain, Tiles);
preset!(Weight: Light, Regular, Heavy);
preset!(Mix: Own, Close, Warm, Cool, Opposite, Three);
preset!(MotionTemplate: Classic, Brisk, Drift, Spring);
preset!(MotionEasing: Out, Smooth, Spring);

/// A template and bounded overrides as defined in motion-model.ts.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Motion {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    template: Option<MotionTemplate>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    speed: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    distance: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    enter_scale: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    press_scale: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    stagger: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    lift: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    easing: Option<MotionEasing>,
}

impl Motion {
    fn validate(&self) -> Result<(), String> {
        for (key, value, min, max) in [
            ("speed", self.speed, 0.75, 1.25),
            ("distance", self.distance, 0., 12.),
            ("enterScale", self.enter_scale, 0.9, 1.),
            ("pressScale", self.press_scale, 0.95, 1.),
            ("stagger", self.stagger, 0., 60.),
            ("lift", self.lift, 0., 3.),
        ] {
            if value.is_some_and(|value| !(min..=max).contains(&value)) {
                return Err(format!("Theme motion {key} outside supported range"));
            }
        }
        Ok(())
    }
}

/// The frame: a named choice, or how strong the sidebar and titlebar are (0 to 100) and how they
/// meet. A part left out is the theme's own. The same shape as Rail in theme-roles.ts.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
enum Rail {
    Named(RailName),
    Bars(Bars),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Bars {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    sidebar: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    titlebar: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    joint: Option<Joint>,
    /// Background only in the library, with how its titlebar meets the sidebar (`joint`). The
    /// named "content" is the same with a clean edge.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    library: Option<bool>,
}

impl Bars {
    pub(super) fn valid(&self) -> bool {
        [self.sidebar, self.titlebar]
            .into_iter()
            .flatten()
            .all(|value| (0. ..=100.).contains(&value))
    }

    fn over(self, own: Self) -> Self {
        Self {
            sidebar: self.sidebar.or(own.sidebar),
            titlebar: self.titlebar.or(own.titlebar),
            joint: self.joint.or(own.joint),
            library: self.library.or(own.library),
        }
    }
}

impl Rail {
    fn valid(&self) -> bool {
        !matches!(self, Self::Bars(bars) if !bars.valid())
    }

    /// A choice over the file's own, the same as mergeRail in theme-roles.ts.
    fn over(self, own: Option<Self>) -> Self {
        match (self, own) {
            (Self::Bars(bars), Some(Self::Bars(own))) => Self::Bars(bars.over(own)),
            (Self::Bars(bars), Some(Self::Named(RailName::Transparent))) => {
                Self::Bars(bars.over(Bars {
                    sidebar: Some(0.),
                    titlebar: Some(0.),
                    joint: None,
                    library: None,
                }))
            }
            (rail, _) => rail,
        }
    }
}

/// A personal tweak a theme can lock or offer. The same names as ThemeTweaks in theme-tweaks.ts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Lock {
    Finish,
    Corners,
    Bevel,
    Border,
    FrameInset,
    BoardEdgeWidth,
    Rail,
    Texture,
    Translucency,
    Grain,
    Weight,
}

/// Personal tweaks kept beside a theme's file, never written into it (theme-tweaks.ts).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Tweaks {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    finish: Option<Finish>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    corners: Option<Corners>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bevel: Option<Bevel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    border: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    frame_inset: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    board_edge_width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rail: Option<Rail>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    texture: Option<Pattern>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    translucency: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    grain: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    weight: Option<Weight>,
}

impl Tweaks {
    pub(super) fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    pub(super) fn validate(&self) -> Result<(), String> {
        for (value, max) in [
            (self.border, 3.),
            (self.frame_inset, 32.),
            (self.board_edge_width, 3.),
            (self.translucency, 100.),
            (self.grain, 100.),
        ] {
            if value.is_some_and(|v| !v.is_finite() || !(0. ..=max).contains(&v)) {
                return Err("Theme tweak outside supported range".into());
            }
        }
        if self.rail.is_some_and(|rail| !rail.valid()) {
            return Err("Theme tweak outside supported range".into());
        }
        Ok(())
    }

    /// Write the tweaks into a file's own fields (export).
    pub(super) fn bake(&self, file: &mut AuthorFileV2) {
        if self.is_empty() {
            return;
        }
        if self.finish.is_some() {
            file.finish = self.finish;
        }
        file.translucency = self.translucency.or(file.translucency);
        file.grain = self.grain.or(file.grain);
        file.weight = self.weight.or(file.weight);
        let shape = file.shape.get_or_insert(Shape {
            corners: None,
            bevel: None,
            border: None,
            focus_width: None,
            frame_inset: None,
            board_edge_width: None,
            rail: None,
        });
        shape.corners = self.corners.or(shape.corners);
        shape.bevel = self.bevel.or(shape.bevel);
        shape.border = self.border.or(shape.border);
        shape.frame_inset = self.frame_inset.or(shape.frame_inset);
        shape.board_edge_width = self.board_edge_width.or(shape.board_edge_width);
        shape.rail = self.rail.map(|rail| rail.over(shape.rail)).or(shape.rail);
        if let Some(texture) = self.texture {
            let name = match texture {
                Pattern::None => "none",
                Pattern::Grain => "grain",
                Pattern::Tiles => "tiles",
            };
            file.roles.insert("frame-pattern".into(), name.into());
        }
    }

    /// Drop every tweak the theme locks.
    pub(super) fn without(mut self, locks: &[Lock]) -> Self {
        for lock in locks {
            match lock {
                Lock::Finish => self.finish = None,
                Lock::Corners => self.corners = None,
                Lock::Bevel => self.bevel = None,
                Lock::Border => self.border = None,
                Lock::FrameInset => self.frame_inset = None,
                Lock::BoardEdgeWidth => self.board_edge_width = None,
                Lock::Rail => self.rail = None,
                Lock::Texture => self.texture = None,
                Lock::Translucency => self.translucency = None,
                Lock::Grain => self.grain = None,
                Lock::Weight => self.weight = None,
            }
        }
        self
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Fonts {
    ui: Font,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Shape {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    corners: Option<Corners>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    bevel: Option<Bevel>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    border: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    focus_width: Option<u8>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    frame_inset: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    board_edge_width: Option<f64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    rail: Option<Rail>,
}

type Roles = BTreeMap<String, String>;
const COLOR_ROLES: &[&str] = &[
    "frame",
    "frame-ink",
    "board",
    "sidebar",
    "card",
    "raised",
    "raised-hover",
    "well",
    "track",
    "thumb",
    "selected",
    "selected-ink",
    "hover",
    "placeholder",
    "line",
    "line-strong",
    "ink",
    "ink-muted",
    "ink-faint",
    "accent",
    "accent-hover",
    "accent-ink",
    "on-accent",
    "focus",
    "overlay",
    "tooltip",
    "danger",
    "warning",
    "success",
    "info",
    "on-danger",
    "on-warning",
    "on-success",
    "on-info",
    "danger-ink",
    "warning-ink",
    "success-ink",
    "info-ink",
    "art-scrim",
    "rail-ink",
    "overlay-ink",
    "raised-ink",
    "well-line",
    "placeholder-ink",
    "progress",
    "rail-marker",
    "badge",
    "badge-ink",
    "console",
    "console-ink",
    "console-error",
    "console-warning",
    "console-info",
    "console-muted",
    "console-selection",
    "shadow",
];

fn is_hex(value: &str) -> bool {
    value.strip_prefix('#').is_some_and(|digits| {
        matches!(digits.len(), 3 | 6) && digits.bytes().all(|b| b.is_ascii_hexdigit())
    })
}

fn validate_roles(roles: &Roles) -> Result<(), String> {
    for (role, value) in roles {
        let valid = match role.as_str() {
            "frame-pattern" => matches!(value.as_str(), "none" | "grain" | "tiles"),
            "art-backdrop" => matches!(value.as_str(), "on" | "off"),
            "rail" | "titlebar" | "rail-edge" | "selected-border" => {
                value == "transparent" || is_hex(value)
            }
            "board-edge" => {
                let sides: Vec<_> = value.split(' ').collect();
                sides.len() <= 4 && sides.iter().all(|v| is_hex(v) || *v == "transparent")
            }
            role if COLOR_ROLES.contains(&role) => is_hex(value),
            _ => return Err(format!("Unknown theme role: {role}")),
        };
        if !valid {
            return Err(format!("Invalid value for theme role: {role}"));
        }
    }
    Ok(())
}

impl AuthorFileV2 {
    pub(super) fn keep_motion(&mut self, source: Option<&Self>) {
        self.motion = source.and_then(|file| file.motion.clone());
    }

    pub(super) fn with_tweaks(mut self, tweaks: &Tweaks) -> Self {
        tweaks.bake(&mut self);
        self
    }

    /// Combine mapped VS Code palettes without inheriting roles across schemes.
    pub(super) fn vscode_pair(
        name: String,
        mut light: Self,
        mut dark: Self,
    ) -> Result<Self, String> {
        let variant = |theme: &mut Self| Variant {
            colors: BTreeMap::from([
                ("frame".into(), theme.colors.frame.clone()),
                ("paper".into(), theme.colors.paper.clone()),
                ("ink".into(), theme.colors.ink.clone()),
                ("accent".into(), theme.colors.accent.clone()),
            ]),
            roles: std::mem::take(&mut theme.roles),
            background: None,
        };
        dark.light = Some(variant(&mut light));
        dark.dark = Some(variant(&mut dark));
        dark.name = name;
        dark.modes = Some(Modes::Both);
        dark.default_mode = Some(Mode::Dark);
        dark.validate()?;
        Ok(dark)
    }

    pub(super) fn has_vscode_pair(&self) -> bool {
        matches!(self.modes, Some(Modes::Both)) && self.light.is_some() && self.dark.is_some()
    }

    pub(super) fn validate(&self) -> Result<String, String> {
        if self.kind != "vesta-theme" || self.format_version != 2 {
            return Err("Expected vesta-theme formatVersion 2".into());
        }
        validate_name(&self.name)?;
        if [
            &self.colors.frame,
            &self.colors.paper,
            &self.colors.ink,
            &self.colors.accent,
        ]
        .iter()
        .any(|color| !is_hex(color))
        {
            return Err("Theme colors must be #RGB or #RRGGBB".into());
        }
        let modes = self.modes.unwrap_or(match (&self.light, &self.dark) {
            (Some(_), None) => Modes::Light,
            (None, Some(_)) => Modes::Dark,
            _ => Modes::Both,
        });
        if (modes == Modes::Light && (self.dark.is_some() || self.default_mode == Some(Mode::Dark)))
            || (modes == Modes::Dark
                && (self.light.is_some() || self.default_mode == Some(Mode::Light)))
        {
            return Err("Theme variant or defaultMode conflicts with supported modes".into());
        }
        if let Some(shape) = &self.shape {
            if shape.rail.is_some_and(|rail| !rail.valid()) {
                return Err("Theme shape outside supported range".into());
            }
            for (value, max) in [
                (shape.border, 3.),
                (shape.frame_inset, 32.),
                (shape.board_edge_width, 3.),
            ] {
                if value.is_some_and(|v| !(0. ..=max).contains(&v)) {
                    return Err("Theme shape value outside supported range".into());
                }
            }
            if shape
                .focus_width
                .is_some_and(|value| !(1..=3).contains(&value))
            {
                return Err("Theme focus width outside supported range".into());
            }
        }
        for (value, max) in [
            (self.translucency, 100.),
            (self.grain, 100.),
            (self.palette.as_ref().map(|palette| palette.hue), 360.),
            (self.palette.as_ref().map(|palette| palette.colour), 100.),
        ] {
            if value.is_some_and(|v| !(0. ..=max).contains(&v)) {
                return Err("Theme value outside supported range".into());
            }
        }
        validate_roles(&self.roles)?;
        if let Some(background) = &self.background {
            background.validate()?;
        }
        if let Some(motion) = &self.motion {
            motion.validate()?;
        }
        for variant in [&self.light, &self.dark].into_iter().flatten() {
            if let Some(background) = &variant.background {
                background.validate()?;
            }
            for (key, value) in &variant.colors {
                if !["frame", "paper", "ink", "accent"].contains(&key.as_str()) || !is_hex(value) {
                    return Err(format!("Invalid variant color: {key}"));
                }
            }
            validate_roles(&variant.roles)?;
        }
        self.css
            .as_deref()
            .map(author_css::canonicalize)
            .transpose()
            .map(Option::unwrap_or_default)
    }
}
