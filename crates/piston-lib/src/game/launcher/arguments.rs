/// Argument builder for Minecraft launcher
use crate::game::installer::types::OsType;
use crate::game::launcher::types::{LaunchSpec, LaunchTarget};
use crate::game::launcher::unified_manifest::UnifiedManifest;
use crate::game::launcher::version_parser::{Argument, ArgumentValue};
use dunce::canonicalize;
use std::collections::HashMap;
use std::path::Path;

/// Build JVM arguments for launching the game
pub fn build_jvm_arguments(
    spec: &LaunchSpec,
    manifest: &UnifiedManifest,
    natives_dir: &Path,
    classpath: &str,
    os: OsType,
) -> Vec<String> {
    let mut args = Vec::new();

    // 1. Handle Memory Arguments
    let has_ms = spec.jvm_args.iter().any(|a| a.starts_with("-Xms"));
    let has_mx = spec.jvm_args.iter().any(|a| a.starts_with("-Xmx"));

    if !has_ms {
        let min = spec.min_memory.unwrap_or(2048);
        args.push(format!("-Xms{}M", min));
    }

    if !has_mx {
        let max = spec.max_memory.unwrap_or(4096);
        args.push(format!("-Xmx{}M", max));
    }

    // 2. Add Default G1GC settings if not present
    let has_gc = spec.jvm_args.iter().any(|a| a.contains("GC"));
    if !has_gc {
        args.extend(vec![
            "-XX:+UseG1GC".to_string(),
            "-XX:+UnlockExperimentalVMOptions".to_string(),
            "-XX:G1NewSizePercent=20".to_string(),
            "-XX:G1ReservePercent=20".to_string(),
            "-XX:G1ReservePercent=20".to_string(),
            "-XX:MaxGCPauseMillis=50".to_string(),
            "-XX:G1HeapRegionSize=32M".to_string(),
        ]);
    }

    // Add -XstartOnFirstThread on macOS (required by LWJGL 3 / GLFW).
    // LWJGL 2 has its own Cocoa event loop and does NOT need this flag.
    // In fact, on some macOS + JVM combos, adding it to LWJGL 2 causes the
    // display to be created but the window to remain invisible (audio plays
    // but no visible window).
    //
    // Detection: LWJGL 3 uses group `org.lwjgl` (e.g. `org.lwjgl:lwjgl:3.3.1`)
    // while LWJGL 2 uses `org.lwjgl.lwjgl` (e.g. `org.lwjgl.lwjgl:lwjgl:2.9.4`).
    // Any library starting with `org.lwjgl:lwjgl` indicates LWJGL 3 is in use.
    let is_macos = matches!(os, OsType::MacOS | OsType::MacOSArm64);
    if is_macos {
        let has_lwjgl3 = manifest
            .libraries
            .iter()
            .any(|lib| lib.name.starts_with("org.lwjgl:lwjgl"));
        let has_start_on_first = spec.jvm_args.iter().any(|a| a == "-XstartOnFirstThread");
        if has_lwjgl3 && !has_start_on_first {
            args.push("-XstartOnFirstThread".to_string());
        }
    }

    // 3. Add Custom JVM args
    for arg in &spec.jvm_args {
        // Skip memory flags we already handled via spec.min/max (if they were somehow passed in both)
        // Though the logic above already avoids duplicates if they were in spec.jvm_args
        args.push(arg.clone());
    }

    // Collect manifest JVM arguments first to check for duplicates
    let mut manifest_args = Vec::new();
    let variables = build_jvm_variables(spec, manifest, natives_dir, classpath, os);

    for arg in &manifest.jvm_arguments {
        // Use special processing for JVM args to avoid splitting quoted strings with spaces
        let parts = process_jvm_argument(arg, &variables, os, spec);
        for p in parts {
            if p.trim().is_empty() {
                continue;
            }
            manifest_args.push(p);
        }
    }

    // Check if manifest already defines these properties
    let has_natives_path = manifest_args
        .iter()
        .any(|arg| arg.starts_with("-Djava.library.path="));
    let has_launcher_brand = manifest_args
        .iter()
        .any(|arg| arg.starts_with("-Dminecraft.launcher.brand="));
    let has_launcher_version = manifest_args
        .iter()
        .any(|arg| arg.starts_with("-Dminecraft.launcher.version="));

    // Add natives library path only if not in manifest (Forge/Fabric include it)
    if !has_natives_path {
        let natives_arg = canonicalize(natives_dir)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| natives_dir.to_string_lossy().to_string());
        args.push(format!("-Djava.library.path={}", natives_arg));
    }

    // Add launcher brand and version only if not in manifest
    if !has_launcher_brand {
        args.push("-Dminecraft.launcher.brand=VestaLauncher".to_string());
    }
    if !has_launcher_version {
        args.push("-Dminecraft.launcher.version=1.0.0".to_string());
    }

    // Add manifest arguments
    args.extend(manifest_args);

    // 4. Add Logging Arguments
    if let Some(logging) = &manifest.logging {
        if let Some(client) = &logging.client {
            // Find the logging config file in assets
            let config_path = spec.assets_dir().join("log_configs").join(&client.file.id);

            if config_path.exists() {
                let log_config_arg = client
                    .argument
                    .replace("${path}", &config_path.to_string_lossy());
                args.push(log_config_arg);
            }
        }
    }

    // For legacy versions (like 1.0) that don't have JVM args in manifest, add classpath manually
    let has_classpath = args
        .iter()
        .any(|arg| arg == "-cp" || arg.starts_with("-cp=") || arg.starts_with("-classpath"));
    if !has_classpath && manifest.jvm_arguments.is_empty() {
        args.push("-cp".to_string());
        args.push(classpath.to_string());
    }

    args
}

/// Build game arguments for launching the game
pub fn build_game_arguments(
    spec: &LaunchSpec,
    manifest: &UnifiedManifest,
    os: OsType,
) -> Vec<String> {
    let mut args = Vec::new();

    let variables = build_game_variables(spec, manifest);

    // Handle modern arguments format
    for arg in &manifest.game_arguments {
        let parts = process_argument(arg, &variables, os, spec);
        for p in parts {
            if p.trim().is_empty() {
                // ignore empty game-argument tokens that might come from optional quick-play params
                continue;
            }
            args.push(p);
        }
    }

    // Add custom game args, ignoring any empty strings
    args.extend(
        spec.game_args
            .clone()
            .into_iter()
            .filter(|s| !s.trim().is_empty()),
    );

    args
}

/// Process a JVM argument (simple or conditional) - DOES NOT SPLIT ON WHITESPACE
fn process_jvm_argument(
    arg: &Argument,
    variables: &HashMap<String, String>,
    os: OsType,
    spec: &LaunchSpec,
) -> Vec<String> {
    match arg {
        Argument::Simple(s) => {
            if contains_empty_placeholder(s, variables) {
                return Vec::new();
            }
            // For JVM args, we substitute but DO NOT split.
            // This preserves arguments like "-DFabricMcEmu= net.minecraft.client.main.Main " as a single token.
            vec![substitute_variables(s, variables)]
        }
        Argument::Conditional { rules, value } => {
            if evaluate_rules(rules, os, spec) {
                match value {
                    ArgumentValue::Single(s) => {
                        if contains_empty_placeholder(s, variables) {
                            return Vec::new();
                        }
                        vec![substitute_variables(s, variables)]
                    }
                    ArgumentValue::Multiple(vec) => {
                        let mut out: Vec<String> = Vec::new();
                        for part in vec.iter() {
                            if contains_empty_placeholder(part, variables) {
                                return Vec::new();
                            }
                            // For multiple values, we treat each as a separate arg, but don't split within them
                            out.push(substitute_variables(part, variables));
                        }
                        out
                    }
                }
            } else {
                Vec::new()
            }
        }
    }
}

/// Process an argument (simple or conditional)
fn process_argument(
    arg: &Argument,
    variables: &HashMap<String, String>,
    os: OsType,
    spec: &LaunchSpec,
) -> Vec<String> {
    match arg {
        Argument::Simple(s) => {
            // If the incoming string contains any placeholders that would
            // resolve to empty/missing values we should drop the entire
            // token to avoid orphan flags. Otherwise, substitute and
            // split into tokens (handles multi-token strings like "--flag val").
            if contains_empty_placeholder(s, variables) {
                return Vec::new();
            }

            let res = substitute_variables(s, variables);
            if should_split_substituted_argument(s) {
                split_preserving_quotes(&res)
            } else if res.trim().is_empty() {
                Vec::new()
            } else {
                vec![res]
            }
        }
        Argument::Conditional { rules, value } => {
            // Check if rules match
            if evaluate_rules(rules, os, spec) {
                match value {
                    ArgumentValue::Single(s) => {
                        if contains_empty_placeholder(s, variables) {
                            return Vec::new();
                        }

                        let res = substitute_variables(s, variables);
                        if should_split_substituted_argument(s) {
                            split_preserving_quotes(&res)
                        } else if res.trim().is_empty() {
                            Vec::new()
                        } else {
                            vec![res]
                        }
                    }
                    ArgumentValue::Multiple(vec) => {
                        // Substitute all parts and if any part results in an empty string
                        // then skip the entire multi-part group. This avoids leaving lone
                        // flags (e.g. "--quickplay") when their value is empty.
                        let mut out: Vec<String> = Vec::new();

                        for part in vec.iter() {
                            if contains_empty_placeholder(part, variables) {
                                return Vec::new();
                            }

                            let substituted = substitute_variables(part, variables);
                            let mut toks = if should_split_substituted_argument(part) {
                                split_preserving_quotes(&substituted)
                            } else if substituted.trim().is_empty() {
                                Vec::new()
                            } else {
                                vec![substituted]
                            };
                            out.append(&mut toks);
                        }

                        out
                    }
                }
            } else {
                Vec::new()
            }
        }
    }
}

/// Whether a template argument should be split into multiple argv tokens
/// after substitution. We split only when the template itself contains
/// unquoted whitespace (e.g. "--flag ${value}"), not when whitespace is
/// introduced by substituted values (e.g. "${game_directory}").
fn should_split_substituted_argument(template: &str) -> bool {
    let mut in_double = false;
    let mut in_single = false;

    for c in template.chars() {
        match c {
            '"' if !in_single => in_double = !in_double,
            '\'' if !in_double => in_single = !in_single,
            c if c.is_whitespace() && !in_double && !in_single => return true,
            _ => {}
        }
    }

    false
}

/// Evaluate rules to determine if they match
fn evaluate_rules(
    rules: &[crate::game::launcher::version_parser::Rule],
    os: OsType,
    spec: &LaunchSpec,
) -> bool {
    use crate::game::launcher::version_parser::RuleAction;

    let mut allow = false;

    use regex::Regex;

    for rule in rules {
        // Start assuming the rule could match; fail fast when any constraint fails
        let mut matches = true;

        if let Some(ref os_rule) = rule.os {
            // OS name
            if let Some(ref os_name) = os_rule.name {
                if !os.matches_rule_os_name(os_name) {
                    matches = false;
                }
            }

            // OS arch
            if matches {
                if let Some(ref arch) = os_rule.arch {
                    let host_arch = os.rust_arch_str();
                    let normalized_arch = match arch.as_str() {
                        "x64" | "amd64" => "x86_64",
                        "x86" => "x86",
                        "arm64" => "aarch64",
                        _ => arch,
                    };

                    if normalized_arch != host_arch {
                        matches = false;
                    }
                }
            }

            // OS version (regex). If provided, try to match against the host OS
            // version string. We don't have a rich OS version API, so use sysinfo
            // to get a platform version string if available.
            if matches {
                if let Some(ref version_expr) = os_rule.version {
                    // Treat version_expr as a regex
                    if let Ok(re) = Regex::new(version_expr) {
                        let host_version = sysinfo::System::long_os_version().unwrap_or_default();

                        if !re.is_match(&host_version) {
                            matches = false;
                        }
                    } else {
                        // If regex fails to compile, be conservative and do not match
                        matches = false;
                    }
                }
            }
        }

        // Feature checks (e.g., is_demo_user, has_custom_resolution)
        if matches {
            if let Some(features) = &rule.features {
                for (k, v) in features {
                    // Mirrored and previously installed manifests can serialize
                    // an unset feature as null. Only booleans constrain a rule.
                    let Some(required) = *v else { continue };
                    let satisfied = match k.as_str() {
                        "is_demo_user" => {
                            // Demo user detection: match launcher defaults.
                            // Offline users with token "offline" are NOT demo users.
                            let is_demo = (spec.username == "Player"
                                || spec.uuid == "00000000-0000-0000-0000-000000000000"
                                || spec.access_token == "0")
                                && spec.access_token != "offline";
                            is_demo == required
                        }
                        "has_custom_resolution" => {
                            let has_res =
                                spec.window_width.is_some() && spec.window_height.is_some();
                            has_res == required
                        }
                        "has_quick_play_support" | "has_quick_plays_support" => {
                            super::targets::supports_quick_play(&spec.version_id, spec.modloader)
                                == required
                        }
                        "is_quick_play_singleplayer" => {
                            matches!(spec.target, LaunchTarget::World { .. }) == required
                        }
                        "is_quick_play_multiplayer" => {
                            matches!(spec.target, LaunchTarget::Server { .. }) == required
                        }
                        "is_quick_play_realms" => {
                            matches!(spec.target, LaunchTarget::Realm { .. }) == required
                        }
                        _ => !required,
                    };

                    if !satisfied {
                        matches = false;
                        break;
                    }
                }
            }
        }

        if matches {
            match rule.action {
                RuleAction::Allow => allow = true,
                RuleAction::Disallow => allow = false,
            }
        }
    }

    allow
}

/// Substitute variables in a string
pub fn substitute_variables(text: &str, variables: &HashMap<String, String>) -> String {
    let mut result = text.to_string();

    for (key, value) in variables {
        let placeholder = format!("${{{}}}", key);
        result = result.replace(&placeholder, value);
    }

    // Modern Forge (1.13+) ModLauncher can be over-aggressive when scanning the library directory.
    // Since we use a shared global libraries folder, it may find "extra" JARs (like slim/srg variants)
    // that exist in the same version folder but are not part of the current manifest.
    //
    // We prepend common variant patterns and the vanilla game JAR to the ignoreList to prevent
    // ModLauncher from attempting to load them as modules, which would cause package collisions.
    // This is done after variable substitution to ensure we can use dynamic values if needed.
    if result.contains("-DignoreList=") {
        let mc_version_jar = variables
            .get("mc_version_name")
            .map(|v| format!("{}.jar", v))
            .unwrap_or_else(|| "vanilla.jar".to_string());

        // Prepend common problematic patterns. ModLauncher treats these as prefixes.
        let patterns = format!(
            "-DignoreList=client-srg,client-slim,client-extra,extra,slim,srg,{},",
            mc_version_jar
        );
        result = result.replace("-DignoreList=", &patterns);
    }

    result
}

/// Quick helper: return true when the provided `text` contains a placeholder
/// (e.g. ${foo}) that is either missing from `variables` or maps to an empty string.
fn contains_empty_placeholder(text: &str, variables: &HashMap<String, String>) -> bool {
    let mut idx = 0usize;
    while let Some(start) = text[idx..].find("${") {
        let abs = idx + start + 2; // position after '${'
        if let Some(end_rel) = text[abs..].find('}') {
            let end = abs + end_rel;
            let key = &text[abs..end];
            match variables.get(key) {
                Some(v) => {
                    if v.trim().is_empty() {
                        return true;
                    }
                }
                None => return true,
            }
            idx = end + 1;
        } else {
            // No closing brace — treat it as a bad/missing placeholder
            return true;
        }
    }

    false
}

/// Splits a string into whitespace-separated tokens while respecting
/// single and double quotes. Quotes are removed from returned tokens.
pub(crate) fn split_preserving_quotes(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut buf = String::new();
    let chars = s.chars().peekable();
    let mut in_double = false;
    let mut in_single = false;

    for c in chars {
        match c {
            '"' if !in_single => {
                in_double = !in_double;
            }
            '\'' if !in_double => {
                in_single = !in_single;
            }
            c if c.is_whitespace() && !in_double && !in_single => {
                if !buf.is_empty() {
                    out.push(buf.clone());
                    buf.clear();
                }
            }
            c => buf.push(c),
        }
    }

    if !buf.is_empty() {
        out.push(buf);
    }

    out
}

/// Build JVM variable map
fn build_jvm_variables(
    spec: &LaunchSpec,
    manifest: &UnifiedManifest,
    natives_dir: &Path,
    classpath: &str,
    os: OsType,
) -> HashMap<String, String> {
    let mut vars = HashMap::new();

    // Prefer canonicalized paths so the variables are consistent across
    // platforms and avoid non-normalized paths (like "C:/../" or short/UNC forms).
    let natives_canon = canonicalize(natives_dir)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| natives_dir.to_string_lossy().to_string());
    vars.insert("natives_directory".to_string(), natives_canon);
    vars.insert("launcher_name".to_string(), "VestaLauncher".to_string());
    vars.insert("launcher_version".to_string(), "1.0.0".to_string());
    vars.insert("classpath".to_string(), classpath.to_string());
    let lib_dir = spec.libraries_dir();
    let lib_canon = canonicalize(&lib_dir)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| lib_dir.to_string_lossy().to_string());
    vars.insert("library_directory".to_string(), lib_canon);
    vars.insert(
        "classpath_separator".to_string(),
        os.classpath_separator().to_string(),
    );
    vars.insert("arch".to_string(), os.arch().as_str().to_string());
    vars.insert("version_name".to_string(), manifest.id.clone());
    vars.insert("mc_version_name".to_string(), spec.version_id.clone());

    vars
}

/// Build game variable map
fn build_game_variables(spec: &LaunchSpec, manifest: &UnifiedManifest) -> HashMap<String, String> {
    let mut vars = HashMap::new();
    if super::targets::supports_quick_play(&spec.version_id, spec.modloader) {
        vars.insert(
            "quickPlayPath".into(),
            spec.game_dir
                .join(".vesta/quickplay.json")
                .to_string_lossy()
                .into_owned(),
        );
    }
    match &spec.target {
        LaunchTarget::World { folder } => {
            vars.insert("quickPlaySingleplayer".into(), folder.clone());
        }
        LaunchTarget::Server { host, port } => {
            vars.insert(
                "quickPlayMultiplayer".into(),
                super::targets::server_address(host, *port).unwrap_or_default(),
            );
        }
        LaunchTarget::Realm { id } => {
            vars.insert("quickPlayRealms".into(), id.clone());
        }
        LaunchTarget::None => {}
    }

    // Player info (support multiple common placeholders for compatibility)
    vars.insert("auth_player_name".to_string(), spec.username.clone());
    vars.insert("player_name".to_string(), spec.username.clone());
    vars.insert("auth_uuid".to_string(), spec.uuid.clone());
    vars.insert("uuid".to_string(), spec.uuid.clone());
    vars.insert("auth_access_token".to_string(), spec.access_token.clone());
    vars.insert("accessToken".to_string(), spec.access_token.clone());

    // auth_session should be "-" for offline mode (access_token == "0"), else same as token
    if spec.access_token == "0" {
        vars.insert("auth_session".to_string(), "-".to_string());
    } else {
        vars.insert("auth_session".to_string(), spec.access_token.clone());
    }

    vars.insert("user_type".to_string(), spec.user_type.clone());

    // Client ID (used in 1.19+)
    vars.insert("clientid".to_string(), spec.client_id.clone());
    vars.insert("client_id".to_string(), spec.client_id.clone());

    // XUID (used in 1.19+ for MSA accounts)
    vars.insert(
        "auth_xuid".to_string(),
        spec.xuid.clone().unwrap_or_else(|| "0".to_string()),
    );

    // Version info
    vars.insert("version_name".to_string(), manifest.id.clone());
    vars.insert(
        "version_type".to_string(),
        manifest
            .version_type
            .clone()
            .unwrap_or_else(|| "release".to_string()),
    );

    // Directories
    let game_dir = spec.game_dir.clone();
    let game_canon = canonicalize(&game_dir)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| game_dir.to_string_lossy().to_string());
    vars.insert("game_directory".to_string(), game_canon);
    let assets_dir = spec.assets_dir();
    let assets_canon = canonicalize(&assets_dir)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| assets_dir.to_string_lossy().to_string());
    vars.insert("assets_root".to_string(), assets_canon.clone());

    // Asset index
    if let Some(ref asset_index) = manifest.asset_index {
        vars.insert("assets_index_name".to_string(), asset_index.id.clone());
    } else if let Some(ref assets) = manifest.assets {
        vars.insert("assets_index_name".to_string(), assets.clone());
    }

    // Game assets directory (legacy versions like 1.0 use ${game_assets})
    vars.insert("game_assets".to_string(), assets_canon);

    // Resolution
    if let Some(width) = spec.window_width {
        vars.insert("resolution_width".to_string(), width.to_string());
    }
    if let Some(height) = spec.window_height {
        vars.insert("resolution_height".to_string(), height.to_string());
    }

    // User properties and client id defaults (compat with manifests that use various names)
    vars.insert("user_properties".to_string(), "{}".to_string());
    // clientid should contain a launcher client id. Use value supplied on LaunchSpec
    // (plumbed through from the caller) so ita can be the official client id.
    vars.insert("clientid".to_string(), spec.client_id.clone());

    if spec.access_token == "0" {
        vars.insert("auth_session".to_string(), "-".to_string());
    } else {
        vars.insert("auth_session".to_string(), spec.access_token.clone());
    }

    vars
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::launcher::version_parser::VersionManifest;
    use std::path::PathBuf;

    fn test_launch_spec(
        instance_id: &str,
        version_id: &str,
        data_dir: PathBuf,
        game_dir: PathBuf,
    ) -> LaunchSpec {
        LaunchSpec {
            target: Default::default(),
            instance_id: instance_id.to_string(),
            version_id: version_id.to_string(),
            modloader: None,
            modloader_version: None,
            data_dir,
            game_dir,
            java_path: PathBuf::from("java"),
            username: "Player".to_string(),
            uuid: "00000000-0000-0000-0000-000000000000".to_string(),
            access_token: "0".to_string(),
            user_type: "msa".to_string(),
            xuid: None,
            jvm_args: vec![],
            game_args: vec![],
            window_width: None,
            window_height: None,
            min_memory: None,
            max_memory: None,
            client_id: "cid".to_string(),
            exit_handler_jar: None,
            log_file: None,
            env_vars: HashMap::new(),
            wrapper_command: None,
            pre_launch_hook: None,
            post_exit_hook: None,
            sandbox_prefix: None,
            sandbox_wraps_entire_command: true,
            sandbox_command_placement: Default::default(),
            sandbox_cleanup_paths: Vec::new(),
        }
    }

    fn temp_launch_spec(instance_id: &str, version_id: &str) -> LaunchSpec {
        test_launch_spec(
            instance_id,
            version_id,
            tempfile::tempdir().unwrap().path().to_path_buf(),
            tempfile::tempdir().unwrap().path().to_path_buf(),
        )
    }

    fn test_version_manifest(id: &str) -> VersionManifest {
        VersionManifest {
            id: id.to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn test_substitute_variables() {
        let mut vars = HashMap::new();
        vars.insert("username".to_string(), "Player".to_string());
        vars.insert("version".to_string(), "1.20.1".to_string());

        let result = substitute_variables("--username ${username} --version ${version}", &vars);
        assert_eq!(result, "--username Player --version 1.20.1");
    }

    #[test]
    fn test_substitute_variables_no_match() {
        let vars = HashMap::new();
        let result = substitute_variables("--username ${username}", &vars);
        assert_eq!(result, "--username ${username}");
    }

    #[test]
    fn test_default_jvm_args() {
        let spec = test_launch_spec(
            "test",
            "1.20.1",
            std::path::PathBuf::from("."),
            std::path::PathBuf::from("."),
        );
        let manifest = UnifiedManifest::from(test_version_manifest("1.20.1"));

        let natives_dir = std::path::PathBuf::from("natives");
        let classpath = "cp";

        let args =
            build_jvm_arguments(&spec, &manifest, &natives_dir, classpath, OsType::current());

        // Verify defaults from build_jvm_arguments
        assert!(args.contains(&"-Xms2048M".to_string()));
        assert!(args.contains(&"-Xmx4096M".to_string()));
        assert!(args.contains(&"-XX:+UseG1GC".to_string()));
    }

    #[test]
    fn build_variables_canonicalize_paths() {
        use std::fs;
        use tempfile::TempDir;

        let tmp = TempDir::new().unwrap();
        // Create directories with spaces to ensure canonicalize handles them
        let data_dir = tmp.path().join("my data");
        let libs = data_dir.join("libraries");
        let natives = data_dir.join("natives").join("instance with space");
        let assets = data_dir.join("assets");

        fs::create_dir_all(&libs).unwrap();
        fs::create_dir_all(&natives).unwrap();
        fs::create_dir_all(&assets).unwrap();
        fs::create_dir_all(data_dir.join("game_dir")).unwrap();

        let spec = test_launch_spec(
            "test-inst",
            "vtest",
            data_dir.clone(),
            data_dir.join("game_dir"),
        );
        let manifest = test_version_manifest("vtest");

        let unified = UnifiedManifest::from(manifest);
        let jvm_vars = build_jvm_variables(&spec, &unified, &natives, "cp", OsType::current());
        // natives_directory should be canonicalized
        let expected_natives = canonicalize(&natives)
            .unwrap()
            .to_string_lossy()
            .to_string();
        assert_eq!(
            jvm_vars.get("natives_directory").unwrap(),
            &expected_natives
        );

        // library_directory should canonicalize spec.libraries_dir()
        let expected_lib = canonicalize(spec.libraries_dir())
            .unwrap()
            .to_string_lossy()
            .to_string();
        assert_eq!(jvm_vars.get("library_directory").unwrap(), &expected_lib);

        // Game variables
        let game_vars = build_game_variables(&spec, &unified);
        let expected_game = canonicalize(&spec.game_dir)
            .unwrap()
            .to_string_lossy()
            .to_string();
        assert_eq!(game_vars.get("game_directory").unwrap(), &expected_game);

        let expected_assets = canonicalize(&assets).unwrap().to_string_lossy().to_string();
        // Note: spec.assets_dir gives data_dir.join("assets") because spec.assets_dir() constructs from data_dir
        assert_eq!(game_vars.get("assets_root").unwrap(), &expected_assets);
    }

    #[test]
    fn process_simple_split_and_drop() {
        use crate::game::launcher::version_parser::{Argument, Rule, RuleAction};

        let spec = temp_launch_spec("i", "v");

        let mut vars = HashMap::new();
        vars.insert("value".to_string(), "42".to_string());

        // Simple multi-token string should split
        let arg = Argument::Simple("--flag ${value}".to_string());
        let parts = process_argument(&arg, &vars, OsType::current(), &spec);
        assert_eq!(parts, vec!["--flag".to_string(), "42".to_string()]);

        // Missing variable -> drop entire token
        let empty_vars: HashMap<String, String> = HashMap::new();
        let parts = process_argument(&arg, &empty_vars, OsType::current(), &spec);
        assert!(parts.is_empty());

        // Conditional single value should also split
        let rule = Rule {
            action: RuleAction::Allow,
            os: None,
            features: None,
        };
        let cond = Argument::Conditional {
            rules: vec![rule],
            value: ArgumentValue::Single("--one ${value}".to_string()),
        };
        let parts = process_argument(&cond, &vars, OsType::current(), &spec);
        assert_eq!(parts, vec!["--one".to_string(), "42".to_string()]);

        // Conditional multiple: drop when missing value
        let cond2 = Argument::Conditional {
            rules: vec![Rule {
                action: RuleAction::Allow,
                os: None,
                features: None,
            }],
            value: ArgumentValue::Multiple(vec!["--a".to_string(), "${missing}".to_string()]),
        };
        let parts = process_argument(&cond2, &vars, OsType::current(), &spec);
        assert!(parts.is_empty());
    }

    #[test]
    fn process_argument_keeps_single_placeholder_with_spaces() {
        let spec = temp_launch_spec("i", "v");

        let mut vars = HashMap::new();
        vars.insert(
            "game_directory".to_string(),
            "/Users/test/Library/Application Support/Vesta/instances/a".to_string(),
        );
        vars.insert(
            "assets_root".to_string(),
            "/Users/test/Library/Application Support/Vesta/data/assets".to_string(),
        );

        let game_dir_parts = process_argument(
            &Argument::Simple("${game_directory}".to_string()),
            &vars,
            OsType::current(),
            &spec,
        );
        assert_eq!(game_dir_parts.len(), 1);
        assert_eq!(
            game_dir_parts[0],
            "/Users/test/Library/Application Support/Vesta/instances/a"
        );

        let assets_parts = process_argument(
            &Argument::Simple("${assets_root}".to_string()),
            &vars,
            OsType::current(),
            &spec,
        );
        assert_eq!(assets_parts.len(), 1);
        assert_eq!(
            assets_parts[0],
            "/Users/test/Library/Application Support/Vesta/data/assets"
        );
    }

    #[test]
    fn evaluate_rules_feature_checks() {
        use crate::game::launcher::version_parser::{Rule, RuleAction};

        // Demo user spec: username Player and zero-uuid/access token 0
        let demo_spec = temp_launch_spec("i", "v");

        // Rule requiring demo user should match
        let mut features = HashMap::new();
        features.insert("is_demo_user".to_string(), Some(true));
        let rule = Rule {
            action: RuleAction::Allow,
            os: None,
            features: Some(features),
        };
        assert!(evaluate_rules(&[rule], OsType::current(), &demo_spec));

        // Rule requiring custom resolution should NOT match demo_spec
        let mut features2 = HashMap::new();
        features2.insert("has_custom_resolution".to_string(), Some(true));
        let rule2 = Rule {
            action: RuleAction::Allow,
            os: None,
            features: Some(features2),
        };
        assert!(!evaluate_rules(
            std::slice::from_ref(&rule2),
            OsType::current(),
            &demo_spec
        ));

        // A spec with resolution should match has_custom_resolution = true
        let res_spec = LaunchSpec {
            window_width: Some(800),
            window_height: Some(600),
            ..demo_spec.clone()
        };
        assert!(evaluate_rules(&[rule2], OsType::current(), &res_spec));
    }

    #[test]
    fn evaluate_rules_matches_base_os_name_for_arm_variants() {
        use crate::game::launcher::version_parser::{OsRule, Rule, RuleAction};

        let spec = temp_launch_spec("i", "v");

        let osx_rule = Rule {
            action: RuleAction::Allow,
            os: Some(OsRule {
                name: Some("osx".to_string()),
                version: None,
                arch: None,
            }),
            features: None,
        };
        assert!(evaluate_rules(&[osx_rule], OsType::MacOSArm64, &spec));

        let windows_rule = Rule {
            action: RuleAction::Allow,
            os: Some(OsRule {
                name: Some("windows".to_string()),
                version: None,
                arch: None,
            }),
            features: None,
        };
        assert!(
            evaluate_rules(&[windows_rule], OsType::WindowsArm64, &spec),
            "windows rule should match WindowsArm64"
        );
    }
    #[test]
    fn unknown_false_and_last_matching_rule() {
        use crate::game::launcher::version_parser::{Rule, RuleAction};
        let spec = temp_launch_spec("i", "1.21");
        let make = |feature: &str, required, action| Rule {
            action,
            os: None,
            features: Some(HashMap::from([(feature.into(), Some(required))])),
        };
        assert!(evaluate_rules(
            &[make("future_feature", false, RuleAction::Allow)],
            OsType::current(),
            &spec
        ));
        assert!(!evaluate_rules(
            &[make("future_feature", true, RuleAction::Allow)],
            OsType::current(),
            &spec
        ));
        assert!(!evaluate_rules(
            &[
                make("future_feature", false, RuleAction::Allow),
                make("future_feature", false, RuleAction::Disallow)
            ],
            OsType::current(),
            &spec
        ));
    }

    #[test]
    fn quick_play_feature_values_and_exclusivity() {
        use crate::game::launcher::version_parser::{Rule, RuleAction};
        let mut spec = temp_launch_spec("i", "1.21");
        for target in [
            LaunchTarget::None,
            LaunchTarget::World {
                folder: "My World".into(),
            },
            LaunchTarget::Server {
                host: "localhost".into(),
                port: None,
            },
            LaunchTarget::Realm { id: "123".into() },
        ] {
            spec.target = target;
            for (feature, actual) in [
                ("has_quick_play_support", true),
                ("has_quick_plays_support", true),
                (
                    "is_quick_play_singleplayer",
                    matches!(spec.target, LaunchTarget::World { .. }),
                ),
                (
                    "is_quick_play_multiplayer",
                    matches!(spec.target, LaunchTarget::Server { .. }),
                ),
                (
                    "is_quick_play_realms",
                    matches!(spec.target, LaunchTarget::Realm { .. }),
                ),
            ] {
                for required in [true, false] {
                    let rule = Rule {
                        action: RuleAction::Allow,
                        os: None,
                        features: Some(HashMap::from([(feature.into(), Some(required))])),
                    };
                    assert_eq!(
                        evaluate_rules(&[rule], OsType::current(), &spec),
                        actual == required,
                        "{feature}"
                    );
                }
            }
        }
    }

    #[test]
    fn neoforge_quick_play_ignores_unset_realms_feature_in_installed_rules() {
        use crate::game::launcher::targets::{self, validate_target_arguments};
        use crate::game::metadata::ModloaderType;

        let os = OsType::current();
        let mut manifest = UnifiedManifest::from(
            serde_json::from_str::<VersionManifest>(include_str!(
                "../../test_fixtures/quickplay-1.21.json"
            ))
            .unwrap(),
        );
        manifest.main_class = "cpw.mods.bootstraplauncher.BootstrapLauncher".into();
        for argument in &mut manifest.game_arguments {
            if let Argument::Conditional { rules, .. } = argument {
                for rule in rules {
                    if let Some(features) = &mut rule.features {
                        features
                            .entry("is_quick_play_realms".into())
                            .or_insert(None);
                    }
                }
            }
        }
        let mut spec = test_launch_spec("probe", "1.21.1", "instance".into(), "data".into());
        spec.modloader = Some(ModloaderType::NeoForge);
        for target in [
            LaunchTarget::None,
            LaunchTarget::World {
                folder: "My World".into(),
            },
            targets::parse_server_address("localhost").unwrap(),
            LaunchTarget::Realm { id: "123".into() },
        ] {
            spec.target = target;
            validate_target_arguments(&spec, &manifest).unwrap();
            assert!(build_game_arguments(&spec, &manifest, os)
                .iter()
                .any(|arg| arg == "--quickPlayPath"));
        }
    }

    #[test]
    fn quick_play_merged_manifests_and_conflicts() {
        use super::super::targets::{parse_server_address, validate_target};
        use crate::game::metadata::ModloaderType;
        let vanilla: VersionManifest =
            serde_json::from_str(include_str!("../../test_fixtures/quickplay-1.21.json")).unwrap();
        let fabric: VersionManifest = serde_json::from_str(include_str!(
            "../../test_fixtures/quickplay-fabric-1.21.json"
        ))
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("saves/My World")).unwrap();
        std::fs::write(dir.path().join("saves/My World/level.dat"), []).unwrap();
        for loader in [None, Some(ModloaderType::Fabric)] {
            let manifest = UnifiedManifest::merge(
                vanilla.clone(),
                loader.map(|_| fabric.clone()),
                OsType::current(),
            );
            let mut spec = test_launch_spec("i", "1.21", dir.path().into(), dir.path().into());
            spec.modloader = loader;
            for target in [
                LaunchTarget::None,
                LaunchTarget::World {
                    folder: "My World".into(),
                },
                parse_server_address("[::1]:25566").unwrap(),
                LaunchTarget::Realm { id: "1234".into() },
            ] {
                spec.target = target;
                validate_target(&spec, &manifest).unwrap();
                let args = build_game_arguments(&spec, &manifest, OsType::current());
                assert_eq!(
                    args.iter()
                        .filter(|a| a.as_str() == "--quickPlayPath")
                        .count(),
                    1
                );
                if matches!(spec.target, LaunchTarget::World { .. }) {
                    assert!(args.contains(&"My World".into()));
                }
            }
            spec.game_args = vec!["--server".into(), "wrong.example".into()];
            assert!(validate_target(&spec, &manifest).is_err());
            spec.game_args.clear();
            spec.target = LaunchTarget::World {
                folder: "../outside".into(),
            };
            assert!(validate_target(&spec, &manifest).is_err());
            spec.target = LaunchTarget::World {
                folder: "missing".into(),
            };
            assert!(validate_target(&spec, &manifest).is_err());
            spec.target = parse_server_address("example.org").unwrap();
            spec.game_args = vec!["--quickPlayMultiplayer".into(), "wrong.example".into()];
            assert!(validate_target(&spec, &manifest).is_err());
        }
    }

    #[test]
    fn quick_play_loader_profiles_forward_manifest_arguments() {
        use super::super::targets::validate_target_arguments;
        use crate::game::metadata::ModloaderType;
        let vanilla: VersionManifest =
            serde_json::from_str(include_str!("../../test_fixtures/quickplay-1.21.json")).unwrap();
        for (loader, fixture) in [
            (
                ModloaderType::NeoForge,
                include_str!("../../test_fixtures/quickplay-neoforge-1.21.1.json"),
            ),
            (
                ModloaderType::Forge,
                include_str!("../../test_fixtures/quickplay-forge-1.21.1.json"),
            ),
            (
                ModloaderType::Quilt,
                include_str!("../../test_fixtures/quickplay-quilt-1.21.1.json"),
            ),
            (
                ModloaderType::Forge,
                include_str!("../../test_fixtures/quickplay-forge-1.20.1.json"),
            ),
            (
                ModloaderType::NeoForge,
                include_str!("../../test_fixtures/quickplay-neo-1.20.2.json"),
            ),
        ] {
            let profile: VersionManifest =
                serde_json::from_str(fixture.trim_start_matches('\u{feff}')).unwrap();
            let version = profile
                .inherits_from
                .as_deref()
                .filter(|v| !v.contains('$'))
                .unwrap_or("1.21.1")
                .to_owned();
            let mut manifest =
                UnifiedManifest::merge(vanilla.clone(), Some(profile), OsType::current());
            let mut spec = test_launch_spec("probe", &version, "instance".into(), "data".into());
            spec.modloader = Some(loader);
            for target in [
                LaunchTarget::None,
                LaunchTarget::World {
                    folder: "My World".into(),
                },
                LaunchTarget::Server {
                    host: "example.org".into(),
                    port: Some(25566),
                },
            ] {
                spec.target = target;
                validate_target_arguments(&spec, &manifest).unwrap();
                let args = build_game_arguments(&spec, &manifest, OsType::current());
                assert!(args.windows(2).any(|pair| pair[0] == "--quickPlayPath"
                    && pair[1]
                        == spec
                            .game_dir
                            .join(".vesta/quickplay.json")
                            .to_string_lossy()));
            }
            manifest.main_class = "custom.UnverifiedMain".into();
            assert!(validate_target_arguments(&spec, &manifest).is_err());
        }
    }
}
