//! # Configuration System
//!
//! This module provides a Diesel-based configuration system.
//!
//! ## Single Source of Truth Architecture
//!
//! The `AppConfig` struct with standard Diesel derives is the ONLY place you define the schema.
//! Everything else is handled automatically:
//! - ✅ CREATE TABLE SQL (from Diesel schema)
//! - ✅ INSERT/UPDATE/SELECT queries (from Diesel)
//! - ✅ Type-safe Rust API (from struct definition)
//! - ✅ JSON serialization (from serde derives)
//!
//! ## Adding a New Config Field
//!
//! 3 steps needed:
//!
//! 1. **Add the field to `AppConfig` and its schema**. This standalone example
//!    uses a small example table; use the real configuration table in a migration:
//!    ```rust
//!    # use diesel::{AsChangeset, Insertable, Queryable, Selectable};
//!    # use serde::{Deserialize, Serialize};
//!    # diesel::table! { app_config (id) { id -> Integer, new_field_name -> Text, } }
//!    #[derive(Queryable, Selectable, Insertable, AsChangeset, Serialize, Deserialize)]
//!    #[diesel(table_name = app_config)]
//!    pub struct AppConfig {
//!        pub id: i32,
//!        pub new_field_name: String,
//!    }
//!    # let config = AppConfig { id: 1, new_field_name: String::from("example") };
//!    # assert_eq!(serde_json::to_value(config).unwrap()["new_field_name"], "example");
//!    ```
//!
//! 2. **Update `Default` impl**:
//!    ```rust
//!    # struct AppConfig { new_field_name: String }
//!    impl Default for AppConfig {
//!        fn default() -> Self {
//!            AppConfig {
//!                // ... existing fields ...
//!                new_field_name: String::new(),
//!                // ...
//!            }
//!        }
//!    }
//!    # assert!(AppConfig::default().new_field_name.is_empty());
//!    ```
//!
//! 3. **Create a Diesel migration**:
//!    ```bash
//!    cd src-tauri
//!    diesel migration generate add_new_config_field
//!    ```
//!
//!    Then edit the generated `up.sql`:
//!    ```sql
//!    ALTER TABLE app_config ADD COLUMN new_field_name TYPE DEFAULT default_value;
//!    ```
//!
//!    And `down.sql` for rollback:
//!    ```sql
//!    ALTER TABLE app_config DROP COLUMN new_field_name;
//!    ```
//!
//! 4. **Run the migration**:
//! ```bash
//! $env:DATABASE_URL="sqlite://...\VestaProject\vesta-launcher\src-tauri\vesta.db"
//! diesel migration run
//! ```
//!
//! That's it! On next app launch, the migration runs automatically.
//!
//! ## Example Usage from Frontend
//!
//! ```typescript
//! // Get entire config
//! const config = await invoke('get_config');
//!
//! // Update entire config
//! await invoke('set_config', { config: newConfig });
//!
//! // Update single field
//! await invoke('update_config_field', {
//!   field: 'new_field_name',
//!   value: newValue
//! });
//! ```
//!
//! ## Architecture Benefits
//!
//! - **No Duplication**: Schema defined once in Rust struct
//! - **Type Safety**: Compile-time checking for all database operations
//! - **Versioned Schema**: Migrations track all schema changes
//! - **Zero Boilerplate**: No manual SQL for CRUD operations
//! - **Frontend Ready**: Automatic JSON serialization via serde

use crate::schema::config::app_config;
use crate::utils::db::{get_config_conn, get_vesta_conn};
use diesel::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{self, Value};
use tauri::Emitter;

/// Main application configuration struct
///
/// This struct is the single source of truth for the app_config table schema.
#[derive(Selectable, Insertable, AsChangeset, Serialize, Deserialize, Clone, Debug)]
#[diesel(table_name = app_config)]
#[diesel(check_for_backend(diesel::sqlite::Sqlite))]
pub struct AppConfig {
    pub id: i32, // Always 1 - we only have one config row
    pub background_hue: i32,
    // Legacy column retained as the app-level "system" / "light" / "dark" preference.
    pub theme: String,
    pub language: String,
    pub max_download_threads: i32,
    pub default_max_memory: i32,
    pub java_path: Option<String>,
    pub default_game_dir: Option<String>,
    pub auto_update_enabled: bool,
    pub notification_enabled: bool,
    pub startup_check_updates: bool,
    pub autostart_enabled: bool,
    pub show_tray_icon: bool,
    pub minimize_to_tray: bool,
    pub reduced_motion: bool,
    // Legacy fallback for initial window bootstrap sizing. Window-state plugin now owns runtime restore.
    pub last_window_width: i32,
    pub last_window_height: i32,
    pub debug_logging: bool,
    pub notification_retention_days: i32,
    pub active_account_uuid: Option<String>,

    // Theme system fields
    pub theme_id: String,   // Current theme preset ID (e.g., "vesta", "solar")
    pub theme_mode: String, // "template" or "advanced"
    pub theme_primary_hue: i32, // User-customized primary hue
    pub theme_primary_sat: Option<i32>, // Advanced mode: primary saturation
    pub theme_primary_light: Option<i32>, // Advanced mode: primary lightness
    pub theme_style: String, // "glass", "frosted", "flat"
    pub theme_gradient_enabled: bool, // Enable background gradient
    pub theme_gradient_angle: Option<i32>, // Gradient angle in degrees
    pub theme_gradient_harmony: Option<String>, // "none", "analogous", "complementary", "triadic"
    pub theme_gradient_type: Option<String>, // "linear" or "radial"
    pub theme_border_width: Option<i32>, // Border thickness in pixels

    // Onboarding fields
    pub setup_completed: bool,
    pub setup_step: i32,
    pub tutorial_completed: bool,

    // Graphics settings
    pub use_dedicated_gpu: bool,
    pub telemetry_enabled: bool,

    // Discord integration
    pub discord_presence_enabled: bool,

    pub auto_install_dependencies: bool,

    // Instance defaults
    pub default_width: i32,
    pub default_height: i32,
    pub default_java_args: Option<String>,
    pub default_environment_variables: Option<String>,
    pub default_pre_launch_hook: Option<String>,
    pub default_wrapper_command: Option<String>,
    pub default_post_exit_hook: Option<String>,
    pub default_min_memory: i32,
    pub default_launcher_action_on_launch: String,
    pub theme_window_effect: Option<String>,
    pub theme_background_opacity: Option<i32>,
    pub theme_data: Option<String>,
    pub ui_chrome_mode_enabled: bool,
    pub proxy_enabled: bool,
    pub proxy_url: Option<String>,
    pub proxy_apply_to_games: bool,
    pub artifact_cache_max_bytes: i64,
    pub default_sandbox_preset: String,
    pub default_sandbox_wrapper_nesting: String,
    pub default_sandbox_extra_paths: String,
    /// Consent for required dependencies of manually dropped mods, independent of provider installs.
    #[serde(default = "default_manual_mod_dependency_policy")]
    pub manual_mod_dependency_policy: String,
    /// How far the native window effect shows through the frame, 0 to 100 (50 is the original
    /// look). App-wide, like the effect itself; no theme stores or locks it.
    #[serde(default = "default_window_effect_strength")]
    pub theme_window_effect_strength: i32,
    /// Personal motion style, independent of the selected theme.
    #[serde(
        default = "default_motion_style",
        deserialize_with = "deserialize_motion_style"
    )]
    pub motion_style: String,
}

impl diesel::Queryable<crate::schema::config::app_config::SqlType, diesel::sqlite::Sqlite>
    for AppConfig
{
    // NOTE: Keep this tuple in exact app_config column order from schema/config.rs.
    // When adding a field, update schema order + Row tuple + build assignments together.
    type Row = (
        i32,            // id
        i32,            // background_hue
        String,         // theme
        String,         // language
        i32,            // max_download_threads
        i32,            // default_max_memory
        Option<String>, // java_path
        Option<String>, // default_game_dir
        bool,           // auto_update_enabled
        bool,           // notification_enabled
        bool,           // startup_check_updates
        bool,           // autostart_enabled
        bool,           // show_tray_icon
        bool,           // minimize_to_tray
        bool,           // reduced_motion
        i32,            // last_window_width
        i32,            // last_window_height
        bool,           // debug_logging
        i32,            // notification_retention_days
        Option<String>, // active_account_uuid
        String,         // theme_id
        String,         // theme_mode
        i32,            // theme_primary_hue
        Option<i32>,    // theme_primary_sat
        Option<i32>,    // theme_primary_light
        String,         // theme_style
        bool,           // theme_gradient_enabled
        Option<i32>,    // theme_gradient_angle
        Option<String>, // theme_gradient_harmony
        Option<String>, // theme_gradient_type
        Option<i32>,    // theme_border_width
        bool,           // setup_completed
        i32,            // setup_step
        bool,           // tutorial_completed
        bool,           // use_dedicated_gpu
        bool,           // telemetry_enabled
        bool,           // discord_presence_enabled
        bool,           // auto_install_dependencies
        i32,            // default_width
        i32,            // default_height
        Option<String>, // default_java_args
        Option<String>, // default_environment_variables
        Option<String>, // default_pre_launch_hook
        Option<String>, // default_wrapper_command
        Option<String>, // default_post_exit_hook
        i32,            // default_min_memory
        String,         // default_launcher_action_on_launch
        Option<String>, // theme_window_effect
        Option<i32>,    // theme_background_opacity
        Option<String>, // theme_data
        bool,           // ui_chrome_mode_enabled
        bool,           // proxy_enabled
        Option<String>, // proxy_url
        bool,           // proxy_apply_to_games
        i64,            // artifact_cache_max_bytes
        String,         // default_sandbox_preset
        String,         // default_sandbox_wrapper_nesting
        String,         // default_sandbox_extra_paths
        String,         // manual_mod_dependency_policy
        i32,            // theme_window_effect_strength
        String,         // motion_style
    );

    fn build(row: Self::Row) -> diesel::deserialize::Result<Self> {
        Ok(AppConfig {
            // Core fields
            id: row.0,
            background_hue: row.1,
            theme: row.2,
            language: row.3,
            max_download_threads: row.4,
            default_max_memory: row.5,
            java_path: row.6,
            default_game_dir: row.7,
            auto_update_enabled: row.8,
            notification_enabled: row.9,
            startup_check_updates: row.10,
            autostart_enabled: row.11,
            show_tray_icon: row.12,
            minimize_to_tray: row.13,
            reduced_motion: row.14,
            last_window_width: row.15,
            last_window_height: row.16,
            debug_logging: row.17,
            notification_retention_days: row.18,
            active_account_uuid: row.19,

            // Theme fields
            theme_id: row.20,
            theme_mode: row.21,
            theme_primary_hue: row.22,
            theme_primary_sat: row.23,
            theme_primary_light: row.24,
            theme_style: row.25,
            theme_gradient_enabled: row.26,
            theme_gradient_angle: row.27,
            theme_gradient_harmony: row.28,
            theme_gradient_type: row.29,
            theme_border_width: row.30,

            // Onboarding fields
            setup_completed: row.31,
            setup_step: row.32,
            tutorial_completed: row.33,

            // Integration and runtime toggles
            use_dedicated_gpu: row.34,
            telemetry_enabled: row.35,
            discord_presence_enabled: row.36,
            auto_install_dependencies: row.37,

            // Instance defaults
            default_width: row.38,
            default_height: row.39,
            default_java_args: row.40,
            default_environment_variables: row.41,
            default_pre_launch_hook: row.42,
            default_wrapper_command: row.43,
            default_post_exit_hook: row.44,
            default_min_memory: row.45,
            default_launcher_action_on_launch: row.46,

            // Theme extras
            theme_window_effect: row.47,
            theme_background_opacity: row.48,
            theme_data: row.49,
            ui_chrome_mode_enabled: row.50,
            proxy_enabled: row.51,
            proxy_url: row.52,
            proxy_apply_to_games: row.53,
            artifact_cache_max_bytes: row.54,
            default_sandbox_preset: row.55,
            default_sandbox_wrapper_nesting: row.56,
            default_sandbox_extra_paths: row.57,
            manual_mod_dependency_policy: row.58,
            theme_window_effect_strength: row.59,
            motion_style: normalize_motion_style(row.60),
        })
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        AppConfig {
            id: 1,
            background_hue: 180,
            theme: "dark".to_string(),
            language: crate::localization::SYSTEM_LANGUAGE.to_string(),
            max_download_threads: 4,
            default_max_memory: 4096,
            java_path: None,
            default_game_dir: None,
            auto_update_enabled: true,
            notification_enabled: true,
            startup_check_updates: true,
            autostart_enabled: false,
            show_tray_icon: true,
            minimize_to_tray: false,
            reduced_motion: false,
            last_window_width: 1200,
            last_window_height: 700,
            debug_logging: false,
            notification_retention_days: 30,
            active_account_uuid: None,

            // Theme system defaults
            theme_id: "vesta".to_string(), // theme_id - default to signature theme
            theme_mode: "template".to_string(), // theme_mode - start with easy mode
            theme_primary_hue: 180,        // theme_primary_hue - Vesta primary hue is 180
            theme_primary_sat: None,       // theme_primary_sat - advanced mode only
            theme_primary_light: None,     // theme_primary_light - advanced mode only
            theme_style: "glass".to_string(), // theme_style - default glass effect
            theme_gradient_enabled: true,  // theme_gradient_enabled - enable gradients
            theme_gradient_angle: None,    // theme_gradient_angle - let preset decide
            theme_gradient_harmony: None,  // theme_gradient_harmony - let preset decide
            theme_window_effect: None,
            theme_background_opacity: None,
            theme_gradient_type: None, // theme_gradient_type - let preset decide
            theme_border_width: None,                     // theme_border_width - let preset decide
            theme_data: Some("{\"id\":\"vesta\",\"name\":\"Vesta\",\"description\":\"Signature teal to purple to orange gradient\",\"primaryHue\":180,\"opacity\":0,\"grainStrength\":30,\"borderWidth\":1,\"style\":\"glass\",\"gradientEnabled\":true,\"rotation\":180,\"gradientType\":\"linear\",\"gradientHarmony\":\"triadic\",\"allowHueChange\":false,\"allowStyleChange\":false,\"allowBorderChange\":false,\"customCss\":\":root {\\n\\t\\t\\t\\t--theme-bg-gradient: linear-gradient(180deg, hsl(180 100% 50%), hsl(280 100% 25%), hsl(35 100% 50%));\\n\\t\\t\\t}\"}".to_string()),
            ui_chrome_mode_enabled: true,
            proxy_enabled: false,
            proxy_url: None,
            proxy_apply_to_games: false,
            artifact_cache_max_bytes: crate::utils::storage::DEFAULT_ARTIFACT_CACHE_MAX_BYTES,

            setup_completed: false,
            setup_step: 0,
            tutorial_completed: false,

            use_dedicated_gpu: true,
            telemetry_enabled: true,
            discord_presence_enabled: true,
            auto_install_dependencies: true,
            default_width: 854,
            default_height: 480,
            default_java_args: None,
            default_environment_variables: None,
            default_pre_launch_hook: None,
            default_wrapper_command: None,
            default_post_exit_hook: None,
            default_min_memory: 2048,
            default_launcher_action_on_launch: "stay-open".to_string(),
            default_sandbox_preset: "trusted".to_string(),
            default_sandbox_wrapper_nesting: "sandbox-outside".to_string(),
            default_sandbox_extra_paths: "[]".to_string(),
            manual_mod_dependency_policy: default_manual_mod_dependency_policy(),
            theme_window_effect_strength: default_window_effect_strength(),
            motion_style: default_motion_style(),
        }
    }
}

fn default_manual_mod_dependency_policy() -> String {
    "ask".to_string()
}

fn validate_manual_mod_dependency_policy(value: &str) -> Result<(), String> {
    if matches!(value, "ask" | "always" | "never") {
        Ok(())
    } else {
        Err("manual_mod_dependency_policy must be ask, always, or never".to_string())
    }
}

fn default_window_effect_strength() -> i32 {
    50
}

fn default_motion_style() -> String {
    "theme".into()
}

fn valid_motion_style(value: &str) -> bool {
    matches!(value, "theme" | "classic" | "brisk" | "drift" | "spring")
}

fn normalize_motion_style(value: String) -> String {
    if valid_motion_style(&value) {
        value
    } else {
        default_motion_style()
    }
}

fn deserialize_motion_style<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<String, D::Error> {
    Ok(normalize_motion_style(String::deserialize(deserializer)?))
}

fn validate_config_field(field: &str, value: &Value) -> Result<(), String> {
    if field == "motion_style" && !value.as_str().is_some_and(valid_motion_style) {
        return Err("Unsupported motion_style".into());
    }
    if field == "manual_mod_dependency_policy" {
        validate_manual_mod_dependency_policy(value.as_str().unwrap_or(""))?;
    }
    if field == "theme_window_effect_strength"
        && !value.as_i64().is_some_and(|v| (0..=100).contains(&v))
    {
        return Err(
            "theme_window_effect_strength must be a whole number from 0 to 100".to_string(),
        );
    }
    Ok(())
}

fn theme_name_from_id(theme_id: &str) -> String {
    match theme_id {
        "vesta" => "Vesta",
        "solar" => "Solar",
        "neon" => "Neon",
        "classic" => "Classic",
        "forest" => "Forest",
        "sunset" => "Sunset",
        "prism" => "Prism",
        "midnight" => "Midnight",
        "oldschool" => "Old School",
        "custom" => "Custom",
        _ => "Custom Theme",
    }
    .to_string()
}

fn normalize_style_mode(raw_style: &str) -> String {
    match raw_style.trim().to_ascii_lowercase().as_str() {
        "glass" => "glass".to_string(),
        "frosted" | "satin" => "frosted".to_string(),
        "flat" | "solid" | "bordered" => "flat".to_string(),
        _ => "glass".to_string(),
    }
}

fn normalize_payload_style(payload: &mut Value) {
    if let Some(obj) = payload.as_object_mut() {
        let normalized_style = obj
            .get("style")
            .and_then(|v| v.as_str())
            .map(normalize_style_mode)
            .unwrap_or_else(|| "glass".to_string());

        obj.insert("style".to_string(), Value::String(normalized_style));
    }
}

fn preset_theme_payload(theme_id: &str) -> Value {
    let normalized = theme_id.trim().to_lowercase();

    match normalized.as_str() {
        "vesta" => serde_json::json!({
            "id": "vesta",
            "name": "Vesta",
            "description": "Signature teal to purple to orange gradient",
            "primaryHue": 180,
            "opacity": 0,
            "grainStrength": 30,
            "borderWidth": 1,
            "style": "glass",
            "gradientEnabled": true,
            "rotation": 180,
            "gradientType": "linear",
            "gradientHarmony": "triadic",
            "allowHueChange": false,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
            "customCss": ":root {\n\t\t\t\t--theme-bg-gradient: linear-gradient(180deg, hsl(180 100% 50%), hsl(280 100% 25%), hsl(35 100% 50%));\n\t\t\t}",
        }),
        "solar" => serde_json::json!({
            "id": "solar",
            "name": "Solar",
            "primaryHue": 40,
            "opacity": 50,
            "grainStrength": 65,
            "borderWidth": 1,
            "style": "frosted",
            "gradientEnabled": false,
            "gradientType": "linear",
            "gradientHarmony": "none",
            "allowHueChange": false,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "neon" => serde_json::json!({
            "id": "neon",
            "name": "Neon",
            "primaryHue": 300,
            "opacity": 0,
            "grainStrength": 25,
            "borderWidth": 1,
            "style": "glass",
            "gradientEnabled": true,
            "rotation": 135,
            "gradientType": "linear",
            "gradientHarmony": "complementary",
            "allowHueChange": false,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "classic" => serde_json::json!({
            "id": "classic",
            "name": "Classic",
            "primaryHue": 210,
            "opacity": 100,
            "grainStrength": 0,
            "borderWidth": 1,
            "style": "flat",
            "gradientEnabled": false,
            "gradientType": "linear",
            "gradientHarmony": "none",
            "allowHueChange": true,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "forest" => serde_json::json!({
            "id": "forest",
            "name": "Forest",
            "primaryHue": 140,
            "opacity": 50,
            "grainStrength": 58,
            "borderWidth": 1,
            "style": "frosted",
            "gradientEnabled": true,
            "rotation": 90,
            "gradientType": "linear",
            "gradientHarmony": "analogous",
            "allowHueChange": false,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "sunset" => serde_json::json!({
            "id": "sunset",
            "name": "Sunset",
            "primaryHue": 270,
            "opacity": 0,
            "grainStrength": 26,
            "borderWidth": 1,
            "style": "glass",
            "gradientEnabled": true,
            "rotation": 180,
            "gradientType": "linear",
            "gradientHarmony": "triadic",
            "allowHueChange": false,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "prism" => serde_json::json!({
            "id": "prism",
            "name": "Prism",
            "author": "Vesta Team",
            "primaryHue": 200,
            "opacity": 20,
            "grainStrength": 44,
            "borderWidth": 1,
            "style": "glass",
            "gradientEnabled": true,
            "rotation": 45,
            "gradientType": "linear",
            "gradientHarmony": "triadic",
            "allowHueChange": true,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "midnight" => serde_json::json!({
            "id": "midnight",
            "name": "Midnight",
            "primaryHue": 240,
            "opacity": 100,
            "grainStrength": 0,
            "borderWidth": 0,
            "style": "flat",
            "gradientEnabled": false,
            "gradientType": "linear",
            "gradientHarmony": "none",
            "allowHueChange": true,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "oldschool" => serde_json::json!({
            "id": "oldschool",
            "name": "Old School",
            "primaryHue": 210,
            "opacity": 100,
            "grainStrength": 0,
            "borderWidth": 2,
            "style": "flat",
            "gradientEnabled": false,
            "gradientType": "linear",
            "gradientHarmony": "none",
            "allowHueChange": true,
            "allowStyleChange": false,
            "allowBorderChange": false,
            "backgroundOpacity": 25,
        }),
        "custom" => serde_json::json!({
            "id": "custom",
            "name": "Custom",
            "primaryHue": 220,
            "opacity": 0,
            "grainStrength": 40,
            "borderWidth": 1,
            "style": "glass",
            "gradientEnabled": true,
            "rotation": 135,
            "gradientType": "linear",
            "gradientHarmony": "none",
            "allowHueChange": true,
            "allowStyleChange": true,
            "allowBorderChange": true,
            "backgroundOpacity": 25,
        }),
        _ => serde_json::json!({
            "id": theme_id,
            "name": theme_name_from_id(theme_id),
            "primaryHue": 180,
            "opacity": 0,
            "grainStrength": 40,
            "borderWidth": 1,
            "style": "glass",
            "gradientEnabled": true,
            "rotation": 135,
            "gradientType": "linear",
            "gradientHarmony": "none",
            "backgroundOpacity": 25,
        }),
    }
}

fn merge_theme_payload(base: &mut Value, overlay: Value) {
    if let (Some(base_obj), Some(overlay_obj)) = (base.as_object_mut(), overlay.as_object()) {
        for (key, value) in overlay_obj {
            base_obj.insert(key.clone(), value.clone());
        }
    }
}

fn payload_from_scalar_fields(config: &AppConfig) -> Value {
    let mut payload = preset_theme_payload(&config.theme_id);
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("id".to_string(), Value::String(config.theme_id.clone()));
        obj.insert(
            "name".to_string(),
            Value::String(theme_name_from_id(&config.theme_id)),
        );
        obj.insert(
            "primaryHue".to_string(),
            Value::Number(config.theme_primary_hue.into()),
        );
        obj.insert(
            "style".to_string(),
            Value::String(normalize_style_mode(&config.theme_style)),
        );
        obj.insert(
            "gradientEnabled".to_string(),
            Value::Bool(config.theme_gradient_enabled),
        );

        if let Some(v) = config.theme_primary_sat {
            obj.insert("primarySat".to_string(), Value::Number(v.into()));
        }
        if let Some(v) = config.theme_primary_light {
            obj.insert("primaryLight".to_string(), Value::Number(v.into()));
        }
        if let Some(v) = config.theme_gradient_angle {
            obj.insert("rotation".to_string(), Value::Number(v.into()));
        }
        if let Some(v) = &config.theme_gradient_type {
            obj.insert("gradientType".to_string(), Value::String(v.clone()));
        }
        if let Some(v) = &config.theme_gradient_harmony {
            obj.insert("gradientHarmony".to_string(), Value::String(v.clone()));
        }
        if let Some(v) = config.theme_border_width {
            obj.insert("borderWidth".to_string(), Value::Number(v.into()));
        }
        if let Some(v) = config.theme_background_opacity {
            obj.insert("backgroundOpacity".to_string(), Value::Number(v.into()));
        }
    }

    payload
}

fn payload_string(payload: &Value) -> Option<String> {
    payload.as_str().map(|v| v.to_string()).or_else(|| {
        if payload.is_null() {
            None
        } else {
            Some(payload.to_string())
        }
    })
}

fn apply_payload_to_scalar_fields(config: &mut AppConfig, payload: &Value) -> bool {
    let Some(obj) = payload.as_object() else {
        return false;
    };

    let mut changed = false;

    if let Some(v) = obj.get("id").and_then(|v| v.as_str()) {
        if config.theme_id != v {
            config.theme_id = v.to_string();
            changed = true;
        }
    }

    if let Some(v) = obj.get("primaryHue").and_then(|v| v.as_i64()) {
        let v = v as i32;
        if config.theme_primary_hue != v {
            config.theme_primary_hue = v;
            changed = true;
        }
        if config.background_hue != v {
            config.background_hue = v;
            changed = true;
        }
    }

    if let Some(v) = obj.get("style").and_then(|v| v.as_str()) {
        let normalized = normalize_style_mode(v);
        if config.theme_style != normalized {
            config.theme_style = normalized;
            changed = true;
        }
    }

    if let Some(v) = obj.get("gradientEnabled").and_then(|v| v.as_bool()) {
        if config.theme_gradient_enabled != v {
            config.theme_gradient_enabled = v;
            changed = true;
        }
    }

    if obj.get("rotation").is_some() {
        let next = obj
            .get("rotation")
            .and_then(|v| v.as_i64())
            .map(|v| v as i32);
        if config.theme_gradient_angle != next {
            config.theme_gradient_angle = next;
            changed = true;
        }
    }

    if obj.get("gradientType").is_some() {
        let next = payload_string(obj.get("gradientType").unwrap());
        if config.theme_gradient_type != next {
            config.theme_gradient_type = next;
            changed = true;
        }
    }

    if obj.get("gradientHarmony").is_some() {
        let next = payload_string(obj.get("gradientHarmony").unwrap());
        if config.theme_gradient_harmony != next {
            config.theme_gradient_harmony = next;
            changed = true;
        }
    }

    if obj.get("borderWidth").is_some() {
        let next = obj
            .get("borderWidth")
            .and_then(|v| v.as_i64())
            .map(|v| v as i32);
        if config.theme_border_width != next {
            config.theme_border_width = next;
            changed = true;
        }
    }

    if obj.get("backgroundOpacity").is_some() {
        let next = obj
            .get("backgroundOpacity")
            .and_then(|v| v.as_i64())
            .map(|v| v as i32);
        if config.theme_background_opacity != next {
            config.theme_background_opacity = next;
            changed = true;
        }
    }

    if obj.get("primarySat").is_some() {
        let next = obj
            .get("primarySat")
            .and_then(|v| v.as_i64())
            .map(|v| v as i32);
        if config.theme_primary_sat != next {
            config.theme_primary_sat = next;
            changed = true;
        }
    }

    if obj.get("primaryLight").is_some() {
        let next = obj
            .get("primaryLight")
            .and_then(|v| v.as_i64())
            .map(|v| v as i32);
        if config.theme_primary_light != next {
            config.theme_primary_light = next;
            changed = true;
        }
    }

    changed
}

fn build_canonical_theme_payload(config: &AppConfig) -> Value {
    let parsed_payload = config
        .theme_data
        .as_ref()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .filter(|val| val.is_object());

    match parsed_payload {
        Some(existing) => {
            let id_from_payload = existing
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or(config.theme_id.as_str())
                .to_string();

            let mut canonical = preset_theme_payload(&id_from_payload);
            let mut existing = existing;
            remove_device_window_settings(&mut existing);
            merge_theme_payload(&mut canonical, existing);
            normalize_payload_style(&mut canonical);
            canonical
        }
        None => {
            let mut canonical = payload_from_scalar_fields(config);
            normalize_payload_style(&mut canonical);
            canonical
        }
    }
}

pub fn canonical_theme_data_for_theme_id(theme_id: &str) -> String {
    serde_json::to_string(&preset_theme_payload(theme_id)).unwrap_or_else(|_| {
        AppConfig::default()
            .theme_data
            .unwrap_or_else(|| "{}".to_string())
    })
}

/// Normalize theme config to ensure canonical blob + mirrored scalar fields stay in sync.
pub fn normalize_theme_config_state() -> Result<(), anyhow::Error> {
    let mut config = get_app_config()?;
    let canonical_payload = build_canonical_theme_payload(&config);
    let canonical_string = serde_json::to_string(&canonical_payload)
        .map_err(|e| anyhow::anyhow!("Failed to serialize canonical theme payload: {}", e))?;

    let mut changed = false;

    if config.theme_data.as_deref() != Some(canonical_string.as_str()) {
        config.theme_data = Some(canonical_string);
        changed = true;
    }

    if apply_payload_to_scalar_fields(&mut config, &canonical_payload) {
        changed = true;
    }

    if changed {
        log::info!("Normalized canonical theme configuration state");
        update_app_config(&config)?;
    }

    Ok(())
}

fn normalize_memory_config(config: &mut AppConfig) -> bool {
    let system_ram_mb = piston_lib::utils::hardware::get_total_memory_mb() as i32;
    let next_min_memory = crate::utils::memory_policy::DEFAULT_MIN_MEMORY_MB;
    let next_max_memory = if config.default_max_memory > 0 {
        config.default_max_memory
    } else {
        crate::utils::memory_policy::dynamic_preferred_max_memory_mb(system_ram_mb)
    };
    let changed = config.default_min_memory != next_min_memory
        || config.default_max_memory != next_max_memory;

    if changed {
        config.default_min_memory = next_min_memory;
        config.default_max_memory = next_max_memory;
    }

    changed
}

fn normalize_artifact_cache_config(config: &mut AppConfig) -> bool {
    let next = crate::utils::storage::normalize_artifact_cache_limit_bytes(
        config.artifact_cache_max_bytes,
    );
    let changed = config.artifact_cache_max_bytes != next;
    if changed {
        config.artifact_cache_max_bytes = next;
    }
    changed
}

/// Normalize memory defaults without capping the saved preferred max.
pub fn normalize_memory_config_state() -> Result<(), anyhow::Error> {
    let mut config = get_app_config()?;
    let config_changed = normalize_memory_config(&mut config);
    let artifact_cache_changed = normalize_artifact_cache_config(&mut config);
    if config_changed || artifact_cache_changed {
        if config_changed {
            log::info!("Normalized app memory defaults");
        }
        if artifact_cache_changed {
            log::info!("Normalized artifact cache config");
        }
        update_app_config(&config)?;
    }

    Ok(())
}

/// Initialize the config database
///
/// Ensures the default config row exists.
/// Migrations are run automatically by the connection pool.
///
/// # Errors
///
/// Returns error if database cannot be accessed or insert fails
pub fn init_config_db() -> Result<(), anyhow::Error> {
    use crate::schema::config::app_config::dsl::*;

    let mut conn = get_config_conn()?;

    // Check if config row exists
    let count: i64 = app_config.filter(id.eq(1)).count().get_result(&mut conn)?;

    if count == 0 {
        // Insert default config
        let mut default_config = AppConfig::default();
        let system_ram_mb = piston_lib::utils::hardware::get_total_memory_mb() as i32;
        default_config.default_min_memory = crate::utils::memory_policy::DEFAULT_MIN_MEMORY_MB;
        default_config.default_max_memory =
            crate::utils::memory_policy::dynamic_preferred_max_memory_mb(system_ram_mb);
        normalize_memory_config(&mut default_config);
        normalize_artifact_cache_config(&mut default_config);
        diesel::insert_into(app_config)
            .values(&default_config)
            .execute(&mut conn)?;
        log::info!("Created default configuration");
    }

    Ok(())
}

/// Get the current application configuration
///
/// # Errors
///
/// Returns error if database cannot be accessed or config row doesn't exist
pub fn get_app_config() -> Result<AppConfig, anyhow::Error> {
    use crate::schema::config::app_config::dsl::*;

    let mut conn = get_config_conn()?;

    app_config
        .filter(id.eq(1))
        .first::<AppConfig>(&mut conn)
        .map_err(|e| anyhow::anyhow!("Config row not found: {}", e))
}

/// Update application configuration
///
/// # Errors
///
/// Returns error if database cannot be accessed or update fails
pub fn update_app_config(config: &AppConfig) -> Result<(), anyhow::Error> {
    use crate::schema::config::app_config::dsl::*;

    validate_manual_mod_dependency_policy(&config.manual_mod_dependency_policy)
        .map_err(anyhow::Error::msg)?;
    let mut conn = get_config_conn()?;

    let previous: Option<String> = app_config
        .filter(id.eq(1))
        .select(active_account_uuid)
        .first(&mut conn)?;
    if previous != config.active_account_uuid {
        crate::servers::retire_account_scope();
    }
    diesel::update(app_config.filter(id.eq(1)))
        .set(config)
        .execute(&mut conn)?;

    Ok(())
}

fn remove_device_window_settings(payload: &mut Value) -> bool {
    let Some(theme) = payload.as_object_mut() else {
        return false;
    };
    let mut removed = false;
    for key in [
        "windowEffect",
        "windowEffectStrength",
        "window_effect",
        "window_effect_strength",
        "theme_window_effect",
        "theme_window_effect_strength",
    ] {
        removed |= theme.remove(key).is_some();
    }
    removed
}

pub(crate) fn theme_data_for_account(raw: &str) -> String {
    if let Ok(mut payload) = serde_json::from_str(raw) {
        if remove_device_window_settings(&mut payload) {
            return payload.to_string();
        }
    }
    raw.to_owned()
}

/// Helper to sync theme-related config changes to the active account's profile
fn sync_theme_to_account(
    field: &str,
    value: &serde_json::Value,
    account_uuid: &str,
) -> Result<(), String> {
    use crate::schema::account::dsl::*;

    // Normalize UUID
    let account_uuid = account_uuid.replace("-", "");

    // Only sync theme fields that are persisted on the account model
    let is_theme_field = matches!(
        field,
        "theme_id" | "theme_data" | "theme_background_opacity"
    );

    if !is_theme_field {
        return Ok(());
    }

    let mut conn = get_vesta_conn().map_err(|e| e.to_string())?;

    match field {
        "theme_id" => {
            diesel::update(account.filter(uuid.eq(account_uuid)))
                .set(theme_id.eq(value.as_str().unwrap_or("vesta")))
                .execute(&mut conn)
                .map_err(|e| e.to_string())?;
        }
        "theme_data" => {
            diesel::update(account.filter(uuid.eq(account_uuid)))
                .set(theme_data.eq(value.as_str().map(theme_data_for_account)))
                .execute(&mut conn)
                .map_err(|e| e.to_string())?;
        }
        "theme_background_opacity" => {
            diesel::update(account.filter(uuid.eq(account_uuid)))
                .set(theme_background_opacity.eq(value.as_i64().map(|v| v as i32)))
                .execute(&mut conn)
                .map_err(|e| e.to_string())?;
        }
        _ => {}
    }

    Ok(())
}

// ==================== Tauri Commands ====================

/// Tauri command to get the current configuration
#[tauri::command]
pub fn get_config() -> Result<AppConfig, String> {
    log::info!("Tauri command: get_config called");
    let cfg = get_app_config().map_err(|e| e.to_string())?;
    log::info!(
        "Tauri command: get_config returning config id={}, theme_id={}",
        cfg.id,
        cfg.theme_id
    );
    Ok(cfg)
}

/// Tauri command to update the configuration
#[tauri::command]
pub fn set_config(config: AppConfig) -> Result<(), String> {
    log::info!(
        "Tauri command: set_config called, id={}, theme_id={}",
        config.id,
        config.theme_id
    );
    let mut normalized_config = config;
    normalize_memory_config(&mut normalized_config);
    normalize_artifact_cache_config(&mut normalized_config);
    update_app_config(&normalized_config).map_err(|e| e.to_string())
}

fn config_field_value(config: &AppConfig, field: &str) -> serde_json::Value {
    serde_json::to_value(config)
        .ok()
        .and_then(|value| value.as_object().and_then(|obj| obj.get(field).cloned()))
        .unwrap_or(serde_json::Value::Null)
}

/// Tauri command to update a specific config field
///
/// This uses serde_json to dynamically update any field in the config struct.
/// No need to add match arms when adding new fields!
#[tauri::command]
pub fn update_config_field(
    app_handle: tauri::AppHandle,
    field: String,
    value: serde_json::Value,
) -> Result<(), String> {
    validate_config_field(&field, &value)?;
    let config = get_app_config().map_err(|e| e.to_string())?;

    // Convert config to serde_json::Value for manipulation
    let mut config_value =
        serde_json::to_value(&config).map_err(|e| format!("Failed to serialize config: {}", e))?;

    // Update the specific field
    if let Some(config_obj) = config_value.as_object_mut() {
        if config_obj.contains_key(&field) {
            config_obj.insert(field.clone(), value.clone());
        } else {
            return Err(format!("Unknown config field: {}", field));
        }
    } else {
        return Err("Config is not an object".to_string());
    }

    // Convert back to AppConfig
    let mut updated_config: AppConfig = serde_json::from_value(config_value)
        .map_err(|e| format!("Failed to deserialize config: {}", e))?;
    normalize_memory_config(&mut updated_config);
    normalize_artifact_cache_config(&mut updated_config);

    log::info!("Updating config field '{}' via Tauri command", field);
    update_app_config(&updated_config).map_err(|e| e.to_string())?;
    let emitted_value = config_field_value(&updated_config, &field);

    // If an account is active, sync theme changes to its profile
    if let Some(ref account_uuid) = updated_config.active_account_uuid {
        let _ = sync_theme_to_account(&field, &emitted_value, account_uuid);
    }

    // Emit event to all windows so they can update their state
    let event_payload = serde_json::json!({
        "field": field,
        "value": emitted_value,
    });

    // Notify of config update
    let _ = app_handle.emit("config-updated", event_payload);

    Ok(())
}

/// Tauri command to update multiple config fields at once
#[tauri::command]
pub fn update_config_fields(
    app_handle: tauri::AppHandle,
    updates: std::collections::HashMap<String, serde_json::Value>,
) -> Result<(), String> {
    for (field, value) in &updates {
        validate_config_field(field, value)?;
    }
    let config = get_app_config().map_err(|e| e.to_string())?;

    // Convert config to serde_json::Value for manipulation
    let mut config_value =
        serde_json::to_value(&config).map_err(|e| format!("Failed to serialize config: {}", e))?;

    // Update the fields
    if let Some(config_obj) = config_value.as_object_mut() {
        for (field, value) in &updates {
            if config_obj.contains_key(field) {
                config_obj.insert(field.clone(), value.clone());
            } else {
                return Err(format!("Unknown config field: {}", field));
            }
        }
    } else {
        return Err("Config is not an object".to_string());
    }

    // Convert back to AppConfig
    let mut updated_config: AppConfig = serde_json::from_value(config_value)
        .map_err(|e| format!("Failed to deserialize config: {}", e))?;
    normalize_memory_config(&mut updated_config);
    normalize_artifact_cache_config(&mut updated_config);

    log::info!("Updating {} config fields via Tauri command", updates.len());
    update_app_config(&updated_config).map_err(|e| e.to_string())?;

    // If an account is active, sync theme changes to its profile
    if let Some(ref account_uuid) = updated_config.active_account_uuid {
        for field in updates.keys() {
            let emitted_value = config_field_value(&updated_config, field);
            let _ = sync_theme_to_account(field, &emitted_value, account_uuid);
        }
    }

    // Emit events for each updated field
    for (field, _value) in updates {
        let emitted_value = config_field_value(&updated_config, &field);
        let event_payload = serde_json::json!({
            "field": field,
            "value": emitted_value,
        });
        let _ = app_handle.emit("config-updated", event_payload);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use diesel::connection::SimpleConnection;
    use diesel_migrations::MigrationHarness;

    fn database() -> SqliteConnection {
        let mut conn = SqliteConnection::establish(":memory:").unwrap();
        conn.run_pending_migrations(crate::utils::db::CONFIG_MIGRATIONS)
            .unwrap();
        conn
    }

    #[test]
    fn fresh_config_and_diesel_roundtrip_preserve_independent_policy() {
        let mut conn = database();
        let fresh = app_config::table
            .find(1)
            .first::<AppConfig>(&mut conn)
            .unwrap();
        assert_eq!(fresh.manual_mod_dependency_policy, "ask");
        let mut saved = AppConfig::default();
        saved.manual_mod_dependency_policy = "always".into();
        saved.auto_install_dependencies = false;
        saved.default_sandbox_extra_paths = "[\"/example\"]".into();
        diesel::update(app_config::table.find(1))
            .set(&saved)
            .execute(&mut conn)
            .unwrap();
        let loaded = app_config::table
            .find(1)
            .first::<AppConfig>(&mut conn)
            .unwrap();
        assert_eq!(loaded.manual_mod_dependency_policy, "always");
        assert!(!loaded.auto_install_dependencies);
        assert_eq!(
            loaded.default_sandbox_extra_paths,
            saved.default_sandbox_extra_paths
        );
        let mut json = serde_json::to_value(&loaded).unwrap();
        json.as_object_mut()
            .unwrap()
            .remove("manual_mod_dependency_policy");
        assert_eq!(
            serde_json::from_value::<AppConfig>(json)
                .unwrap()
                .manual_mod_dependency_policy,
            "ask"
        );
    }

    #[test]
    fn window_effect_strength_defaults_round_trips_and_is_checked() {
        let mut conn = database();
        let fresh = app_config::table
            .find(1)
            .first::<AppConfig>(&mut conn)
            .unwrap();
        assert_eq!(fresh.theme_window_effect_strength, 50);
        conn.batch_execute(
            "UPDATE app_config SET theme_window_effect = 'mica', theme_window_effect_strength = 80",
        )
        .unwrap();
        conn.batch_execute(include_str!(
            "../../../migrations/config/2026-12-01-000000_window_effect_strength/down.sql"
        ))
        .unwrap();
        conn.batch_execute(include_str!(
            "../../../migrations/config/2026-12-01-000000_window_effect_strength/up.sql"
        ))
        .unwrap();
        let loaded = app_config::table
            .find(1)
            .first::<AppConfig>(&mut conn)
            .unwrap();
        // The effect itself survives; the strength starts again from the original look.
        assert_eq!(loaded.theme_window_effect.as_deref(), Some("mica"));
        assert_eq!(loaded.theme_window_effect_strength, 50);
        assert!(conn
            .batch_execute("UPDATE app_config SET theme_window_effect_strength = 101")
            .is_err());
        for bad in [
            serde_json::json!(-1),
            serde_json::json!(101),
            serde_json::json!("50"),
        ] {
            assert!(validate_config_field("theme_window_effect_strength", &bad).is_err());
        }
        assert!(
            validate_config_field("theme_window_effect_strength", &serde_json::json!(75)).is_ok()
        );
    }

    #[test]
    fn motion_style_migration_defaults_and_preserves_other_settings() {
        let mut conn = database();
        let fresh = app_config::table
            .find(1)
            .first::<AppConfig>(&mut conn)
            .unwrap();
        assert_eq!(fresh.motion_style, "theme");
        conn.batch_execute("UPDATE app_config SET reduced_motion = 1")
            .unwrap();
        conn.batch_execute(include_str!(
            "../../../migrations/config/2026-12-03-000000_motion_style/down.sql"
        ))
        .unwrap();
        conn.batch_execute(include_str!(
            "../../../migrations/config/2026-12-03-000000_motion_style/up.sql"
        ))
        .unwrap();
        let mut loaded = app_config::table
            .find(1)
            .first::<AppConfig>(&mut conn)
            .unwrap();
        assert_eq!(loaded.motion_style, "theme");
        assert!(loaded.reduced_motion);

        for style in ["classic", "brisk", "drift", "spring", "theme"] {
            assert!(validate_config_field("motion_style", &serde_json::json!(style)).is_ok());
            loaded.motion_style = style.into();
            diesel::update(app_config::table.find(1))
                .set(&loaded)
                .execute(&mut conn)
                .unwrap();
            assert_eq!(
                app_config::table
                    .find(1)
                    .first::<AppConfig>(&mut conn)
                    .unwrap()
                    .motion_style,
                style
            );
        }
        conn.batch_execute("UPDATE app_config SET motion_style = 'future'")
            .unwrap();
        assert_eq!(
            app_config::table
                .find(1)
                .first::<AppConfig>(&mut conn)
                .unwrap()
                .motion_style,
            "theme"
        );
        assert!(validate_config_field("motion_style", &serde_json::json!("future")).is_err());

        let mut json = serde_json::to_value(&loaded).unwrap();
        json["motion_style"] = serde_json::json!("future");
        assert_eq!(
            serde_json::from_value::<AppConfig>(json.clone())
                .unwrap()
                .motion_style,
            "theme"
        );
        json.as_object_mut().unwrap().remove("motion_style");
        assert_eq!(
            serde_json::from_value::<AppConfig>(json)
                .unwrap()
                .motion_style,
            "theme"
        );
    }

    #[test]
    fn policy_migration_roundtrip_preserves_other_settings() {
        let mut conn = database();
        conn.batch_execute("UPDATE app_config SET auto_install_dependencies = 0, manual_mod_dependency_policy = 'never'").unwrap();
        conn.batch_execute(include_str!(
            "../../../migrations/config/2026-10-12-000000_manual_mod_dependency_policy/down.sql"
        ))
        .unwrap();
        conn.batch_execute(include_str!(
            "../../../migrations/config/2026-10-12-000000_manual_mod_dependency_policy/up.sql"
        ))
        .unwrap();
        let loaded = app_config::table
            .find(1)
            .first::<AppConfig>(&mut conn)
            .unwrap();
        assert_eq!(loaded.manual_mod_dependency_policy, "ask");
        assert!(!loaded.auto_install_dependencies);
    }

    #[test]
    fn policy_rejects_invalid_values_in_rust_and_sql() {
        for value in [
            serde_json::json!("sometimes"),
            serde_json::json!(true),
            serde_json::Value::Null,
            serde_json::json!("ASK"),
        ] {
            assert!(validate_config_field("manual_mod_dependency_policy", &value).is_err());
        }
        for value in ["ask", "always", "never"] {
            assert!(validate_config_field(
                "manual_mod_dependency_policy",
                &serde_json::json!(value)
            )
            .is_ok());
        }
        let mut conn = database();
        assert!(conn
            .batch_execute("UPDATE app_config SET manual_mod_dependency_policy = 'invalid'")
            .is_err());
    }
}
