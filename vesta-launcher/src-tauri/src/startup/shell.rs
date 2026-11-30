use crate::localization::LocalizationManager;
use crate::utils::config::get_app_config;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState};
#[cfg(not(target_os = "windows"))]
use tauri::webview::Color;
use tauri::Manager;

pub fn initialize(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let os = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    };
    let config = get_app_config()?;

    #[cfg(desktop)]
    if let Err(error) = sync_autostart(app.handle(), config.autostart_enabled) {
        log::warn!("Failed to sync autostart state with config: {}", error);
    }
    if let Err(error) = create_tray(app.handle(), config.show_tray_icon) {
        log::warn!("Failed to initialize tray: {}", error);
    }
    if let Err(error) = crate::commands::app::sync_tray_visibility_with_config(app.handle()) {
        log::warn!(
            "Failed to sync tray visibility with persisted config at startup: {}",
            error
        );
    }

    let window = build_main_window(app, os, &config)?;
    crate::commands::app::set_window_effect(window, "none".to_string(), None).unwrap_or(());

    let args: Vec<String> = std::env::args().collect();
    if args.len() > 1 {
        crate::utils::launch_intents::ingest_launch_args(&args);
    }

    Ok(())
}

fn build_main_window(
    app: &mut tauri::App,
    os: &str,
    config: &crate::utils::config::AppConfig,
) -> Result<tauri::WebviewWindow, tauri::Error> {
    // A small local projection avoids a blank account rail before the first IPC.
    // Failure is recoverable: the frontend retries after rendering. No network here.
    let snapshot_started = std::time::Instant::now();
    let account_summaries = crate::auth::load_account_summaries()
        .map_err(|error| {
            log::warn!("Unable to prepare account display snapshot: {}", error);
            error
        })
        .ok();
    log::debug!(
        "Account display snapshot prepared in {:?}",
        snapshot_started.elapsed()
    );
    let rewrite = app.config().identifier == "com.vesta.launcher.rewrite";
    let appearance = rewrite
        .then(crate::commands::author_themes::startup_appearance)
        .transpose()
        .unwrap_or_else(|error| {
            log::warn!("Unable to prepare startup appearance: {error}");
            None
        });
    let bootstrap = serde_json::json!({
        "snapshot_id": uuid::Uuid::new_v4().to_string(),
        "os": os,
        "config": config,
        "account_summaries": account_summaries,
        "appearance": appearance,
    });
    let native_file_drop_probe = native_file_drop_probe_enabled();
    let native_file_drop_enabled = rewrite || native_file_drop_probe;
    let initialization_script = format!(
        "window.__VESTA_OS__ = {os}; window.__VESTA_BOOTSTRAP__ = {bootstrap}; window.__VESTA_NATIVE_FILE_DROP_PROBE__ = {probe};",
        os = serde_json::to_string(os).expect("serialize startup OS"),
        bootstrap = serde_json::to_string(&bootstrap).expect("serialize startup snapshot"),
        probe = native_file_drop_probe,
    );
    let builder =
        tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
            .initialization_script(&initialization_script)
            .title("Vesta Launcher")
            .inner_size(
                config.last_window_width as f64,
                config.last_window_height as f64,
            )
            .min_inner_size(520_f64, 465_f64)
            .visible(false)
            .transparent(true)
            .decorations(false);
    // The rewrite uses native path delivery exclusively. Preserve the old shell's
    // opt-in probe: enabling Tauri's WebView2 handler there conflicts with HTML5 DnD.
    let builder = if native_file_drop_enabled {
        builder
    } else {
        builder.disable_drag_drop_handler()
    };

    #[cfg(not(target_os = "windows"))]
    let builder = builder.background_color(Color(20, 20, 20, 255));

    #[cfg(target_os = "macos")]
    let builder = builder
        .decorations(true)
        .hidden_title(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay);

    builder.build()
}

/// Stage 0 native file drop probe gate. Debug builds only, and only when
/// VESTA_NATIVE_FILE_DROP_PROBE is exactly "1". Release builds never enable it.
fn native_file_drop_probe_enabled() -> bool {
    cfg!(debug_assertions)
        && matches!(
            std::env::var("VESTA_NATIVE_FILE_DROP_PROBE"),
            Ok(value) if value == "1"
        )
}

fn create_tray(
    app: &tauri::AppHandle,
    show_tray_icon: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let menu = build_tray_menu(app)?;
    let icon = app.default_window_icon().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "default window icon is missing",
        )
    })?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon.clone())
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "linux"))
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_show" => {
                let _ = crate::utils::windows::ensure_main_window_visible(app);
            }
            "tray_hide" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            "tray_quit" => {
                let _ = crate::commands::app::request_guarded_exit(app, "tray-menu");
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            #[cfg(any(target_os = "windows", target_os = "macos"))]
            if let tauri::tray::TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = crate::utils::windows::ensure_main_window_visible(tray.app_handle());
            }
            #[cfg(not(any(target_os = "windows", target_os = "macos")))]
            {
                let _ = (tray, event);
            }
        })
        .build(app)?;

    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_visible(show_tray_icon);
    }
    Ok(())
}

fn build_tray_menu(app: &tauri::AppHandle) -> Result<Menu<tauri::Wry>, Box<dyn std::error::Error>> {
    let localization = app.state::<LocalizationManager>();
    let show = MenuItem::with_id(
        app,
        "tray_show",
        localization.text("shell-tray-show"),
        true,
        None::<&str>,
    )?;
    let hide = MenuItem::with_id(
        app,
        "tray_hide",
        localization.text("shell-tray-hide"),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        "tray_quit",
        localization.text("shell-tray-quit"),
        true,
        None::<&str>,
    )?;
    Ok(Menu::with_items(app, &[&show, &hide, &quit])?)
}

pub fn refresh_tray_menu(app: &tauri::AppHandle) -> Result<(), String> {
    let Some(tray) = app.tray_by_id("main-tray") else {
        return Ok(());
    };
    let menu = build_tray_menu(app).map_err(|error| error.to_string())?;
    tray.set_menu(Some(menu)).map_err(|error| error.to_string())
}

#[cfg(desktop)]
fn sync_autostart(app: &tauri::AppHandle, should_enable: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;

    let manager = app.autolaunch();
    let is_enabled = manager
        .is_enabled()
        .map_err(|error| format!("Failed to get autostart status: {}", error))?;
    if should_enable == is_enabled {
        return Ok(());
    }

    if should_enable {
        manager
            .enable()
            .map_err(|error| format!("Failed to enable autostart: {}", error))
    } else {
        manager
            .disable()
            .map_err(|error| format!("Failed to disable autostart: {}", error))
    }
}
