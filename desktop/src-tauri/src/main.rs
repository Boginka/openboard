//! The Planner desktop app: a window over the planner's calls, plus what runs beside it: the tray,
//! the quick-add hotkey, deadline notifications, a daily backup, and a watch for changes made
//! by the `openboard` command or its MCP server on the same file.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use chrono::{Local, Timelike};
use openboard_core::ProjectStore;
use serde_json::Value;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

/// Opens quick add from anywhere in Windows.
const QUICK_ADD_SHORTCUT: &str = "ctrl+shift+space";
/// Backups kept in the Backups folder beside the store.
const BACKUPS_KEPT: usize = 14;

struct Planner {
    store: Arc<ProjectStore>,
    backups: PathBuf,
}

#[tauri::command]
fn api(state: State<'_, Planner>, cmd: String, args: Value) -> Result<Value, String> {
    planner_api::call(&state.store, &cmd, &args)
}

/// Writes today's backup now, and returns the folder it's in.
#[tauri::command]
fn backup_now(state: State<'_, Planner>) -> Result<String, String> {
    write_backup(&state.store, &state.backups, true)?;
    Ok(state.backups.to_string_lossy().into_owned())
}

fn store_path(app: &AppHandle) -> PathBuf {
    if let Ok(path) = std::env::var("PLANNER_STORE") {
        return PathBuf::from(path);
    }
    let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    dir.join("Planner.sqlite")
}

/// One JSON export a day, the last `BACKUPS_KEPT` kept.
fn write_backup(store: &ProjectStore, dir: &PathBuf, force: bool) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("Planner-{}.json", Local::now().format("%Y-%m-%d")));
    if file.exists() && !force {
        return Ok(());
    }
    let json = store.export_json().map_err(|e| e.to_string())?;
    std::fs::write(&file, json).map_err(|e| e.to_string())?;
    let mut old: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("Planner-")))
        .collect();
    old.sort();
    while old.len() > BACKUPS_KEPT {
        let _ = std::fs::remove_file(old.remove(0));
    }
    Ok(())
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn quick_add(app: &AppHandle) {
    show_window(app);
    let _ = app.emit("quick-add", ());
}

/// Every minute: deadline and start reminders that are due. Every second: whether another
/// program wrote to the store, so the window reloads.
fn watch(app: AppHandle, store: Arc<ProjectStore>) {
    std::thread::spawn(move || {
        let mut version = store.data_version().unwrap_or_default();
        let mut tick = 0u32;
        loop {
            if tick.is_multiple_of(60) {
                let now = Local::now();
                let today = now.format("%Y-%m-%d").to_string();
                if let Ok(reminders) = store.due_reminders(today, now.hour()) {
                    for reminder in reminders {
                        let _ = app.notification().builder().title(&reminder.title).body(&reminder.body).show();
                    }
                }
            }
            if let Ok(now) = store.data_version()
                && now != version
            {
                version = now;
                let _ = app.emit("data-changed", ());
            }
            tick = tick.wrapping_add(1);
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        quick_add(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let path = store_path(&handle);
            let store = ProjectStore::open(path.to_string_lossy().into_owned())?;
            store.set_actor("planner");
            let backups = path.parent().map(|p| p.join("Backups")).unwrap_or_else(|| PathBuf::from("Backups"));
            if let Err(error) = write_backup(&store, &backups, false) {
                eprintln!("backup: {error}");
            }
            watch(handle.clone(), store.clone());
            app.manage(Planner { store, backups });

            if let Err(error) = app.global_shortcut().register(QUICK_ADD_SHORTCUT) {
                eprintln!("quick add hotkey: {error}");
            }

            let open = MenuItem::with_id(app, "open", "Open Planner", true, None::<&str>)?;
            let add = MenuItem::with_id(app, "add", "Quick add…\tCtrl+Shift+Space", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Planner", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open, &add, &separator, &quit])?;
            let mut tray =
                TrayIconBuilder::with_id("planner").tooltip("Planner").menu(&menu).show_menu_on_left_click(false);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(|app, event| match event.id.as_ref() {
                "open" => show_window(app),
                "add" => quick_add(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } =
                    event
                {
                    show_window(tray.app_handle());
                }
            })
            .build(app)?;
            Ok(())
        })
        // Closing the window keeps the app in the tray, so reminders still go out.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![api, backup_now])
        .run(tauri::generate_context!())
        .expect("error while running Planner");
}
