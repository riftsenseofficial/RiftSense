//! Transparent, always-on-top, click-through overlay window.
//!
//! One window, created lazily on first use, shared by every overlay (LoL now, TFT in Step 6):
//! the React side (overlay.html) decides WHAT to draw; this module only owns the window.
//!
//! League must run in "Borderless" or "Windowed" mode: a transparent window cannot draw over
//! exclusive fullscreen.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "overlay";

pub struct OverlayState {
    click_through: Mutex<bool>,
    preview: Mutex<bool>,
}

impl OverlayState {
    pub fn new() -> Self {
        Self {
            click_through: Mutex::new(true),
            preview: Mutex::new(false),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayInfo {
    pub visible: bool,
    pub click_through: bool,
    pub preview: bool,
}

fn info(app: &AppHandle) -> OverlayInfo {
    let st = app.state::<OverlayState>();
    OverlayInfo {
        visible: app
            .get_webview_window(LABEL)
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false),
        click_through: st.click_through.lock().map(|g| *g).unwrap_or(true),
        preview: st.preview.lock().map(|g| *g).unwrap_or(false),
    }
}

fn broadcast(app: &AppHandle) {
    let _ = app.emit("overlay:state", info(app));
}

/// Create the window if needed and cover the primary monitor with it.
fn ensure(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    let w = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("overlay.html".into()))
        .title("Overlay")
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;

    if let Ok(Some(m)) = w.primary_monitor() {
        let _ = w.set_position(*m.position());
        let _ = w.set_size(*m.size());
    }
    // Click-through from the start: the HUD must never steal mouse input from the game.
    w.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
    // AI Voice Coach push-to-talk: the overlay can never show WebView2's mic prompt, so allow it here.
    crate::mic::allow_microphone(&w);
    Ok(w)
}

fn apply_click_through(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let w = ensure(app)?;
    w.set_ignore_cursor_events(enabled).map_err(|e| e.to_string())?;
    if let Ok(mut c) = app.state::<OverlayState>().click_through.lock() {
        *c = enabled;
    }
    broadcast(app);
    Ok(())
}

pub fn show(app: &AppHandle) -> Result<(), String> {
    let w = ensure(app)?;
    w.show().map_err(|e| e.to_string())?;
    let _ = w.set_always_on_top(true);
    broadcast(app);
    Ok(())
}

pub fn hide(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        w.hide().map_err(|e| e.to_string())?;
    }
    broadcast(app);
    Ok(())
}

pub fn toggle_visible(app: &AppHandle) {
    let _ = if info(app).visible { hide(app) } else { show(app) };
}

pub fn toggle_click_through(app: &AppHandle) {
    let next = !info(app).click_through;
    let _ = show(app).and_then(|_| apply_click_through(app, next));
}

// ------------------------------------------------------------------ commands

#[tauri::command]
pub fn overlay_show(app: AppHandle) -> Result<(), String> {
    show(&app)
}

#[tauri::command]
pub fn overlay_hide(app: AppHandle) -> Result<(), String> {
    hide(&app)
}

#[tauri::command]
pub fn overlay_set_click_through(app: AppHandle, enabled: bool) -> Result<(), String> {
    apply_click_through(&app, enabled)
}

/// Preview mode: the overlay draws synthetic game data so it can be tested outside a match.
#[tauri::command]
pub fn overlay_set_preview(app: AppHandle, state: State<'_, OverlayState>, enabled: bool) -> Result<(), String> {
    if let Ok(mut p) = state.preview.lock() {
        *p = enabled;
    }
    if enabled {
        show(&app)?;
    } else {
        hide(&app)?;
    }
    broadcast(&app);
    Ok(())
}

#[tauri::command]
pub fn overlay_state(app: AppHandle) -> OverlayInfo {
    info(&app)
}
