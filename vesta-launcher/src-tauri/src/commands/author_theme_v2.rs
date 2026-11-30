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
    pub css: Option<String>,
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

/// A hand-made gradient behind the frame: two or three hex stops, an angle and how the stops
/// were picked (the Appearance page re-derives followers from the first stop).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Background {
    stops: Vec<String>,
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

impl Background {
    fn validate(&self) -> Result<(), String> {
        if !(2..=3).contains(&self.stops.len()) || !self.stops.iter().all(|stop| is_hex(stop)) {
            return Err("Theme background needs two or three #RGB or #RRGGBB stops".into());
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
preset!(Rail: Transparent, Solid, Content);
preset!(Font: System, Tahoma);
preset!(Harmony: Free, Close, Opposite, Spread);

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
        validate_roles(&self.roles)?;
        if let Some(background) = &self.background {
            background.validate()?;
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
