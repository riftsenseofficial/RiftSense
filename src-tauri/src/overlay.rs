use crate::{
    builds::BuildPreview,
    client_session::{Activity, ClientState, Mode},
    commands::database,
    db::{DbState, OverlayWidget, ScenarioData},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const LABEL: &str = "overlay";
const EVENT: &str = "riftsense-overlay";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OverlaySession {
    name: String,
    kind: String,
    data: ScenarioData,
    clock_started_at: DateTime<Utc>,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayFrame {
    revision: u64,
    widgets: Vec<OverlayWidget>,
    session: Option<OverlaySession>,
    activity: Activity,
    mode: Mode,
    build: Option<BuildPreview>,
    click_through: bool,
}

#[derive(Default)]
pub struct OverlayState(Mutex<OverlayFrame>);

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        return Ok(());
    }
    Err("Overlay controls are available in the main window.".into())
}

#[tauri::command]
pub fn read_overlay(state: State<'_, OverlayState>) -> Result<OverlayFrame, String> {
    Ok(state
        .0
        .lock()
        .map_err(|_| "Overlay state is unavailable.")?
        .clone())
}

#[tauri::command]
pub fn publish_overlay(
    window: WebviewWindow,
    app: AppHandle,
    db: State<'_, DbState>,
    state: State<'_, OverlayState>,
    client: State<'_, ClientState>,
    revision: u64,
    session: Option<OverlaySession>,
    build: Option<BuildPreview>,
) -> Result<(), String> {
    main_window(&window)?;
    if build.as_ref().is_some_and(|build| !build.is_valid()) {
        return Err("Invalid overlay build preview.".into());
    }
    if let Some(session) = &session {
        if !(1..=60).contains(&session.name.trim().chars().count())
            || !["Draft", "Live", "Overlay"].contains(&session.kind.as_str())
        {
            return Err("Invalid Test Lab overlay session.".into());
        }
        session.data.validate().map_err(|error| error.to_string())?;
    }
    let (click_through, widgets) = database(&db)?
        .overlay_configuration()
        .map_err(|error| error.to_string())?;
    let activity = client.activity()?;
    let mode = Mode::resolve(session.is_some(), &activity);
    let (frame, click_mode_changed) = {
        let mut frame = state
            .0
            .lock()
            .map_err(|_| "Overlay state is unavailable.")?;
        if revision <= frame.revision {
            return Ok(());
        }
        let click_mode_changed = frame.click_through != click_through;
        *frame = OverlayFrame {
            revision,
            widgets,
            session,
            activity,
            mode,
            build,
            click_through,
        };
        (frame.clone(), click_mode_changed)
    };
    if let Some(overlay) = app.get_webview_window(LABEL) {
        let click_through = frame.click_through;
        app.emit_to(LABEL, EVENT, frame)
            .map_err(|error| error.to_string())?;
        if click_mode_changed && overlay.is_visible().map_err(|error| error.to_string())? {
            overlay
                .set_ignore_cursor_events(click_through)
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn save_click_through(
    window: WebviewWindow,
    db: State<'_, DbState>,
    enabled: bool,
) -> Result<(), String> {
    main_window(&window)?;
    database(&db)?
        .set_overlay_click_through(enabled)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn toggle_overlay(
    window: WebviewWindow,
    app: AppHandle,
    db: State<'_, DbState>,
) -> Result<bool, String> {
    main_window(&window)?;
    let existing = app.get_webview_window(LABEL);
    if let Some(overlay) = &existing {
        if overlay.is_visible().map_err(|error| error.to_string())? {
            overlay.hide().map_err(|error| error.to_string())?;
            return Ok(false);
        }
    }
    let (click_through, _) = database(&db)?
        .overlay_configuration()
        .map_err(|error| error.to_string())?;
    let overlay = if let Some(overlay) = existing {
        overlay
    } else {
        let scale = window
            .current_monitor()
            .ok()
            .flatten()
            .map_or(1.0, |monitor| {
                let scale_factor = monitor.scale_factor();
                let width = f64::from(monitor.size().width) / scale_factor;
                let height = f64::from(monitor.size().height) / scale_factor;
                (width / 1280.0).min(height / 720.0).min(1.0)
            });
        WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("index.html".into()))
            .title("RiftSense Overlay")
            .inner_size(1280.0 * scale, 720.0 * scale)
            .center()
            .resizable(false)
            .decorations(false)
            .shadow(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .focusable(false)
            .focused(false)
            .visible(false)
            .build()
            .map_err(|error| error.to_string())?
    };
    // The GTK input region exists only after the native window is shown.
    overlay.show().map_err(|error| error.to_string())?;
    overlay
        .set_ignore_cursor_events(click_through)
        .map_err(|error| error.to_string())?;
    Ok(true)
}
