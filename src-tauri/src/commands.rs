use crate::{
    db::{AppData, AppSettings, Champion, Database, DbState, OverlayWidget, RiotId, Scenario},
    draft::{self, Board, Review},
    telemetry::{TelemetrySnapshot, TelemetryState},
};
use chrono::{DateTime, Utc};
use std::sync::MutexGuard;
use tauri::State;

pub(crate) fn database(state: &DbState) -> Result<MutexGuard<'_, Database>, String> {
    state
        .0
        .lock()
        .map_err(|_| "Local database is unavailable.".to_owned())
}

#[tauri::command]
pub fn read_app_data(state: State<'_, DbState>) -> Result<AppData, String> {
    database(&state)?.read().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_settings(state: State<'_, DbState>, settings: AppSettings) -> Result<(), String> {
    database(&state)?
        .save_settings(settings)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_riot_id(
    state: State<'_, DbState>,
    riot_id: Option<RiotId>,
) -> Result<Option<RiotId>, String> {
    database(&state)?
        .save_riot_id(riot_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_widget(state: State<'_, DbState>, widget: OverlayWidget) -> Result<(), String> {
    database(&state)?
        .save_widget(widget)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_champion(
    state: State<'_, DbState>,
    id: Option<i64>,
    entry: Champion,
) -> Result<i64, String> {
    database(&state)?
        .save_champion(id, entry)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn delete_champion(state: State<'_, DbState>, id: i64) -> Result<(), String> {
    database(&state)?
        .delete_champion(id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_scenario(
    state: State<'_, DbState>,
    id: Option<i64>,
    scenario: Scenario,
) -> Result<i64, String> {
    database(&state)?
        .save_scenario(id, scenario)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn delete_scenario(state: State<'_, DbState>, id: i64) -> Result<(), String> {
    database(&state)?
        .delete_scenario(id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn record_simulation(
    state: State<'_, DbState>,
    started_at: DateTime<Utc>,
    label: String,
    duration_seconds: u32,
) -> Result<(), String> {
    database(&state)?
        .record_simulation(started_at, label, duration_seconds)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn read_telemetry(state: State<'_, TelemetryState>) -> Result<TelemetrySnapshot, String> {
    let mut monitor = state
        .0
        .lock()
        .map_err(|_| "System monitor is unavailable.".to_owned())?;
    Ok(monitor.sample())
}

#[tauri::command]
pub fn review_draft(state: State<'_, DbState>, board: Board) -> Result<Review, String> {
    let pool = database(&state)?
        .read_champions()
        .map_err(|error| error.to_string())?;
    draft::review(board, &pool)
}
