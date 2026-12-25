//! Transparent, always-on-top, click-through overlay window.
//!
//! One window, shared by every overlay module (LoL and TFT): the React side (overlay.html)
//! decides WHAT to draw; this module only owns the window.
//!
//! Production (`tauri build`) fixes:
//! * Every command that may CREATE the window is `async`. A synchronous Tauri command runs on the
//!   main thread, and creating a WebView2 window from there deadlocks on Windows (the call never
//!   returns, so the Preview button did nothing in the installed app).
//! * Global-shortcut handlers hand their work to the async runtime for the same reason.
//! * On Windows the window gets WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE and is shown with
//!   SW_SHOWNOACTIVATE + HWND_TOPMOST: it never steals focus from League, and it is re-asserted
//!   as topmost every 2 s while visible (League re-orders its window when it gains focus).
//!
//! * Click-through = WS_EX_TRANSPARENT | WS_EX_LAYERED (set explicitly, on top of Tauri's own
//!   `set_ignore_cursor_events`): every mouse click goes straight to the game underneath.
//!
//! The window is game-agnostic: every supported game (LoL, TFT, future ones) draws into it. A game
//! only needs a borderless/windowed mode; see `gamecfg.rs`, which detects and fixes that per game.

use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

pub const LABEL: &str = "overlay";

/// How long a single-module "Test live on screen" stays up.
const TEST_SECONDS: u64 = 15;
/// v2.5.0 "Testiraj overlay" sandbox (all In-Game Overlay paket components, draggable).
const PACK_TEST: &str = "pack";
/// The sandbox is stopped by the user; this is only a safety net.
const PACK_SECONDS: u64 = 600;

/// Fixed app hotkeys (registered in lib.rs); a module hotkey may not reuse them.
pub const RESERVED_HOTKEYS: [&str; 3] = ["Alt+O", "Alt+Shift+O", "Alt+V"];

pub struct OverlayState {
    click_through: Mutex<bool>,
    preview: Mutex<bool>,
    /// Module id under test (only that module is drawn, with sample data).
    preview_module: Mutex<Option<String>>,
    /// Bumped on every preview change, so an old auto-stop timer can't end a newer test.
    preview_gen: AtomicU64,
    /// Was the overlay visible (for a real game) before the current test? Then it stays visible.
    visible_before_test: Mutex<bool>,
    /// Per-module toggle hotkeys: shortcut id -> (shortcut, module id).
    module_hotkeys: Mutex<HashMap<u32, (Shortcut, String)>>,
}

impl OverlayState {
    pub fn new() -> Self {
        Self {
            click_through: Mutex::new(true),
            preview: Mutex::new(false),
            preview_module: Mutex::new(None),
            preview_gen: AtomicU64::new(0),
            visible_before_test: Mutex::new(false),
            module_hotkeys: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayInfo {
    pub visible: bool,
    pub click_through: bool,
    pub preview: bool,
    pub preview_module: Option<String>,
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
        preview_module: st.preview_module.lock().ok().and_then(|g| g.clone()),
    }
}

fn broadcast(app: &AppHandle) {
    let _ = app.emit("overlay:state", info(app));
}

/// Cover the monitor League's game window is on (multi-monitor setups, portrait second screens);
/// before the game window exists: the League client's monitor, then the primary monitor.
fn fit_to_monitor(w: &WebviewWindow) {
    if let Some((x, y, width, height)) = win::league_monitor_rect() {
        let pos = tauri::PhysicalPosition::new(x, y);
        let size = tauri::PhysicalSize::new(width, height);
        if w.outer_position().ok() != Some(pos) {
            let _ = w.set_position(pos);
        }
        if w.outer_size().ok() != Some(size) {
            let _ = w.set_size(size);
        }
        return;
    }
    let monitor = w
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| w.current_monitor().ok().flatten());
    if let Some(m) = monitor {
        let _ = w.set_position(*m.position());
        let _ = w.set_size(*m.size());
    }
}

/// Create the window if needed. Never call this from a synchronous command or directly from an
/// event-loop callback (see the module docs): go through the async commands / `spawn_*` helpers.
fn ensure(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    let mut b = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("overlay.html".into()));
    // Windows that share a WebView2 data folder must have the same browser arguments. Only the
    // end-to-end test build sets any (scripts/e2e/build.mjs).
    if let Some(args) = app.config().app.windows.first().and_then(|m| m.additional_browser_args.as_deref()) {
        b = b.additional_browser_args(args);
    }
    let w = b
        .title("RiftSense Overlay")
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

    fit_to_monitor(&w);
    win::make_tool_window(&w);
    // Click-through from the start: the HUD must never steal mouse input from the game.
    w.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
    win::set_click_through(&w, true);
    if let Ok(mut c) = app.state::<OverlayState>().click_through.lock() {
        *c = true;
    }
    // AI Voice Coach push-to-talk: the overlay can never show WebView2's mic prompt, so allow it here.
    crate::mic::allow_microphone(&w);
    // Reload the overlay page by itself if WebView2's renderer dies (e.g. after sleep).
    crate::crash::watch_webview(&w);
    Ok(w)
}

fn apply_click_through(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let w = ensure(app)?;
    w.set_ignore_cursor_events(enabled).map_err(|e| e.to_string())?;
    win::set_click_through(&w, enabled);
    if let Ok(mut c) = app.state::<OverlayState>().click_through.lock() {
        *c = enabled;
    }
    broadcast(app);
    Ok(())
}

pub fn show(app: &AppHandle) -> Result<(), String> {
    let w = ensure(app)?;
    fit_to_monitor(&w);
    if !win::show_no_activate(&w) {
        w.show().map_err(|e| e.to_string())?;
    }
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

fn set_preview(app: &AppHandle, enabled: bool, module: Option<String>) -> Result<(), String> {
    let st = app.state::<OverlayState>();
    let gen = st.preview_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let was_preview = st.preview.lock().map(|p| *p).unwrap_or(false);
    if enabled && !was_preview {
        let visible = info(app).visible;
        if let Ok(mut v) = st.visible_before_test.lock() {
            *v = visible;
        }
    }
    if let Ok(mut p) = st.preview.lock() {
        *p = enabled;
    }
    let is_test = enabled && module.is_some();
    let is_pack = enabled && module.as_deref() == Some(PACK_TEST);
    let was_pack = st.preview_module.lock().map(|m| m.as_deref() == Some(PACK_TEST)).unwrap_or(false);
    if let Ok(mut m) = st.preview_module.lock() {
        *m = if enabled { module } else { None };
    }

    if enabled {
        show(app)?;
        // Sandbox: panels must take the mouse so they can be dragged.
        if is_pack {
            apply_click_through(app, false)?;
        } else if was_pack {
            apply_click_through(app, true)?;
        }
    } else if st.visible_before_test.lock().map(|v| *v).unwrap_or(false) {
        // The overlay was already up for a real game: leave it up.
        broadcast(app);
    } else {
        hide(app)?;
    }

    // Leaving the sandbox: back to click-through, so the game gets the mouse again.
    if !enabled && was_pack {
        let _ = apply_click_through(app, true);
    }

    // A single-module test ends by itself (the sandbox after PACK_SECONDS, normally the user stops it).
    if is_test {
        let secs = if is_pack { PACK_SECONDS } else { TEST_SECONDS };
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(secs)).await;
            if app.state::<OverlayState>().preview_gen.load(Ordering::SeqCst) == gen {
                let _ = set_preview(&app, false, None);
            }
        });
    }
    Ok(())
}

// --------------------------------------------------------------- hotkey entry points

/// Alt+Shift+O. Runs on the async runtime, never on the event-loop thread.
pub fn spawn_toggle_visible(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = if info(&app).visible { hide(&app) } else { show(&app) };
    });
}

/// Alt+O.
pub fn spawn_toggle_click_through(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let next = !info(&app).click_through;
        let _ = show(&app).and_then(|_| apply_click_through(&app, next));
    });
}

impl OverlayState {
    pub fn has_hotkey(&self, id: u32) -> bool {
        self.module_hotkeys.lock().is_ok_and(|m| m.contains_key(&id))
    }
}

/// A per-module hotkey was pressed: the main window owns the settings and flips the switch.
/// Returns true when `shortcut` is one of ours.
pub fn handle_module_hotkey(app: &AppHandle, shortcut: &Shortcut) -> bool {
    let module = app
        .state::<OverlayState>()
        .module_hotkeys
        .lock()
        .ok()
        .and_then(|m| m.get(&shortcut.id()).map(|(_, id)| id.clone()));
    match module {
        Some(id) => {
            let _ = app.emit("overlay:module-hotkey", serde_json::json!({ "id": id }));
            true
        }
        None => false,
    }
}

/// Keeps the visible overlay above League (it re-orders its window when it gets focus).
pub fn spawn_keep_on_top(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(2));
        loop {
            tick.tick().await;
            if let Some(w) = app.get_webview_window(LABEL) {
                if w.is_visible().unwrap_or(false) {
                    // The game may start on (or be dragged to) another monitor: follow it.
                    fit_to_monitor(&w);
                    win::reassert_topmost(&w);
                }
            }
        }
    });
}

// ------------------------------------------------------------------ commands

#[tauri::command]
pub async fn overlay_show(app: AppHandle) -> Result<(), String> {
    show(&app)
}

#[tauri::command]
pub async fn overlay_hide(app: AppHandle) -> Result<(), String> {
    hide(&app)
}

#[tauri::command]
pub async fn overlay_set_click_through(app: AppHandle, enabled: bool) -> Result<(), String> {
    apply_click_through(&app, enabled)
}

/// Preview mode: the overlay draws synthetic game data so it can be tested outside a match.
#[tauri::command]
pub async fn overlay_set_preview(app: AppHandle, enabled: bool) -> Result<(), String> {
    set_preview(&app, enabled, None)
}

/// "Test live on screen" for ONE module: only that module is drawn, with sample data, for 15 s.
/// `module: null` stops the test.
#[tauri::command]
pub async fn overlay_test_module(app: AppHandle, module: Option<String>) -> Result<(), String> {
    let on = module.is_some();
    set_preview(&app, on, module)
}

#[tauri::command]
pub fn overlay_state(app: AppHandle) -> OverlayInfo {
    info(&app)
}

/// Replace every per-module hotkey. `hotkeys`: module id -> accelerator ("Alt+Shift+1"); empty =
/// none. Returns module id -> error for the ones that could not be registered (invalid, or taken
/// by another app). The others are active.
#[tauri::command]
pub async fn overlay_set_module_hotkeys(
    app: AppHandle,
    state: State<'_, OverlayState>,
    hotkeys: HashMap<String, String>,
) -> Result<HashMap<String, String>, String> {
    let gs = app.global_shortcut();
    let reserved: Vec<u32> = RESERVED_HOTKEYS
        .iter()
        .filter_map(|r| r.parse::<Shortcut>().ok().map(|s| s.id()))
        .collect();
    let mut map = state.module_hotkeys.lock().map_err(|e| e.to_string())?;
    for (_, (sc, _)) in map.drain() {
        let _ = gs.unregister(sc);
    }
    let mut errors = HashMap::new();
    for (module, accel) in hotkeys {
        let accel = accel.trim().to_string();
        if accel.is_empty() {
            continue;
        }
        let sc: Shortcut = match accel.parse() {
            Ok(s) => s,
            Err(e) => {
                errors.insert(module, format!("Invalid hotkey {accel}: {e}"));
                continue;
            }
        };
        if reserved.contains(&sc.id()) || map.contains_key(&sc.id()) {
            errors.insert(module, format!("{accel} is already used by another RiftSense hotkey"));
            continue;
        }
        match gs.register(sc) {
            Ok(()) => {
                map.insert(sc.id(), (sc, module));
            }
            Err(e) => {
                errors.insert(module, format!("{accel} is taken by another app ({e})"));
            }
        }
    }
    Ok(errors)
}

// ------------------------------------------------------------------ Win32 bits

#[cfg(windows)]
mod win {
    use tauri::WebviewWindow;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
    const WS_EX_NOACTIVATE: isize = 0x0800_0000;
    const WS_EX_TRANSPARENT: isize = 0x0000_0020;
    const WS_EX_LAYERED: isize = 0x0008_0000;
    const SW_SHOWNOACTIVATE: i32 = 4;
    const HWND_TOPMOST: isize = -1;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOACTIVATE: u32 = 0x0010;

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongPtrW(hwnd: isize, index: i32) -> isize;
        fn SetWindowLongPtrW(hwnd: isize, index: i32, value: isize) -> isize;
        fn ShowWindow(hwnd: isize, cmd: i32) -> i32;
        fn SetWindowPos(hwnd: isize, after: isize, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
    }

    fn hwnd(w: &WebviewWindow) -> Option<isize> {
        w.hwnd().ok().map(|h| h.0 as isize)
    }

    /// Not in Alt+Tab, never activated: keyboard focus stays in League.
    pub fn make_tool_window(w: &WebviewWindow) {
        if let Some(h) = hwnd(w) {
            unsafe {
                let ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
                SetWindowLongPtrW(h, GWL_EXSTYLE, ex | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
            }
        }
    }

    /// Mouse input passes through to the window below (the game). LAYERED is required for it.
    pub fn set_click_through(w: &WebviewWindow, enabled: bool) {
        if let Some(h) = hwnd(w) {
            unsafe {
                let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED;
                let ex = if enabled { ex | WS_EX_TRANSPARENT } else { ex & !WS_EX_TRANSPARENT };
                SetWindowLongPtrW(h, GWL_EXSTYLE, ex);
            }
        }
    }

    pub fn show_no_activate(w: &WebviewWindow) -> bool {
        let Some(h) = hwnd(w) else { return false };
        unsafe {
            ShowWindow(h, SW_SHOWNOACTIVATE);
            SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        true
    }

    #[repr(C)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    struct MonitorInfo {
        cb_size: u32,
        rc_monitor: Rect,
        rc_work: Rect,
        flags: u32,
    }
    const MONITOR_DEFAULTTONEAREST: u32 = 2;

    #[link(name = "user32")]
    extern "system" {
        fn FindWindowW(class: *const u16, title: *const u16) -> isize;
        fn MonitorFromWindow(hwnd: isize, flags: u32) -> isize;
        fn GetMonitorInfoW(monitor: isize, info: *mut MonitorInfo) -> i32;
        fn IsWindowVisible(hwnd: isize) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Physical rect (x, y, w, h) of the monitor the League game window is on ("RiotWindowClass"),
    /// or the League client window ("RCLIENT") while the game hasn't opened yet.
    pub fn league_monitor_rect() -> Option<(i32, i32, u32, u32)> {
        let targets: [(Option<&str>, Option<&str>); 3] = [
            (Some("RiotWindowClass"), None),
            (None, Some("League of Legends (TM) Client")),
            (Some("RCLIENT"), None),
        ];
        let mut hwnd = 0isize;
        for (class, title) in targets {
            let c = class.map(wide);
            let t = title.map(wide);
            let found = unsafe {
                FindWindowW(
                    c.as_ref().map_or(std::ptr::null(), |c| c.as_ptr()),
                    t.as_ref().map_or(std::ptr::null(), |t| t.as_ptr()),
                )
            };
            if found != 0 && unsafe { IsWindowVisible(found) } != 0 {
                hwnd = found;
                break;
            }
        }
        if hwnd == 0 {
            return None;
        }
        unsafe {
            let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if mon == 0 {
                return None;
            }
            let mut mi = MonitorInfo {
                cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                rc_monitor: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                rc_work: Rect { left: 0, top: 0, right: 0, bottom: 0 },
                flags: 0,
            };
            if GetMonitorInfoW(mon, &mut mi) == 0 {
                return None;
            }
            let r = mi.rc_monitor;
            let (w, h) = (r.right - r.left, r.bottom - r.top);
            (w > 0 && h > 0).then_some((r.left, r.top, w as u32, h as u32))
        }
    }

    pub fn reassert_topmost(w: &WebviewWindow) {
        if let Some(h) = hwnd(w) {
            unsafe {
                SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
    }
}

#[cfg(not(windows))]
mod win {
    use tauri::WebviewWindow;
    pub fn make_tool_window(_w: &WebviewWindow) {}
    pub fn set_click_through(_w: &WebviewWindow, _enabled: bool) {}
    pub fn league_monitor_rect() -> Option<(i32, i32, u32, u32)> {
        None
    }
    pub fn show_no_activate(_w: &WebviewWindow) -> bool {
        false
    }
    pub fn reassert_topmost(w: &WebviewWindow) {
        let _ = w.set_always_on_top(true);
    }
}

