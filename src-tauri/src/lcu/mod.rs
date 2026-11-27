//! League Client Update (LCU) bridge.
//!
//! connector: finds the running client (process cmdline, lockfile fallback) and talks HTTPS to it
//! poller:    one tokio task that polls every 1.5 s and emits Tauri events only when data changes
//! parse:     tolerant JSON -> typed models (LCU payloads change between patches)
//! models:    the typed data sent to the frontend

pub mod connector;
pub mod history;
pub mod importer;
pub mod models;
pub mod parse;
pub mod poller;

use std::sync::{Arc, Mutex};

use connector::LcuClient;
use models::{ClientStatus, LcuSnapshot};

/// Latest known LCU data. The poller writes it; `lcu_snapshot` lets the UI hydrate on mount
/// (so a page reload doesn't have to wait for the next change event).
pub struct LcuState {
    snapshot: Mutex<LcuSnapshot>,
    /// The live client (set by the poller, used by the importer commands).
    client: Mutex<Option<LcuClient>>,
}

impl LcuState {
    pub fn new() -> Self {
        Self {
            client: Mutex::new(None),
            snapshot: Mutex::new(LcuSnapshot {
                status: ClientStatus::Searching,
                summoner: None,
                ranked: None,
                gameflow: "None".to_string(),
                champ_select: None,
            }),
        }
    }

    pub fn update(&self, f: impl FnOnce(&mut LcuSnapshot)) {
        if let Ok(mut s) = self.snapshot.lock() {
            f(&mut s);
        }
    }

    pub fn set_client(&self, client: Option<LcuClient>) {
        if let Ok(mut c) = self.client.lock() {
            *c = client;
        }
    }

    pub fn client(&self) -> Option<LcuClient> {
        self.client.lock().ok().and_then(|c| c.clone())
    }

    pub fn snapshot(&self) -> LcuSnapshot {
        self.snapshot
            .lock()
            .map(|s| s.clone())
            .unwrap_or_else(|p| p.into_inner().clone())
    }
}

#[tauri::command]
pub fn lcu_snapshot(state: tauri::State<'_, Arc<LcuState>>) -> LcuSnapshot {
    state.snapshot()
}
