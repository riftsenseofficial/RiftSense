use std::sync::Arc;

use tauri::Emitter;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

mod lcu;
mod live;
mod mic;
mod overlay;
mod patch;
mod perf;
mod riot;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let lcu_state = Arc::new(lcu::LcuState::new());
    let live_state = Arc::new(live::LiveState::new());

    // Alt+O       : toggle click-through (interactive "edit" mode on / off)
    // Alt+Shift+O : show / hide the overlay
    let alt_o = Shortcut::new(Some(Modifiers::ALT), Code::KeyO);
    let alt_shift_o = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyO);
    // Alt+V (hold): AI Voice Coach push-to-talk. Press and release both go to the overlay window.
    let alt_v = Shortcut::new(Some(Modifiers::ALT), Code::KeyV);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &alt_v {
                        let down = event.state() == ShortcutState::Pressed;
                        let _ = app.emit_to(overlay::LABEL, "coach-ptt", serde_json::json!({ "down": down }));
                        return;
                    }
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &alt_o {
                        overlay::toggle_click_through(app);
                    } else if shortcut == &alt_shift_o {
                        overlay::toggle_visible(app);
                    }
                })
                .build(),
        )
        .manage(perf::MemoryMonitor::new())
        .manage(lcu_state.clone())
        .manage(live_state.clone())
        .manage(overlay::OverlayState::new())
        .invoke_handler(tauri::generate_handler![
            perf::get_app_memory_mb,
            lcu::lcu_snapshot,
            lcu::importer::import_rune_page,
            lcu::importer::import_summoner_spells,
            lcu::importer::import_item_set,
            lcu::importer::import_build,
            lcu::importer::lcu_shard_options,
            lcu::importer::lcu_ban_champion,
            lcu::history::get_recent_matches,
            lcu::history::get_match_detail,
            lcu::history::get_match_timeline,
            live::live_snapshot,
            live::live_set_forced,
            overlay::overlay_show,
            overlay::overlay_hide,
            overlay::overlay_set_click_through,
            overlay::overlay_set_preview,
            overlay::overlay_state,
            patch::patch_notes,
            riot::riot_player_lookup,
            riot::riot_match_timeline
        ])
        .setup(move |app| {
            lcu::poller::spawn(app.handle().clone(), lcu_state.clone());
            live::poller::spawn(app.handle().clone(), lcu_state.clone(), live_state.clone());

            // A taken hotkey (another app) must not stop the app from starting.
            let gs = app.global_shortcut();
            let _ = gs.register(Shortcut::new(Some(Modifiers::ALT), Code::KeyO));
            let _ = gs.register(Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyO));
            let _ = gs.register(Shortcut::new(Some(Modifiers::ALT), Code::KeyV));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
