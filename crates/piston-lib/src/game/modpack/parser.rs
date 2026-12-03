use crate::utils::paths::{check_pack_destination, join_pack_destination};
use crate::utils::zip::{expanded_size, open_unprefixed_zip};
use anyhow::{anyhow, Result};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

use crate::game::modpack::types::{
    CurseForgeManifest, ModpackFormat, ModpackMetadata, ModpackMod, ModrinthIndex,
};

const MAX_ARCHIVE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_EXPANDED_BYTES: u128 = 4 * 1024 * 1024 * 1024;
// Matches the launcher's other archive limits; big packs ship worlds and thousands of configs.
const MAX_ENTRIES: usize = 100_000;
const MAX_EXTRACTED_ENTRY_BYTES: u64 = 512 * 1024 * 1024;
const MAX_IN_MEMORY_ENTRY_BYTES: u64 = 16 * 1024 * 1024;

pub fn open_modpack_archive(path: &Path) -> Result<ZipArchive<BufReader<File>>> {
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    anyhow::ensure!(
        metadata.is_file() && metadata.len() <= MAX_ARCHIVE_BYTES,
        "Modpack archive exceeds the supported file size"
    );
    let mut archive = open_unprefixed_zip(BufReader::new(file))?;
    anyhow::ensure!(
        archive.len() <= MAX_ENTRIES,
        "Modpack archive contains too many entries"
    );
    anyhow::ensure!(
        expanded_size(&mut archive)? <= MAX_EXPANDED_BYTES,
        "Modpack archive exceeds the expanded size limit"
    );
    Ok(archive)
}

fn read_bounded_entry(file: zip::read::ZipFile<'_, impl Read>) -> Result<Vec<u8>> {
    read_entry_up_to(file, MAX_IN_MEMORY_ENTRY_BYTES)
}

/// An entry's bytes, refused before reading when it is over `limit`. Manifests get the
/// small in-memory limit; override files, which become files on disk, the extraction limit.
fn read_entry_up_to(file: zip::read::ZipFile<'_, impl Read>, limit: u64) -> Result<Vec<u8>> {
    let size = file.size();
    anyhow::ensure!(
        size <= limit,
        "Modpack entry exceeds the in-memory size limit"
    );
    let mut content = Vec::new();
    file.take(size + 1).read_to_end(&mut content)?;
    anyhow::ensure!(
        content.len() as u64 == size,
        "Modpack entry size differs from the archive index"
    );
    Ok(content)
}

/// Detects the modpack format and returns its metadata from a ZIP file
pub fn get_modpack_metadata<P: AsRef<Path>>(path: P) -> Result<ModpackMetadata> {
    let path_ref = path.as_ref();
    let started = std::time::Instant::now();
    log::info!("[get_modpack_metadata] Opening ZIP: {:?}", path_ref);

    let mut archive = open_modpack_archive(path_ref)?;
    log::info!(
        "[get_modpack_metadata] ZIP opened, contains {} files",
        archive.len()
    );

    if let Ok(file) = archive.by_name("modrinth.index.json") {
        log::info!("[get_modpack_metadata] Found root modrinth.index.json");
        let content = read_bounded_entry(file)?;
        let index = serde_json::from_slice::<ModrinthIndex>(&content)
            .map_err(|e| anyhow!("Root modrinth.index.json is invalid: {}", e))?;
        let metadata = metadata_from_modrinth(index);
        log::info!(
            "[get_modpack_metadata] Parsed root Modrinth metadata in {:?}",
            started.elapsed()
        );
        return Ok(metadata);
    }

    if let Ok(file) = archive.by_name("manifest.json") {
        log::info!("[get_modpack_metadata] Found root manifest.json");
        let content = read_bounded_entry(file)?;
        let manifest = serde_json::from_slice::<CurseForgeManifest>(&content)
            .map_err(|e| anyhow!("Root manifest.json is invalid: {}", e))?;
        let metadata = metadata_from_curseforge(manifest);
        log::info!(
            "[get_modpack_metadata] Parsed root CurseForge metadata in {:?}",
            started.elapsed()
        );
        return Ok(metadata);
    }

    log::warn!(
        "[get_modpack_metadata] No root modpack manifest found in {:?}; nested manifests are not scanned during normal preflight",
        started.elapsed()
    );
    Err(anyhow!(
        "No root modpack metadata found. Expected modrinth.index.json for .mrpack or manifest.json for CurseForge ZIP at the archive root."
    ))
}

/// Metadata from a root manifest's bytes (`modrinth.index.json` or `manifest.json`), for
/// callers that read the one file without the archive (see `remote`).
pub fn metadata_from_manifest(name: &str, bytes: &[u8]) -> Result<ModpackMetadata> {
    match name {
        "modrinth.index.json" => Ok(metadata_from_modrinth(
            serde_json::from_slice::<ModrinthIndex>(bytes)
                .map_err(|e| anyhow!("Root modrinth.index.json is invalid: {}", e))?,
        )),
        "manifest.json" => Ok(metadata_from_curseforge(
            serde_json::from_slice::<CurseForgeManifest>(bytes)
                .map_err(|e| anyhow!("Root manifest.json is invalid: {}", e))?,
        )),
        _ => Err(anyhow!("Not a modpack manifest: {name}")),
    }
}

fn metadata_from_modrinth(index: ModrinthIndex) -> ModpackMetadata {
    let mc_version = index
        .dependencies
        .get("minecraft")
        .cloned()
        .unwrap_or_else(|| "unknown".to_string());

    // Detect modloader
    let mut modloader_type = "vanilla".to_string();
    let mut modloader_version = None;

    if let Some(v) = index.dependencies.get("fabric-loader") {
        modloader_type = "fabric".to_string();
        modloader_version = Some(v.clone());
    } else if let Some(v) = index.dependencies.get("forge") {
        modloader_type = "forge".to_string();
        modloader_version = Some(v.clone());
    } else if let Some(v) = index.dependencies.get("neoforge") {
        modloader_type = "neoforge".to_string();
        modloader_version = Some(v.clone());
    } else if let Some(v) = index.dependencies.get("quilt-loader") {
        modloader_type = "quilt".to_string();
        modloader_version = Some(v.clone());
    }

    // Modrinth packs don't declare memory; the launcher sizes it from the mod count instead,
    // and only a pack's own number is ever shown as "the modpack's recommendation".
    let recommended_ram = None;

    let mods = index
        .files
        .into_iter()
        .filter(|f| modpack_engine::side_supported(f.env.as_ref().map(|env| env.client.as_str())))
        .map(|f| ModpackMod::Modrinth {
            path: f.path,
            urls: f.downloads,
            hashes: f.hashes,
            size: f.file_size,
        })
        .collect();

    ModpackMetadata {
        name: index.name,
        version: index.version_id,
        author: None,
        minecraft_version: mc_version,
        modloader_type,
        modloader_version,
        description: index.summary,
        icon_url: None,
        recommended_ram_mb: recommended_ram,
        format: ModpackFormat::Modrinth,
        mods,
        root_prefix: None,
    }
}

fn metadata_from_curseforge(manifest: CurseForgeManifest) -> ModpackMetadata {
    let mc_version = manifest.minecraft.version.clone();

    // Find primary modloader
    let mut modloader_type = "vanilla".to_string();
    let mut modloader_version = None;

    if let Some(loader) = manifest.minecraft.mod_loaders.iter().find(|l| l.primary) {
        if loader.id.starts_with("fabric-loader-") {
            modloader_type = "fabric".to_string();
            modloader_version = Some(loader.id.replace("fabric-loader-", ""));
        } else if loader.id.starts_with("quilt-loader-") {
            modloader_type = "quilt".to_string();
            modloader_version = Some(loader.id.replace("quilt-loader-", ""));
        } else if loader.id.starts_with("neoforge-") {
            modloader_type = "neoforge".to_string();
            modloader_version = Some(loader.id.replace("neoforge-", ""));
        } else if loader.id.starts_with("forge-") {
            modloader_type = "forge".to_string();
            modloader_version = Some(loader.id.replace("forge-", ""));
        } else {
            let parts: Vec<&str> = loader.id.split('-').collect();
            if parts.len() >= 2 {
                modloader_type = parts[0].to_string();
                modloader_version = Some(parts[1].to_string());
            } else {
                modloader_type = loader.id.clone();
            }
        }
    }

    // Only what the pack author declared; the launcher sizes the rest from the mod count.
    let recommended_ram = manifest.minecraft.recommended_ram;

    let mods = manifest
        .files
        .into_iter()
        .map(|f| {
            // Find a SHA1 hash if available (algo index 1 in CF usually, otherwise look at others)
            let hash = f
                .hashes
                .as_ref()
                .and_then(|hlist| hlist.iter().find(|h| h.algo == 1).map(|h| h.value.clone()));

            ModpackMod::CurseForge {
                project_id: f.project_id,
                file_id: f.file_id,
                required: f.required,
                hash,
            }
        })
        .collect();

    ModpackMetadata {
        name: manifest.name,
        version: manifest.version,
        author: Some(manifest.author),
        minecraft_version: mc_version,
        modloader_type,
        modloader_version,
        description: None,
        icon_url: manifest.image,
        recommended_ram_mb: recommended_ram,
        format: ModpackFormat::CurseForge,
        mods,
        root_prefix: None,
    }
}

/// Extracts overrides from a modpack ZIP to the specified instance directory
pub fn extract_overrides<P: AsRef<Path>, D: AsRef<Path>>(
    zip_path: P,
    destination: D,
    format: ModpackFormat,
    root_prefix: Option<String>,
) -> Result<Vec<PathBuf>> {
    let (extracted, _skipped) =
        extract_overrides_with_config_policy(zip_path, destination, format, root_prefix, true)?;
    Ok(extracted)
}

/// Extract overrides with config preservation control.
/// When `force_overwrite_configs` is false, files in the `config/` directory
/// and files with common config extensions (.cfg, .json, .toml, .yml, .yaml, .properties)
/// are skipped. Returns (extracted_files, skipped_configs).
pub fn extract_overrides_with_config_policy<P: AsRef<Path>, D: AsRef<Path>>(
    zip_path: P,
    destination: D,
    format: ModpackFormat,
    root_prefix: Option<String>,
    force_overwrite_configs: bool,
) -> Result<(Vec<PathBuf>, Vec<String>)> {
    let mut archive = open_modpack_archive(zip_path.as_ref())?;
    let destination = destination.as_ref();
    let prefix = root_prefix.unwrap_or_default();
    let mut extracted_files = Vec::new();
    let mut skipped_configs = Vec::new();

    match format {
        ModpackFormat::Modrinth => {
            let (extracted, skipped) = extract_folder_to_root_with_config_policy(
                &mut archive,
                &format!("{}overrides", prefix),
                destination,
                force_overwrite_configs,
            )?;
            extracted_files.extend(extracted);
            skipped_configs.extend(skipped);

            let (extracted, skipped) = extract_folder_to_root_with_config_policy(
                &mut archive,
                &format!("{}client-overrides", prefix),
                destination,
                force_overwrite_configs,
            )?;
            extracted_files.extend(extracted);
            skipped_configs.extend(skipped);
        }
        ModpackFormat::CurseForge => {
            let overrides_folder = read_curseforge_overrides_folder(&mut archive, &prefix)?;

            let (extracted, skipped) = extract_folder_to_root_with_config_policy(
                &mut archive,
                &format!("{}{}", prefix, overrides_folder),
                destination,
                force_overwrite_configs,
            )?;
            extracted_files.extend(extracted);
            skipped_configs.extend(skipped);
        }
    }

    Ok((extracted_files, skipped_configs))
}

/// Extract a folder from a ZIP archive to a destination, with config preservation.
/// When `force_overwrite_configs` is false, files in `config/` or with config extensions
/// are skipped. Returns (extracted_files, skipped_config_paths).
fn extract_folder_to_root_with_config_policy<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    folder_name: &str,
    destination: &Path,
    force_overwrite_configs: bool,
) -> Result<(Vec<PathBuf>, Vec<String>)> {
    let folder_prefix = format!("{}/", folder_name);
    let mut extracted = Vec::new();
    let mut skipped = Vec::new();

    /// Check if a relative path should be treated as a config file.
    fn is_config_file(rel_path: &str) -> bool {
        let lower = rel_path.to_lowercase();
        if lower.starts_with("config/") || lower.starts_with("config\\") {
            return true;
        }
        let config_exts = [
            ".cfg",
            ".config",
            ".json",
            ".toml",
            ".yml",
            ".yaml",
            ".properties",
            ".txt",
        ];
        config_exts.iter().any(|ext| lower.ends_with(ext))
    }

    for i in 0..archive.len() {
        let file = archive.by_index(i)?;
        let name = file.name()?;

        if name.starts_with(&folder_prefix) && name != folder_prefix {
            let relative_path_str = name.strip_prefix(&folder_prefix).unwrap();
            let relative_path_str = relative_path_str.replace('\\', "/");
            let relative_path_str = if file.is_dir() {
                relative_path_str
                    .strip_suffix('/')
                    .unwrap_or(&relative_path_str)
            } else {
                &relative_path_str
            };
            let target_path = join_pack_destination(destination, relative_path_str)?;
            let relative_path = PathBuf::from(relative_path_str);

            if !file.is_dir()
                && !force_overwrite_configs
                && is_config_file(&relative_path_str)
                && target_path.exists()
            {
                log::info!(
                    "[extract_overrides] Preserving existing config file: {}",
                    relative_path_str
                );
                skipped.push(relative_path_str.to_string());
                continue;
            }

            if file.is_dir() {
                std::fs::create_dir_all(&target_path)?;
            } else {
                let parent = target_path
                    .parent()
                    .ok_or_else(|| anyhow!("Missing override parent"))?;
                std::fs::create_dir_all(parent)?;
                check_pack_destination(destination, &target_path)?;
                let size = file.size();
                anyhow::ensure!(
                    size <= MAX_EXTRACTED_ENTRY_BYTES,
                    "Modpack override exceeds the extraction size limit"
                );
                let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
                let copied = std::io::copy(&mut file.take(size + 1), temporary.as_file_mut())?;
                anyhow::ensure!(
                    copied == size,
                    "Modpack override size differs from the archive index"
                );
                check_pack_destination(destination, &target_path)?;
                temporary.persist(&target_path)?;
                extracted.push(relative_path);
            }
        }
    }

    Ok((extracted, skipped))
}

/// List relative paths of override files inside a modpack ZIP without extracting.
pub fn list_override_paths<P: AsRef<Path>>(zip_path: P) -> Result<Vec<String>> {
    let metadata = get_modpack_metadata(&zip_path)?;
    let mut archive = open_modpack_archive(zip_path.as_ref())?;
    let prefix = detect_modpack_root_prefix(&mut archive)?;

    let mut paths = Vec::new();
    match metadata.format {
        ModpackFormat::Modrinth => {
            paths.extend(list_folder_entries(
                &mut archive,
                &format!("{}overrides", prefix),
            )?);
            paths.extend(list_folder_entries(
                &mut archive,
                &format!("{}client-overrides", prefix),
            )?);
        }
        ModpackFormat::CurseForge => {
            let overrides_folder = read_curseforge_overrides_folder(&mut archive, &prefix)?;
            paths.extend(list_folder_entries(
                &mut archive,
                &format!("{}{}", prefix, overrides_folder),
            )?);
        }
    }

    paths.sort();
    paths.dedup();
    Ok(paths)
}

/// Read a single override file from a modpack ZIP by its game-relative path.
pub fn read_zip_override_entry<P: AsRef<Path>>(
    zip_path: P,
    format: ModpackFormat,
    relative_path: &str,
) -> Result<Vec<u8>> {
    let mut archive = open_modpack_archive(zip_path.as_ref())?;
    let prefix = detect_modpack_root_prefix(&mut archive)?;
    let folders = override_folders(&mut archive, format, &prefix)?;
    // Overrides are written out as files (big mods included), so they get the extraction limit.
    read_override(&mut archive, &folders, relative_path, |file| {
        read_entry_up_to(file, MAX_EXTRACTED_ENTRY_BYTES)
    })
}

fn override_folders<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    format: ModpackFormat,
    prefix: &str,
) -> Result<Vec<String>> {
    Ok(match format {
        ModpackFormat::Modrinth => vec![
            format!("{prefix}overrides"),
            format!("{prefix}client-overrides"),
        ],
        ModpackFormat::CurseForge => {
            let folder = read_curseforge_overrides_folder(archive, prefix)?;
            vec![format!("{prefix}{folder}")]
        }
    })
}

fn read_override<R: Read + std::io::Seek, T>(
    archive: &mut ZipArchive<R>,
    folders: &[String],
    relative_path: &str,
    mut read: impl FnMut(zip::read::ZipFile<'_, R>) -> Result<T>,
) -> Result<T> {
    crate::utils::paths::validate_relative_path(relative_path)?;
    let normalized = relative_path.replace('\\', "/");
    for folder in folders {
        if let Ok(file) = archive.by_name(&format!("{folder}/{normalized}")) {
            if file.is_dir() {
                continue;
            }
            return read(file);
        }
    }

    Err(anyhow!(
        "Override entry not found in ZIP: {}",
        relative_path
    ))
}

/// Read override file contents as UTF-8 text.
pub fn read_zip_override_text<P: AsRef<Path>>(
    zip_path: P,
    format: ModpackFormat,
    relative_path: &str,
) -> Result<String> {
    let bytes = read_zip_override_entry(zip_path, format, relative_path)?;
    String::from_utf8(bytes).map_err(|e| anyhow!("Override file is not valid UTF-8: {}", e))
}

/// Compute sha1 hashes for override paths listed inside a modpack ZIP.
pub fn hash_override_paths_from_zip<P: AsRef<Path>>(
    zip_path: P,
    format: ModpackFormat,
    paths: &[String],
) -> Result<std::collections::HashMap<String, String>> {
    use sha1::{Digest, Sha1};

    if paths.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let mut archive = open_modpack_archive(zip_path.as_ref())?;
    let prefix = detect_modpack_root_prefix(&mut archive)?;
    let folders = override_folders(&mut archive, format, &prefix)?;
    let mut hashes = std::collections::HashMap::new();
    for path in paths {
        let hash = read_override(&mut archive, &folders, path, |file| {
            let size = file.size();
            anyhow::ensure!(
                size <= MAX_EXTRACTED_ENTRY_BYTES,
                "Modpack override exceeds the extraction size limit"
            );
            let mut reader = file.take(size + 1);
            let mut hasher = Sha1::new();
            std::io::copy(&mut reader, &mut hasher)?;
            anyhow::ensure!(
                reader.limit() == 1,
                "Modpack override size differs from the archive index"
            );
            Ok(format!("{:x}", hasher.finalize()))
        })?;
        hashes.insert(path.to_lowercase(), hash);
    }
    Ok(hashes)
}

fn detect_modpack_root_prefix<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
) -> Result<String> {
    for i in 0..archive.len() {
        let file = archive.by_index(i)?;
        let name = file.name()?;
        if name == "modrinth.index.json" || name.ends_with("/modrinth.index.json") {
            return Ok(name
                .strip_suffix("modrinth.index.json")
                .unwrap_or("")
                .to_string());
        }
        if name == "manifest.json" || name.ends_with("/manifest.json") {
            return Ok(name.strip_suffix("manifest.json").unwrap_or("").to_string());
        }
    }
    Ok(String::new())
}

fn read_curseforge_overrides_folder<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    prefix: &str,
) -> Result<String> {
    let manifest_name = format!("{}manifest.json", prefix);
    if let Ok(file) = archive.by_name(&manifest_name) {
        let content = read_bounded_entry(file)?;
        let manifest: CurseForgeManifest = serde_json::from_slice(&content)?;
        return Ok(manifest.overrides);
    }
    Ok("overrides".to_string())
}

fn list_folder_entries<R: Read + std::io::Seek>(
    archive: &mut ZipArchive<R>,
    folder_name: &str,
) -> Result<Vec<String>> {
    let folder_prefix = format!("{}/", folder_name.trim_end_matches('/'));
    let mut paths = Vec::new();

    for i in 0..archive.len() {
        let file = archive.by_index(i)?;
        let name = file.name()?;
        if !name.starts_with(&folder_prefix) || name == folder_prefix {
            continue;
        }
        if file.is_dir() {
            continue;
        }
        let relative = name
            .strip_prefix(&folder_prefix)
            .unwrap_or(&name)
            .replace('\\', "/");
        if !relative.is_empty() && crate::utils::paths::validate_relative_path(&relative).is_ok() {
            paths.push(relative);
        }
    }

    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::NamedTempFile;
    use zip::write::FileOptions;

    #[test]
    fn streamed_modpack_with_data_descriptors_opens() {
        // Pack tools often stream their ZIPs, so sizes follow each entry in a data descriptor.
        let index = serde_json::json!({
            "formatVersion":1,"game":"minecraft","versionId":"1.0","name":"Streamed",
            "dependencies":{"minecraft":"1.21.1","fabric-loader":"0.20.1"},"files":[]
        })
        .to_string();
        let file = NamedTempFile::new().expect("create temp zip");
        {
            let writer = std::fs::File::create(file.path()).expect("open temp zip");
            let mut zip = zip::ZipWriter::new_stream(writer);
            for (name, content) in [
                ("modrinth.index.json", index.as_str()),
                ("overrides/a.txt", "a"),
            ] {
                zip.start_file::<&str, ()>(name, FileOptions::default())
                    .expect("start zip file");
                zip.write_all(content.as_bytes()).expect("write zip file");
            }
            zip.finish().expect("finish zip");
        }
        let archive = open_unprefixed_zip(std::fs::File::open(file.path()).unwrap()).unwrap();
        assert_eq!(
            archive.decompressed_size(),
            None,
            "fixture uses data descriptors"
        );
        let metadata = get_modpack_metadata(file.path()).expect("streamed pack opens");
        assert_eq!(metadata.minecraft_version, "1.21.1");
        assert_eq!(metadata.modloader_type, "fabric");
    }

    #[test]
    fn large_override_files_are_read_whole() {
        // Big mods (Distant Horizons, FancyMenu) ship as overrides in server and update packs.
        let large = "x".repeat(MAX_IN_MEMORY_ENTRY_BYTES as usize + 1);
        let zip = write_zip(&[
            (
                "modrinth.index.json",
                r#"{"formatVersion":1,"game":"minecraft","versionId":"1","name":"p","files":[],"dependencies":{"minecraft":"1.21.1"}}"#,
            ),
            ("overrides/mods/big.jar", &large),
        ]);
        let bytes = read_zip_override_entry(zip.path(), ModpackFormat::Modrinth, "mods/big.jar")
            .expect("a large override is read");
        assert_eq!(bytes.len(), large.len());
    }

    #[test]
    fn modpack_manifest_is_rejected_before_reading_an_oversize_entry() {
        let oversized = " ".repeat(MAX_IN_MEMORY_ENTRY_BYTES as usize + 1);
        let zip = write_zip(&[("modrinth.index.json", &oversized)]);
        let error = get_modpack_metadata(zip.path()).unwrap_err();
        assert!(error.to_string().contains("in-memory size limit"));
    }

    #[test]
    fn lifecycle_client_side_and_override_selection_are_exact() {
        let metadata=serde_json::json!({
            "formatVersion":1,"game":"minecraft","versionId":"fixture-2.0","name":"Lifecycle fixture",
            "dependencies":{"minecraft":"1.21.1","fabric-loader":"0.18.4"},
            "files":[
                {"path":"mods/client-only.jar.disabled","hashes":{"sha1":"11".repeat(20),"sha512":"22".repeat(64)},"downloads":["https://cdn.modrinth.com/data/fixture/versions/client/client.jar"],"fileSize":5,"env":{"client":"required","server":"unsupported"}},
                {"path":"mods/server-only.jar.disabled","hashes":{"sha1":"33".repeat(20),"sha512":"44".repeat(64)},"downloads":["https://cdn.modrinth.com/data/fixture/versions/server/server.jar"],"fileSize":5,"env":{"client":"unsupported","server":"required"}}
            ]
        }).to_string();
        let zip = write_zip(&[
            ("modrinth.index.json", &metadata),
            ("overrides/config/side.bin", "shared"),
            ("client-overrides/config/side.bin", "client"),
            ("server-overrides/config/side.bin", "server"),
            ("server-overrides/config/server-only.bin", "server-only"),
        ]);
        let parsed = get_modpack_metadata(zip.path()).unwrap();
        assert_eq!(parsed.version, "fixture-2.0");
        assert_eq!(parsed.modloader_type, "fabric");
        assert_eq!(parsed.modloader_version.as_deref(), Some("0.18.4"));
        assert_eq!(parsed.mods.len(), 1);
        match &parsed.mods[0] {
            ModpackMod::Modrinth { path, hashes, .. } => {
                assert_eq!(path, "mods/client-only.jar.disabled");
                assert_eq!(hashes["sha512"], "22".repeat(64));
            }
            _ => panic!("wrong provider projection"),
        }
        let target = tempfile::tempdir().unwrap();
        extract_overrides(zip.path(), target.path(), ModpackFormat::Modrinth, None).unwrap();
        assert_eq!(
            std::fs::read(target.path().join("config/side.bin")).unwrap(),
            b"client"
        );
        assert!(!target.path().join("config/server-only.bin").exists());
    }

    fn write_zip(entries: &[(&str, &str)]) -> NamedTempFile {
        let file = NamedTempFile::new().expect("create temp zip");
        {
            let writer = std::fs::File::create(file.path()).expect("open temp zip");
            let mut zip = zip::ZipWriter::new(writer);
            for (name, content) in entries {
                zip.start_file::<&str, ()>(*name, FileOptions::default())
                    .expect("start zip file");
                zip.write_all(content.as_bytes()).expect("write zip file");
            }
            zip.finish().expect("finish zip");
        }
        file
    }

    #[test]
    fn parses_root_modrinth_pack() {
        let zip = write_zip(&[(
            "modrinth.index.json",
            r#"{
                "formatVersion": 1,
                "game": "minecraft",
                "versionId": "1.0.0",
                "name": "Root MR Pack",
                "files": [],
                "dependencies": {
                    "minecraft": "1.20.1",
                    "fabric-loader": "0.15.0"
                }
            }"#,
        )]);

        let metadata = get_modpack_metadata(zip.path()).expect("parse root mrpack");

        assert_eq!(metadata.name, "Root MR Pack");
        assert_eq!(metadata.format, ModpackFormat::Modrinth);
        assert_eq!(metadata.minecraft_version, "1.20.1");
        assert_eq!(metadata.modloader_type, "fabric");
        assert_eq!(metadata.root_prefix, None);
    }

    #[test]
    fn parses_root_curseforge_pack() {
        let zip = write_zip(&[(
            "manifest.json",
            r#"{
                "minecraft": {
                    "version": "1.20.1",
                    "modLoaders": [{ "id": "forge-47.2.0", "primary": true }]
                },
                "manifestType": "minecraftModpack",
                "manifestVersion": 1,
                "name": "Root CF Pack",
                "version": "2.0.0",
                "author": "Vesta",
                "image": "https://media.forgecdn.net/avatars/example.gif",
                "files": [],
                "overrides": "overrides"
            }"#,
        )]);

        let metadata = get_modpack_metadata(zip.path()).expect("parse root curseforge pack");

        assert_eq!(metadata.name, "Root CF Pack");
        assert_eq!(metadata.format, ModpackFormat::CurseForge);
        assert_eq!(metadata.minecraft_version, "1.20.1");
        assert_eq!(metadata.modloader_type, "forge");
        assert_eq!(metadata.modloader_version.as_deref(), Some("47.2.0"));
        assert_eq!(
            metadata.icon_url.as_deref(),
            Some("https://media.forgecdn.net/avatars/example.gif")
        );
        assert_eq!(metadata.root_prefix, None);
    }

    #[test]
    fn parses_curseforge_pack_without_version() {
        let zip = write_zip(&[(
            "manifest.json",
            r#"{
                "minecraft": {
                    "version": "1.20.1",
                    "modLoaders": [{ "id": "forge-47.4.20", "primary": true }],
                    "recommendedRam": 10000
                },
                "manifestType": "minecraftModpack",
                "manifestVersion": 1,
                "name": "Bountiful Wilds 3.0.2",
                "author": "",
                "files": [{
                    "projectID": 351725,
                    "fileID": 7627954,
                    "required": true,
                    "isLocked": false
                }],
                "overrides": "overrides"
            }"#,
        )]);

        let metadata = get_modpack_metadata(zip.path())
            .expect("CurseForge packs with no declared version should still parse");

        assert_eq!(metadata.name, "Bountiful Wilds 3.0.2");
        assert_eq!(metadata.version, "Unknown");
        assert_eq!(metadata.minecraft_version, "1.20.1");
        assert_eq!(metadata.modloader_type, "forge");
        assert_eq!(metadata.modloader_version.as_deref(), Some("47.4.20"));
        assert_eq!(metadata.recommended_ram_mb, Some(10000));
        assert_eq!(metadata.mods.len(), 1);
    }

    #[test]
    fn rejects_nested_only_manifest_without_scanning_for_compatibility() {
        let zip = write_zip(&[(
            "wrapped/modrinth.index.json",
            r#"{
                "formatVersion": 1,
                "game": "minecraft",
                "versionId": "1.0.0",
                "name": "Nested MR Pack",
                "files": [],
                "dependencies": { "minecraft": "1.20.1" }
            }"#,
        )]);

        let err = get_modpack_metadata(zip.path()).expect_err("nested manifest should fail");
        assert!(
            err.to_string().contains("No root modpack metadata found"),
            "unexpected error: {err}"
        );
    }
}
