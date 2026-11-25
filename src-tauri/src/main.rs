#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod db;
mod draft;
mod live;
mod overlay;
mod telemetry;

use std::{fs, sync::Mutex};
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            fs::create_dir_all(&directory)?;
            let database = db::Database::open(directory.join("riftsense.sqlite3"))
                .map_err(std::io::Error::other)?;
            app.manage(db::DbState(Mutex::new(database)));
            app.manage(overlay::OverlayState::default());
            app.manage(telemetry::TelemetryState(Mutex::new(
                telemetry::Monitor::new(),
            )));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::read_app_data,
            commands::review_draft,
            live::read_live_match,
            overlay::read_overlay,
            overlay::publish_overlay,
            overlay::save_click_through,
            overlay::toggle_overlay,
            commands::save_settings,
            commands::save_widget,
            commands::save_champion,
            commands::delete_champion,
            commands::save_scenario,
            commands::delete_scenario,
            commands::record_simulation,
            commands::read_telemetry,
        ])
        .run(tauri::generate_context!())
        .expect("could not start RiftSense");
}
