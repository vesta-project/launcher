//! Native persistence and owner-bound, temporary previews for part CSS.
use super::author_theme_store::{self as store, AppearanceSnapshot, Store};
use super::{author_theme_v2::AuthorFileV2, author_theme_vscode as vscode};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

static AUTHORITY: Mutex<()> = Mutex::new(());
static PREVIEWS: LazyLock<Mutex<HashMap<PathBuf, Preview>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
#[derive(Default)]
struct RevisionWatermark {
    revision: u64,
    fallback: bool,
}
static REVISIONS: LazyLock<Mutex<HashMap<PathBuf, RevisionWatermark>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}
// Caller holds AUTHORITY. Corruption and on-disk rollback allocate one stable
// safe revision above every response issued during this host's lifetime.
fn observe(path: &PathBuf, mut snapshot: AppearanceSnapshot) -> AppearanceSnapshot {
    let mut revisions = REVISIONS.lock().unwrap_or_else(|e| e.into_inner());
    let high = revisions.entry(path.clone()).or_default();
    if snapshot.safe_fallback || snapshot.revision < high.revision {
        if !high.fallback || snapshot.revision >= high.revision {
            high.revision = high.revision.max(snapshot.revision) + 1;
        }
        high.fallback = true;
        snapshot.revision = high.revision;
        snapshot.safe_fallback = true;
        snapshot.selected = store::DEFAULT_ID.into();
        snapshot.built_in = Default::default();
        snapshot
            .failed_theme
            .get_or_insert_with(|| "Saved theme".into());
        if snapshot.warning.is_none() {
            snapshot.warning = Some("Appearance store revision regressed; safe built-in fallback is active. Reset to repair.".into());
        }
    } else {
        high.revision = snapshot.revision;
        high.fallback = false;
    }
    snapshot
}
fn authoritative_snapshot(path: &PathBuf) -> AppearanceSnapshot {
    observe(path, store::load_snapshot(path))
}
fn checked_store(path: &PathBuf, expected: u64) -> Result<Store, String> {
    let state = Store::read(path)?;
    let current = observe(path, state.snapshot());
    if current.revision != state.revision {
        return Err(
            "Appearance revision conflict: store regressed or needs recovery; refetch and reset"
                .into(),
        );
    }
    state.check(expected)?;
    Ok(state)
}
const PREVIEW_DURATION: Duration = Duration::from_secs(15);
struct Preview {
    token: String,
    id: String,
    revision: u64,
    owner: String,
    deadline: Instant,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewTicket {
    token: String,
    expires_at: u64,
    candidate: AppearanceSnapshot,
}
#[derive(Clone, Serialize)]
struct PreviewEnded {
    token: String,
}
#[derive(Clone, Serialize)]
struct Invalidation {
    revision: u64,
}
fn root() -> Result<PathBuf, String> {
    crate::utils::db_manager::get_app_config_dir().map_err(|e| e.to_string())
}

/// Read the selected palette for the initial webview document. Library hydration runs over IPC.
pub(crate) fn startup_appearance() -> Result<AppearanceSnapshot, String> {
    let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
    let path = root()?;
    Ok(observe(&path, store::load_startup_snapshot(&path)))
}
fn end(app: &tauri::AppHandle, preview: Preview) {
    let _ = app.emit_to(
        preview.owner.as_str(),
        "author-theme-preview-ended",
        PreviewEnded {
            token: preview.token,
        },
    );
}
fn invalidate_preview(app: &tauri::AppHandle, path: &PathBuf) {
    if let Ok(mut previews) = PREVIEWS.lock() {
        if let Some(p) = previews.remove(path) {
            end(app, p);
        }
    }
}
fn publish(app: &tauri::AppHandle, path: &PathBuf, snapshot: &AppearanceSnapshot) {
    // All persisted mutations pass through the same in-memory high-water mark.
    let _ = observe(path, snapshot.clone());
    invalidate_preview(app, path);
    let _ = app.emit(
        "rewrite-theme-updated",
        Invalidation {
            revision: snapshot.revision,
        },
    );
}
fn mutate(
    app: &tauri::AppHandle,
    expected: u64,
    operation: impl FnOnce(&mut Store) -> Result<(), String>,
) -> Result<AppearanceSnapshot, String> {
    let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
    let path = root()?;
    let mut state = checked_store(&path, expected)?;
    operation(&mut state)?;
    let snapshot = state.persist(&path)?;
    publish(app, &path, &snapshot);
    Ok(snapshot)
}
#[tauri::command]
pub async fn get_author_theme_state() -> Result<AppearanceSnapshot, String> {
    blocking(|| {
        let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
        Ok(authoritative_snapshot(&root()?))
    })
    .await
}
#[tauri::command]
pub async fn import_author_theme(
    app: tauri::AppHandle,
    contents: String,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    if contents.len() > store::MAX_INPUT {
        return Err("Theme file exceeds 256 KiB".into());
    }
    blocking(move || mutate(&app, expected_revision, |s| s.import(&contents))).await
}
#[tauri::command]
pub async fn reset_author_theme_state(
    app: tauri::AppHandle,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
        let path = root()?;
        let current = authoritative_snapshot(&path);
        if current.revision != expected_revision {
            return Err(format!(
                "Appearance revision conflict: expected {expected_revision}, current {}",
                current.revision
            ));
        }
        let snapshot = store::reset(&path, expected_revision, current.revision)?;
        publish(&app, &path, &snapshot);
        Ok(snapshot)
    })
    .await
}
pub async fn update_builtin(
    app: tauri::AppHandle,
    updates: HashMap<String, serde_json::Value>,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || mutate(&app, expected_revision, |s| s.update_builtin(updates))).await
}

#[tauri::command]
pub async fn begin_author_theme_preview(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    expected_revision: u64,
) -> Result<PreviewTicket, String> {
    blocking(move || {
        let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
        let path = root()?;
        let mut state = checked_store(&path, expected_revision)?;
        // A theme without CSS can replace the look already on trial.
        state.select(&id)?;
        let mut previews = PREVIEWS.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = previews.get(&path) {
            if existing.deadline > Instant::now() {
                return Err("Another author theme preview is already active".into());
            }
        }
        if let Some(expired) = previews.remove(&path) {
            end(&app, expired);
        }
        let token = uuid::Uuid::new_v4().to_string();
        let deadline = Instant::now() + PREVIEW_DURATION;
        let expires_at = (SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            + PREVIEW_DURATION)
            .as_millis() as u64;
        previews.insert(
            path.clone(),
            Preview {
                token: token.clone(),
                id,
                revision: expected_revision,
                owner: window.label().to_owned(),
                deadline,
            },
        );
        drop(previews);
        let timer_token = token.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(PREVIEW_DURATION).await;
            // Native deadline is authoritative even if the WebView is unresponsive.
            if let Ok(mut previews) = PREVIEWS.lock() {
                if previews.get(&path).is_some_and(|p| p.token == timer_token) {
                    if let Some(p) = previews.remove(&path) {
                        end(&app, p);
                    }
                }
            }
        });
        Ok(PreviewTicket {
            token,
            expires_at,
            candidate: state.snapshot(),
        })
    })
    .await
}

fn owner_matches(p: &Preview, token: &str, owner: &str) -> bool {
    p.token == token && p.owner == owner
}
fn committable(p: &Preview, token: &str, owner: &str, revision: u64, now: Instant) -> bool {
    owner_matches(p, token, owner) && p.revision == revision && now < p.deadline
}
#[tauri::command]
pub async fn confirm_author_theme_preview(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    token: String,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
        let path = root()?;
        let owner = window.label();
        let mut previews = PREVIEWS.lock().map_err(|e| e.to_string())?;
        if !previews
            .get(&path)
            .is_some_and(|p| owner_matches(p, &token, owner))
        {
            return Err("Preview is no longer active".into());
        }
        let p = previews
            .remove(&path)
            .ok_or("Preview is no longer active")?;
        drop(previews);
        let result = (|| {
            let mut state = checked_store(&path, p.revision)?;
            if !committable(&p, &token, owner, state.revision, Instant::now())
                || app.get_webview_window(owner).is_none()
            {
                return Err("Preview is no longer active".into());
            }
            state.select(&p.id)?;
            let snapshot = state.persist(&path)?;
            publish(&app, &path, &snapshot);
            Ok(snapshot)
        })();
        end(&app, p);
        result
    })
    .await
}

#[tauri::command]
pub async fn cancel_author_theme_preview(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    token: String,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
        let path = root()?;
        let mut previews = PREVIEWS.lock().map_err(|e| e.to_string())?;
        if previews
            .get(&path)
            .is_some_and(|p| owner_matches(p, &token, window.label()))
        {
            if let Some(p) = previews.remove(&path) {
                end(&app, p);
            }
        }
        drop(previews);
        Ok(authoritative_snapshot(&path))
    })
    .await
}

/// Called on page navigation, window close and destruction.
pub fn abort_window_preview(app: &tauri::AppHandle, owner: &str) {
    if let Ok(mut previews) = PREVIEWS.lock() {
        let paths: Vec<_> = previews
            .iter()
            .filter(|(_, p)| p.owner == owner)
            .map(|(path, _)| path.clone())
            .collect();
        for path in paths {
            if let Some(p) = previews.remove(&path) {
                end(app, p);
            }
        }
    }
}
/// Run in startup setup before IPC hydration and in the single-instance callback before showing windows.
/// Only the exact switch is consumed; launch-intent arguments remain untouched.
pub fn recover_from_args(app: Option<&tauri::AppHandle>, args: &[String]) -> Result<(), String> {
    if !args.iter().any(|arg| arg == "--disable-custom-theme") {
        return Ok(());
    }
    let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
    let path = root()?;
    let current = authoritative_snapshot(&path);
    let snapshot = observe(&path, store::recover(&path, current.revision)?);
    if let Some(app) = app {
        // Always invalidate existing windows, even if another recovery already
        // cleared selection or only a transient preview was present.
        publish(app, &path, &snapshot);
    }
    Ok(())
}

#[derive(Serialize)]
struct ThemePackageChoices {
    filename: String,
    themes: Vec<AuthorFileV2>,
}

#[derive(Serialize)]
pub struct ThemeImportResult {
    snapshot: Option<AppearanceSnapshot>,
    applied: Option<String>,
    packages: Vec<ThemePackageChoices>,
}

enum FileImport {
    Vesta(String),
    VsCode(AuthorFileV2),
}

#[tauri::command]
pub async fn import_dropped_author_themes(
    app: tauri::AppHandle,
    paths: Vec<PathBuf>,
    expected_revision: u64,
) -> Result<ThemeImportResult, String> {
    if paths.is_empty() || paths.len() > 16 {
        return Err("Drop between 1 and 16 theme files".into());
    }
    blocking(move || {
        let mut contents = Vec::with_capacity(paths.len());
        let mut packages = Vec::new();
        for path in paths {
            let metadata =
                std::fs::symlink_metadata(&path).map_err(|_| "Could not open theme file")?;
            let extension = path
                .extension()
                .and_then(|ext| ext.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            if !metadata.is_file() {
                return Err("Choose a theme file".into());
            }
            let filename = path.file_name().unwrap_or_default().to_string_lossy();
            match extension.as_str() {
                "vsix" => {
                    let themes = vscode::package_themes(store::bounded_read(
                        &path,
                        vscode::MAX_VSIX_INPUT,
                    )?)?;
                    if themes.len() == 1 && !themes[0].has_vscode_pair() {
                        contents.extend(themes.into_iter().map(FileImport::VsCode));
                    } else {
                        packages.push(ThemePackageChoices {
                            filename: filename.into_owned(),
                            themes,
                        });
                    }
                }
                "vestatheme" | "css" | "json" | "jsonc" => {
                    let bytes = store::bounded_read(&path, store::MAX_INPUT)?;
                    let text = String::from_utf8(bytes).map_err(|_| "Theme file must be UTF-8")?;
                    let vesta = matches!(extension.as_str(), "vestatheme" | "css")
                        || serde_json::from_str::<serde_json::Value>(
                            text.trim_start_matches('\u{feff}'),
                        )
                        .is_ok_and(|value| value["type"] == "vesta-theme");
                    contents.push(if vesta {
                        FileImport::Vesta(text)
                    } else {
                        FileImport::VsCode(vscode::loose_theme(&text, &filename)?)
                    });
                }
                _ => return Err("Choose a Vesta, CSS or VS Code theme file".into()),
            }
        }
        let applied = contents.iter().rev().find_map(|file| match file {
            FileImport::VsCode(theme) => Some(theme.name.clone()),
            FileImport::Vesta(_) => None,
        });
        let snapshot = if contents.is_empty() {
            None
        } else {
            let import = |state: &mut Store| {
                for file in contents {
                    match file {
                        FileImport::Vesta(text) => state.import(&text)?,
                        FileImport::VsCode(theme) => state.import_vscode(theme)?,
                    }
                }
                Ok(())
            };
            Some(if applied.is_some() {
                undoable(&app, expected_revision, |state| {
                    import(state).map(|_| Change::Selected)
                })?
            } else {
                mutate(&app, expected_revision, import)?
            })
        };
        Ok(ThemeImportResult {
            snapshot,
            applied,
            packages,
        })
    })
    .await
}

#[tauri::command]
pub async fn import_vscode_theme_choice(
    app: tauri::AppHandle,
    theme: AuthorFileV2,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        undoable(&app, expected_revision, |state| {
            state.import_vscode(theme)?;
            Ok(Change::Selected)
        })
    })
    .await
}

/// What an undo puts back, besides the theme that was selected.
enum Change {
    Selected,
    Removed((usize, store::Entry)),
    Created(String),
}
type Undo = (u64, Instant, String, Change);
static UNDO: LazyLock<Mutex<HashMap<PathBuf, Undo>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn undoable(
    app: &tauri::AppHandle,
    expected: u64,
    operation: impl FnOnce(&mut Store) -> Result<Change, String>,
) -> Result<AppearanceSnapshot, String> {
    let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
    let path = root()?;
    let mut state = checked_store(&path, expected)?;
    let previous = state.snapshot().selected;
    let change = operation(&mut state)?;
    let snapshot = state.persist(&path)?;
    UNDO.lock().map_err(|e| e.to_string())?.insert(
        path.clone(),
        (
            snapshot.revision,
            Instant::now() + Duration::from_secs(10),
            previous,
            change,
        ),
    );
    publish(app, &path, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub async fn remove_author_theme(
    app: tauri::AppHandle,
    id: String,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        undoable(&app, expected_revision, |s| {
            s.remove(&id).map(Change::Removed)
        })
    })
    .await
}

#[tauri::command]
pub async fn select_author_theme(
    app: tauri::AppHandle,
    id: String,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        undoable(&app, expected_revision, |s| {
            if s.has_css(&id)? {
                return Err("This theme needs a preview before it can be kept".into());
            }
            s.select(&id)?;
            Ok(Change::Selected)
        })
    })
    .await
}

#[tauri::command]
pub async fn undo_author_theme_change(
    app: tauri::AppHandle,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
        let path = root()?;
        let mut state = checked_store(&path, expected_revision)?;
        let mut undo = UNDO.lock().map_err(|e| e.to_string())?;
        let (_, _, previous, change) = undo
            .get(&path)
            .filter(|(revision, deadline, ..)| {
                *revision == expected_revision && *deadline > Instant::now()
            })
            .ok_or("This change can no longer be undone")?;
        match change {
            Change::Selected => state.select(previous)?,
            Change::Removed(removed) => state.undo_removal(removed.clone(), previous)?,
            Change::Created(id) => {
                state.remove(id)?;
                state.select(previous)?;
            }
        }
        let snapshot = state.persist(&path)?;
        undo.remove(&path);
        drop(undo);
        publish(&app, &path, &snapshot);
        Ok(snapshot)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemixResult {
    id: String,
    snapshot: AppearanceSnapshot,
}

/// Copy a theme. With `select` (Make it your own) the copy of the applied theme is also applied, and
/// one undo takes both back. It looks exactly like the theme on screen, so CSS needs no new preview.
#[tauri::command]
pub async fn remix_author_theme(
    app: tauri::AppHandle,
    id: String,
    builtin_name: Option<String>,
    select: bool,
    expected_revision: u64,
) -> Result<RemixResult, String> {
    blocking(move || {
        let mut created = String::new();
        let snapshot = if select {
            undoable(&app, expected_revision, |state| {
                if state.snapshot().selected != id {
                    return Err("The selected theme changed".into());
                }
                created = state.remix(&id, builtin_name)?;
                state.select(&created)?;
                Ok(Change::Created(created.clone()))
            })?
        } else {
            mutate(&app, expected_revision, |state| {
                created = state.remix(&id, builtin_name)?;
                Ok(())
            })?
        };
        Ok(RemixResult {
            id: created,
            snapshot,
        })
    })
    .await
}

/// Paint one of the person's own themes. Built-in and imported themes are never edited.
#[tauri::command]
pub async fn paint_author_theme(
    app: tauri::AppHandle,
    id: String,
    recipe: super::author_theme_v2::AuthorFileV2,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || mutate(&app, expected_revision, |s| s.paint(&id, recipe))).await
}

#[tauri::command]
pub async fn rename_author_theme(
    app: tauri::AppHandle,
    id: String,
    name: String,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || mutate(&app, expected_revision, |s| s.rename(&id, &name))).await
}

/// Keep personal tweaks for a theme without a copy. None clears them (Reset).
#[tauri::command]
pub async fn tweak_author_theme(
    app: tauri::AppHandle,
    id: String,
    tweaks: Option<super::author_theme_v2::Tweaks>,
    expected_revision: u64,
) -> Result<AppearanceSnapshot, String> {
    blocking(move || {
        mutate(&app, expected_revision, |s| {
            s.tweak(&id, tweaks.unwrap_or_default())
        })
    })
    .await
}

#[tauri::command]
pub async fn export_author_theme(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    portable: Option<super::author_theme_v2::AuthorFileV2>,
    expected_revision: u64,
) -> Result<bool, String> {
    let (name, bytes) = blocking(move || {
        let _guard = AUTHORITY.lock().map_err(|e| e.to_string())?;
        checked_store(&root()?, expected_revision)?.export(&id, portable)
    })
    .await?;
    let filename = name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let (send, receive) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_parent(&window)
        .set_title("Export theme")
        .add_filter("Vesta theme", &["vestatheme"])
        .set_file_name(format!("{filename}.vestatheme"))
        .save_file(move |path| {
            let _ = send.send(path);
        });
    let Some(path) = receive.await.map_err(|e| e.to_string())? else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    if !path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("vestatheme"))
    {
        return Err("The export filename must end in .vestatheme".into());
    }
    blocking(move || {
        store::write_atomic(&path, &bytes, true)?;
        Ok(true)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn corrupt_fallback_and_reset_advance_past_every_inflight_snapshot() {
        let _guard = AUTHORITY.lock().unwrap();
        let root = tempfile::tempdir().unwrap();
        let path = root.path().to_owned();
        let mut state = Store::read(&path).unwrap();
        state.revision = 8;
        let old_response = state.persist(&path).unwrap();
        observe(&path, old_response.clone());
        std::fs::write(path.join(store::FILE), "corrupt").unwrap();
        let fallback = authoritative_snapshot(&path);
        assert_eq!(old_response.revision, 9);
        assert_eq!(fallback.revision, 10);
        assert_eq!(fallback.selected, store::DEFAULT_ID);
        assert!(fallback.warning.is_some());
        assert_eq!(authoritative_snapshot(&path).revision, 10);
        let reset = store::reset(&path, fallback.revision, fallback.revision).unwrap();
        observe(&path, reset.clone());
        assert_eq!(reset.revision, 11);
        assert_eq!(authoritative_snapshot(&path).revision, 11);
        assert!(old_response.revision < reset.revision);
    }
    #[test]
    fn native_ticket_rejects_timeout_stale_revision_and_other_owners() {
        let now = Instant::now();
        let p = Preview {
            token: "ticket".into(),
            id: "id".into(),
            revision: 4,
            owner: "main".into(),
            deadline: now + Duration::from_secs(1),
        };
        assert!(committable(&p, "ticket", "main", 4, now));
        assert!(!committable(&p, "ticket", "other", 4, now));
        assert!(!committable(&p, "other", "main", 4, now));
        assert!(!committable(&p, "ticket", "main", 5, now));
        assert!(!committable(&p, "ticket", "main", 4, p.deadline));
        assert!(!committable(
            &p,
            "ticket",
            "main",
            4,
            p.deadline + Duration::from_secs(60)
        ));
    }
}
