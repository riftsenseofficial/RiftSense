#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod builds;
mod client_session;
mod commands;
mod db;
mod draft;
mod dragon;
mod lcu;
mod live;
mod overlay;
mod riot_http;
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
            let dragon_cache = app.path().app_cache_dir()?.join("data-dragon");
            app.manage(dragon::DataDragon::new(dragon_cache));
            app.manage(db::DbState(Mutex::new(database)));
            app.manage(overlay::OverlayState::default());
            app.manage(client_session::ClientState::default());
            app.manage(telemetry::TelemetryState(Mutex::new(
                telemetry::Monitor::new(),
            )));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::read_app_data,
            dragon::dragon_catalog,
            dragon::dragon_images,
            builds::list_build_presets,
            builds::store_build_preset,
            builds::remove_build_preset,
            commands::review_draft,
            client_session::poll_client,
            overlay::read_overlay,
            overlay::publish_overlay,
            overlay::save_click_through,
            overlay::toggle_overlay,
            commands::save_settings,
            commands::save_riot_id,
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
