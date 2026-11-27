//! Riot Live Client Data API (https://127.0.0.1:2999) bridge.
//!
//! poller: 1 s poll while a game is running, emits `live:game-data` / `live:status`
//! parse:  tolerant JSON -> models, plus objective respawn timers derived from kill events
//! models: what the frontend receives

pub mod models;
pub mod parse;
pub mod poller;

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

use models::LiveGame;

pub struct LiveState {
    /// Poll even when the LCU doesn't report `InProgress` (manual testing, replays).
    forced: AtomicBool,
    latest: Mutex<Option<LiveGame>>,
}

impl LiveState {
    pub fn new() -> Self {
        Self {
            forced: AtomicBool::new(false),
            latest: Mutex::new(None),
        }
    }
    pub fn forced(&self) -> bool {
        self.forced.load(Ordering::Relaxed)
    }
    pub fn set_forced(&self, v: bool) {
        self.forced.store(v, Ordering::Relaxed);
    }
    pub fn set_latest(&self, g: Option<LiveGame>) {
        if let Ok(mut l) = self.latest.lock() {
            *l = g;
        }
    }
    pub fn latest(&self) -> Option<LiveGame> {
        self.latest.lock().ok().and_then(|l| l.clone())
    }
}

#[tauri::command]
pub fn live_snapshot(state: tauri::State<'_, Arc<LiveState>>) -> Option<LiveGame> {
    state.latest()
}

/// Force polling on/off regardless of the gameflow phase (testing against a replay or custom game).
#[tauri::command]
pub fn live_set_forced(state: tauri::State<'_, Arc<LiveState>>, enabled: bool) {
    state.set_forced(enabled);
}
