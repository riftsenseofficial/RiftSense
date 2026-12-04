//! System tray (v2.1.0).
//!
//! * The X button of the main window hides it to the tray next to the clock instead of quitting:
//!   pollers, the overlay and Live Sync keep running. "Quit" in the tray menu really exits.
//! * Left click / double click on the tray icon (or "Open RiftSense") brings the window back.
//! * When the League client starts while the window is hidden or minimized, the window opens by
//!   itself (`on_client_connected`, called by the LCU poller).
//! * Menu texts follow the app language (`tray_set_lang`, sent by the main window).
//! * `game_exclusive_fullscreen`: is a Direct3D app (the game) in EXCLUSIVE fullscreen right now?
//!   Overlays can't draw over it, so the main window warns the player (Borderless works).

use std::sync::Mutex;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Runtime, WindowEvent, Wry,
};

pub const MAIN: &str = "main";
const TRAY_ID: &str = "riftsense-tray";
const OPEN_ID: &str = "tray-open";
const QUIT_ID: &str = "tray-quit";

/// The two menu items, kept so their text can follow the app language.
pub struct TrayMenu {
    open: Mutex<Option<MenuItem<Wry>>>,
    quit: Mutex<Option<MenuItem<Wry>>>,
}

impl TrayMenu {
    pub fn new() -> Self {
        Self { open: Mutex::new(None), quit: Mutex::new(None) }
    }
}

fn texts(lang: &str) -> (&'static str, &'static str, &'static str) {
    if lang == "sr" {
        ("Otvori RiftSense", "Izađi iz RiftSense", "RiftSense radi u pozadini")
    } else {
        ("Open RiftSense", "Quit RiftSense", "RiftSense is running in the background")
    }
}

/// Show, un-minimize and focus the main window.
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Builds the tray icon. Called once from `setup`.
pub fn create(app: &AppHandle<Wry>) -> tauri::Result<()> {
    let (open_t, quit_t, tip) = texts("en");
    let open = MenuItem::with_id(app, OPEN_ID, open_t, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ID, quit_t, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &sep, &quit])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip(tip)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_ID => show_main(app),
            QUIT_ID => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }
            | TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } => show_main(tray.app_handle()),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;

    let state = app.state::<TrayMenu>();
    *state.open.lock().unwrap_or_else(|e| e.into_inner()) = Some(open);
    *state.quit.lock().unwrap_or_else(|e| e.into_inner()) = Some(quit);
    Ok(())
}

/// Main window: X hides it to the tray instead of closing the app.
pub fn on_window_event(window: &tauri::Window<Wry>, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = window.hide();
    }
}

/// The League client just came up (LCU connected after being away): open the window if the
/// player had it in the tray or minimized. Never steals focus while it is already on screen.
pub fn on_client_connected<R: Runtime>(app: &AppHandle<R>) {
    let Some(w) = app.get_webview_window(MAIN) else {
        return;
    };
    let hidden = !w.is_visible().unwrap_or(true);
    let minimized = w.is_minimized().unwrap_or(false);
    if hidden || minimized {
        let _ = w.show();
        let _ = w.unminimize();
    }
}

#[tauri::command]
pub fn tray_set_lang(app: AppHandle<Wry>, lang: String) {
    let (open_t, quit_t, tip) = texts(&lang);
    let state = app.state::<TrayMenu>();
    if let Some(item) = state.open.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        let _ = item.set_text(open_t);
    }
    if let Some(item) = state.quit.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        let _ = item.set_text(quit_t);
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(tip));
    }
}

/// True while a Direct3D app (the game) runs in EXCLUSIVE fullscreen on this PC.
#[tauri::command]
pub fn game_exclusive_fullscreen() -> bool {
    exclusive_fullscreen()
}

#[cfg(windows)]
fn exclusive_fullscreen() -> bool {
    /// QUERY_USER_NOTIFICATION_STATE::QUNS_RUNNING_D3D_FULL_SCREEN
    const QUNS_RUNNING_D3D_FULL_SCREEN: i32 = 3;
    #[link(name = "shell32")]
    extern "system" {
        fn SHQueryUserNotificationState(state: *mut i32) -> i32;
    }
    let mut state = 0i32;
    // SAFETY: plain out-parameter call into shell32; `state` lives for the whole call.
    let hr = unsafe { SHQueryUserNotificationState(&mut state) };
    hr >= 0 && state == QUNS_RUNNING_D3D_FULL_SCREEN
}

#[cfg(not(windows))]
fn exclusive_fullscreen() -> bool {
    false
}
