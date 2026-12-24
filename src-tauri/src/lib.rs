use std::sync::Arc;

use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

mod crash;
mod gamecfg;
mod lcu;
mod live;
mod localdb;
mod meta;
mod oauth;
mod mic;
mod overlay;
mod patch;
mod perf;
mod riot;
mod tray;
mod tts;
mod vision;
mod vision_install;
mod voice;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // First: every panic from here on is written to %APPDATA%\RiftSense\crash.log.
    crash::install();

    let lcu_state = Arc::new(lcu::LcuState::new());
    let live_state = Arc::new(live::LiveState::new());

    // Alt+O       : toggle click-through (interactive "edit" mode on / off)
    // Alt+Shift+O : show / hide the overlay
    let alt_o = Shortcut::new(Some(Modifiers::ALT), Code::KeyO);
    let alt_shift_o = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyO);
    // Alt+V (hold): AI Voice Coach push-to-talk. Press and release both go to the overlay window.
    let alt_v = Shortcut::new(Some(Modifiers::ALT), Code::KeyV);
    // F9 (v2.1.0): lock / unlock the overlay panels (unlocked = drag them, positions are saved).
    let f9 = Shortcut::new(None, Code::F9);

    tauri::Builder::default()
        // First of all plugins: a second start only shows the window of the running one. Two copies would
        // write the same local files and fight over the hotkeys and the overlay.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| tray::show_main(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Only used from Rust (vision.rs), to pick a recording: the UI has no permission for it.
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    // Voice coach in the main window: press and release of the shortcut the user chose.
                    let down = event.state() == ShortcutState::Pressed;
                    let voice = voice::handle_hotkey(app, shortcut, down);
                    if shortcut == &alt_v {
                        let _ = app.emit_to(overlay::LABEL, "coach-ptt", serde_json::json!({ "down": down }));
                        return;
                    }
                    if voice || !down {
                        return;
                    }
                    // Window work goes to the async runtime: creating the overlay from this
                    // event-loop callback can hang on Windows in the installed app.
                    if shortcut == &alt_o || shortcut == &f9 {
                        overlay::spawn_toggle_click_through(app);
                    } else if shortcut == &alt_shift_o {
                        overlay::spawn_toggle_visible(app);
                    } else {
                        overlay::handle_module_hotkey(app, shortcut);
                    }
                })
                .build(),
        )
        .manage(perf::MemoryMonitor::new())
        .manage(lcu_state.clone())
        .manage(live_state.clone())
        .manage(overlay::OverlayState::new())
        .manage(tray::TrayMenu::new())
        .manage(voice::VoiceState::default())
        .manage(Arc::new(vision::VisionState::default()))
        // X on the main window hides it to the tray (v2.1.0); "Quit" in the tray menu exits.
        .on_window_event(|window, event| tray::on_window_event(window, event))
        .invoke_handler(tauri::generate_handler![
            perf::get_app_memory_mb,
            lcu::lcu_snapshot,
            lcu::importer::import_rune_page,
            lcu::importer::import_summoner_spells,
            lcu::importer::import_item_set,
            lcu::importer::import_build,
            lcu::importer::lcu_shard_options,
            lcu::importer::lcu_ban_champion,
            lcu::importer::lcu_pick_champion,
            lcu::importer::lcu_read,
            meta::meta_fetch,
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
            overlay::overlay_test_module,
            overlay::overlay_set_module_hotkeys,
            gamecfg::game_window_mode,
            gamecfg::game_set_borderless,
            gamecfg::game_hud_config,
            riot::riot_player_lookup,
            riot::riot_match_timeline,
            riot::riot_match_full,
            riot::riot_match_page,
            riot::riot_tft_match_page,
            riot::riot_match,
            crash::log_frontend_error,
            crash::crash_log_path,
            tray::tray_set_lang,
            tray::game_exclusive_fullscreen,
            oauth::oauth_listen,
            oauth::oauth_cancel,
            tts::fetch_tts_audio,
            voice::voice_set_hotkey,
            voice::voice_set_consent,
            voice::voice_local_transcribe,
            voice::voice_local_speak,
            localdb::local_db_read,
            localdb::local_db_write,
            localdb::local_db_path,
            vision::vision_status,
            vision::vision_pick,
            vision::vision_open,
            vision::vision_run,
            vision::vision_cancel,
            vision::vision_report,
            vision::vision_forget,
            vision::vision_show_clips,
            vision_install::vision_install,
            vision_install::vision_uninstall
        ])
        .setup(move |app| {
            // The version of the installer (releases set it in tauri.conf.json), not the one of this crate.
            crash::log("start", &format!("RiftSense {} started", app.package_info().version));
            // Sleep / wake: pollers and the UI reconnect cleanly after the PC wakes up.
            crash::spawn_resume_watch(app.handle().clone());
            // WebView2 renderer died (e.g. GPU reset after sleep): reload instead of a white window.
            if let Some(main) = app.get_webview_window("main") {
                crash::watch_webview(&main);
            }
            // Tray icon next to the clock. A failure (no shell tray) must not stop the app.
            if let Err(e) = tray::create(app.handle()) {
                crash::log("tray", &format!("tray icon not created: {e}"));
            }
            lcu::poller::spawn(app.handle().clone(), lcu_state.clone());
            live::poller::spawn(app.handle().clone(), lcu_state.clone(), live_state.clone());

            // A taken hotkey (another app) must not stop the app from starting.
            let gs = app.global_shortcut();
            let _ = gs.register(Shortcut::new(Some(Modifiers::ALT), Code::KeyO));
            let _ = gs.register(Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyO));
            let _ = gs.register(Shortcut::new(Some(Modifiers::ALT), Code::KeyV));
            let _ = gs.register(Shortcut::new(None, Code::F9));
            // While the overlay is visible, keep it above League (borderless re-orders on focus).
            overlay::spawn_keep_on_top(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            crash::log("fatal", &format!("tauri runtime stopped: {e}"));
            std::process::exit(1);
        });
}
