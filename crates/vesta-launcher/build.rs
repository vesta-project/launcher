use std::env;
use std::fs;
use std::path::Path;

fn main() {
    build_tauri();

    // Obfuscate CurseForge API Key
    let _ = dotenvy::dotenv();
    let api_key = env::var("CURSEFORGE_API_KEY")
        .unwrap_or_else(|_| "".to_string())
        .trim_matches(|c| c == '\'' || c == '"')
        .to_string();

    let out_dir = env::var_os("OUT_DIR").unwrap();
    let dest_path = Path::new(&out_dir).join("curseforge_key.rs");

    // Simple XOR obfuscation
    const XOR_OBFUSCATION_SEED: u8 = 0x55;
    let seed = XOR_OBFUSCATION_SEED;
    let obfuscated: Vec<u8> = api_key.as_bytes().iter().map(|b| b ^ seed).collect();

    let content = format!(
        "pub const CURSEFORGE_API_KEY_OBFUSCATED: &[u8] = &{:?};\npub const CURSEFORGE_SEED: u8 = {};",
        obfuscated, seed
    );

    fs::write(dest_path, content).unwrap();

    // Trigger rebuild when migrations change (for diesel_migrations)
    println!("cargo:rerun-if-changed=migrations");
    println!("cargo:rerun-if-env-changed=CURSEFORGE_API_KEY");
}

// Tauri's resource manifest is scoped to app binaries. Link the same manifest
// into every MSVC target so library test executables also load common-controls v6.
fn build_tauri() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc")
    {
        tauri_build::try_build(
            tauri_build::Attributes::new()
                .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest()),
        )
        .expect("failed to run tauri-build");
        let manifest = std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
            .join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    } else {
        tauri_build::build();
    }
}
