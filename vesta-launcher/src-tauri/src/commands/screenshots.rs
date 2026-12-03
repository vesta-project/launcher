use crate::schema::instance::dsl::*;
use crate::utils::db::get_vesta_conn;
use diesel::prelude::*;
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Screenshot {
    pub name: String,
    pub path: String,
    pub created_at: u64,
    pub size: u64,
}

#[tauri::command]
pub fn get_screenshots(
    app: AppHandle,
    instance_id_slug: String,
) -> Result<Vec<Screenshot>, String> {
    let mut conn = get_vesta_conn().map_err(|e| e.to_string())?;

    let instances_list = instance
        .select((name, game_directory))
        .load::<(String, Option<String>)>(&mut conn)
        .map_err(|e| format!("Failed to query instances: {}", e))?;

    let found_dir = instances_list.into_iter().find_map(|(_name, _gd)| {
        let i_slug = crate::utils::sanitize::sanitize_instance_name(&_name);
        if i_slug == instance_id_slug {
            _gd
        } else {
            None
        }
    });

    let gd = found_dir.ok_or_else(|| format!("Instance not found: {}", instance_id_slug))?;
    let screenshots_dir = Path::new(&gd).join("screenshots");

    if !screenshots_dir.exists() {
        return Ok(Vec::new());
    }
    let game_dir = fs::canonicalize(&gd).map_err(|error| error.to_string())?;
    let canonical_dir = fs::canonicalize(&screenshots_dir).map_err(|error| error.to_string())?;
    if canonical_dir.parent() != Some(game_dir.as_path()) {
        return Err("Screenshot directory is outside the instance".into());
    }

    let mut screenshots = Vec::new();
    let asset_scope = app.asset_protocol_scope();
    if let Ok(entries) = fs::read_dir(screenshots_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(asset) = screenshot_asset(&path, &canonical_dir) else {
                continue;
            };
            if asset_scope.is_forbidden(&asset) {
                continue;
            }
            asset_scope
                .allow_file(&asset)
                .map_err(|error| error.to_string())?;
            let metadata = entry.metadata().map_err(|error| error.to_string())?;
            let created_ts = metadata
                .created()
                .or_else(|_| metadata.modified())
                .unwrap_or_else(|_| std::time::SystemTime::now())
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();

            screenshots.push(Screenshot {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: path.to_string_lossy().replace("\\", "/"),
                created_at: created_ts,
                size: metadata.len(),
            });
        }
    }

    // Sort by date descending by default
    screenshots.sort_by_key(|screenshot| Reverse(screenshot.created_at));

    Ok(screenshots)
}

fn screenshot_asset(path: &Path, directory: &Path) -> Option<PathBuf> {
    if !fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }
    let canonical = fs::canonicalize(path).ok()?;
    if canonical.parent() != Some(directory) {
        return None;
    }
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    let expected = match extension.as_str() {
        "png" => image::ImageFormat::Png,
        "jpg" | "jpeg" => image::ImageFormat::Jpeg,
        _ => return None,
    };
    let mut header = [0; 16];
    fs::File::open(&canonical)
        .ok()?
        .read_exact(&mut header)
        .ok()?;
    (image::guess_format(&header).ok()? == expected).then_some(canonical)
}

#[cfg(test)]
mod asset_tests {
    use super::*;

    #[test]
    fn screenshot_assets_require_an_image_in_the_instance_screenshot_directory() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().join("screenshots");
        fs::create_dir(&directory).unwrap();
        let directory = directory.canonicalize().unwrap();
        let screenshot = directory.join("valid.png");
        image::RgbaImage::new(1, 1).save(&screenshot).unwrap();
        let unrelated = directory.join("unrelated.png");
        fs::write(&unrelated, b"unrelated local application data").unwrap();

        assert_eq!(
            screenshot_asset(&screenshot, &directory),
            Some(screenshot.clone())
        );
        assert!(screenshot_asset(&unrelated, &directory).is_none());
        assert!(screenshot_asset(&screenshot, temp.path()).is_none());
    }
}

#[tauri::command]
pub fn delete_screenshot(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if p.exists() {
        fs::remove_file(p).map_err(|e| format!("Failed to delete file: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_screenshot_in_folder(path: String) -> Result<(), String> {
    crate::utils::file_manager::reveal(Path::new(&path))
}

#[tauri::command]
pub async fn copy_screenshot_to_clipboard(
    app: tauri::AppHandle,
    path: String,
) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File not found".to_string());
    }

    // Read image using image crate (already in dependencies)
    let img = image::open(&p).map_err(|e| format!("Failed to open image: {}", e))?;
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();

    // Create tauri::image::Image from raw bytes
    let raw_bytes = rgba.as_raw();
    let tauri_image = tauri::image::Image::new(raw_bytes, w, h);

    // Use clipboard plugin to write image
    app.clipboard()
        .write_image(&tauri_image)
        .map_err(|e| format!("Failed to copy to clipboard: {}", e))?;

    Ok(())
}
