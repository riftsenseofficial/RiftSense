//! Background poller: one tokio task, 1.5 s tick.
//!
//! Cost model (why this is near-zero CPU/RAM):
//!  * client not running -> a cheap scan every tick for the first ~4.5 s, then only every 4th tick (6 s)
//!  * client running     -> ONE tiny request per tick (gameflow phase)
//!  * champ select       -> +1 request per tick, only while the phase is "ChampSelect"
//!  * profile            -> 2 requests every 60 s (or after a game ends)
//!  * events are emitted only when the data actually changed, so an idle UI gets no traffic.
//!
//! Events: lcu:status, lcu:summoner, lcu:ranked, lcu:gameflow, lcu:champ-select, lcu:match-ended

use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::time::{interval, MissedTickBehavior};

use super::{
    connector::{LcuClient, LcuCredentials, LcuDiscovery},
    history,
    models::{ChampSelectSession, ClientStatus, RankedStats, Summoner},
    parse::{parse_champ_select, parse_ranked, parse_region, parse_summoner},
    LcuState,
};

const TICK: Duration = Duration::from_millis(1500);
const MISSES_BEFORE_DISCONNECTED: u32 = 3;
const IDLE_SCAN_EVERY: u64 = 4;
const FATAL_FAILS_BEFORE_DROP: u32 = 2;
const PROFILE_REFRESH: Duration = Duration::from_secs(60);
const PROFILE_RETRY: Duration = Duration::from_millis(4500);
/// After a game ends the end-of-game block can take a few seconds to appear (1.5 s per try).
const EOG_ATTEMPTS: u8 = 10;

pub fn spawn(app: AppHandle, state: Arc<LcuState>) {
    // Supervised: if anything in a tick ever panics, a fresh poller starts again 2 s later.
    crate::crash::supervise("lcu-poller", move || {
        let (app, state) = (app.clone(), state.clone());
        async move { Poller::new(app, state).run().await }
    });
}

struct Poller {
    app: AppHandle,
    state: Arc<LcuState>,
    discovery: Arc<Mutex<LcuDiscovery>>,
    client: Option<LcuClient>,

    emitted_status: Option<ClientStatus>,
    misses: u32,
    fail_streak: u32,
    tick: u64,

    gameflow: Option<String>,
    summoner: Option<Summoner>,
    ranked: Option<RankedStats>,
    champ: Option<ChampSelectSession>,
    last_profile: Option<Instant>,
    /// Tries left to read the end-of-game block (0 = nothing pending).
    eog_attempts: u8,
    /// Last seen `crash::resume_epoch()`: changes when the PC woke up from sleep.
    resume_epoch: u64,
    /// Last tick the client answered: a reconnect after a real absence opens the window (tray).
    last_connected: Option<Instant>,
}

/// The client must have been gone this long before its return opens the main window.
const CLIENT_AWAY: Duration = Duration::from_secs(20);

impl Poller {
    fn new(app: AppHandle, state: Arc<LcuState>) -> Self {
        Self {
            app,
            state,
            discovery: Arc::new(Mutex::new(LcuDiscovery::new())),
            client: None,
            emitted_status: None,
            misses: 0,
            fail_streak: 0,
            tick: 0,
            gameflow: None,
            summoner: None,
            ranked: None,
            champ: None,
            last_profile: None,
            eog_attempts: 0,
            resume_epoch: crate::crash::resume_epoch(),
            last_connected: None,
        }
    }

    async fn run(mut self) {
        let mut timer = interval(TICK);
        // If the machine stalls, don't fire a burst of catch-up ticks.
        timer.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            timer.tick().await;
            // Woke up from sleep: the client may have restarted (new port / password) and pooled
            // connections are dead. Start from a clean state instead of piling requests on them.
            let epoch = crate::crash::resume_epoch();
            if epoch != self.resume_epoch {
                self.resume_epoch = epoch;
                // Waking up is not "the client was started": don't pop the window open.
                self.last_connected = Some(Instant::now());
                self.reset_data();
                self.set_status(ClientStatus::Searching);
                timer.reset();
                continue;
            }
            self.step().await;
        }
    }

    // ---------------------------------------------------------------- emit helpers

    fn emit<T: Serialize + Clone>(&self, event: &str, payload: T) {
        let _ = self.app.emit(event, payload);
    }

    fn set_status(&mut self, status: ClientStatus) {
        if self.emitted_status == Some(status) {
            return;
        }
        self.emitted_status = Some(status);
        self.emit("lcu:status", status.as_str());
        self.state.update(|s| s.status = status);
    }

    /// Client gone: clear everything the UI was showing.
    fn reset_data(&mut self) {
        self.client = None;
        self.state.set_client(None);
        self.fail_streak = 0;
        self.misses = 0;
        self.last_profile = None;

        if self.summoner.take().is_some() {
            self.emit("lcu:summoner", Option::<Summoner>::None);
        }
        if self.ranked.take().is_some() {
            self.emit("lcu:ranked", Option::<RankedStats>::None);
        }
        if self.champ.take().is_some() {
            self.emit("lcu:champ-select", Option::<ChampSelectSession>::None);
        }
        if self.gameflow.take().is_some() {
            self.emit("lcu:gameflow", "None");
        }
        self.state.update(|s| {
            s.summoner = None;
            s.ranked = None;
            s.champ_select = None;
            s.gameflow = "None".to_string();
        });
    }

    // ---------------------------------------------------------------- one tick

    async fn step(&mut self) {
        self.tick += 1;

        if self.client.is_none() && !self.try_discover().await {
            return;
        }
        let Some(client) = self.client.clone() else {
            return;
        };

        // 1) Gameflow phase doubles as the heartbeat.
        let phase = match client.get("/lol-gameflow/v1/gameflow-phase").await {
            Ok(Some(v)) => {
                self.fail_streak = 0;
                v.as_str().unwrap_or("None").to_string()
            }
            Ok(None) => return, // LCU is up but not ready yet
            Err(e) if e.is_fatal() => {
                self.fail_streak += 1;
                if self.fail_streak >= FATAL_FAILS_BEFORE_DROP {
                    // Client closed or restarted (new port/password): start searching again.
                    self.reset_data();
                    self.set_status(ClientStatus::Searching);
                }
                return;
            }
            Err(_) => return, // transient (5xx, bad JSON): try again next tick
        };

        // v2.1.0: League client started while RiftSense sits in the tray / minimized -> open it.
        let was_away = self.last_connected.map_or(true, |t| t.elapsed() >= CLIENT_AWAY);
        self.last_connected = Some(Instant::now());
        if was_away && self.emitted_status.is_some() && self.emitted_status != Some(ClientStatus::Connected) {
            crate::tray::on_client_connected(&self.app);
        }
        self.set_status(ClientStatus::Connected);

        let phase_changed = self.gameflow.as_deref() != Some(phase.as_str());
        let previous = self.gameflow.clone();
        if phase_changed {
            self.gameflow = Some(phase.clone());
            self.emit("lcu:gameflow", phase.clone());
            let p = phase.clone();
            self.state.update(|s| s.gameflow = p);
        }

        // 2) Profile (summoner + ranked): slowly, or right after a game / in lobby.
        let have_all = self.summoner.is_some() && self.ranked.is_some();
        let wait = if have_all {
            PROFILE_REFRESH
        } else {
            PROFILE_RETRY
        };
        let after_game = phase_changed && matches!(phase.as_str(), "EndOfGame" | "None" | "Lobby");
        let due = self.last_profile.map_or(true, |t| t.elapsed() >= wait);
        if due || after_game {
            self.refresh_profile(&client).await;
        }

        // 2b) A game just finished: read the end-of-game block and tell the UI.
        //     Only when we SAW the game being played (not when the app starts on the results screen).
        if phase_changed
            && phase == "EndOfGame"
            && matches!(
                previous.as_deref(),
                Some("InProgress" | "WaitingForStats" | "PreEndOfGame" | "Reconnect")
            )
        {
            self.eog_attempts = EOG_ATTEMPTS;
        }
        if phase != "EndOfGame" {
            self.eog_attempts = 0;
        } else if self.eog_attempts > 0 {
            self.eog_attempts -= 1;
            match history::read_end_of_game(&client).await {
                Some(ended) => {
                    self.eog_attempts = 0;
                    self.emit("lcu:match-ended", ended);
                }
                None if self.eog_attempts == 0 => {
                    // Give up on the block: the UI will refresh history and find the game itself.
                    self.emit(
                        "lcu:match-ended",
                        history::MatchEnded {
                            game_id: None,
                            win: None,
                            game_mode: String::new(),
                            queue_type: String::new(),
                            duration_sec: 0,
                        },
                    );
                }
                None => {}
            }
        }

        // 3) Champ select: only while it is actually happening.
        if phase == "ChampSelect" {
            self.refresh_champ_select(&client).await;
        } else if self.champ.take().is_some() {
            self.emit("lcu:champ-select", Option::<ChampSelectSession>::None);
            self.state.update(|s| s.champ_select = None);
        }
    }

    /// Returns true when a client was found (it may still be starting up).
    async fn try_discover(&mut self) -> bool {
        // Back off while nothing is running: only every 4th tick after the first few misses.
        if self.misses >= MISSES_BEFORE_DISCONNECTED && self.tick % IDLE_SCAN_EVERY != 0 {
            return false;
        }

        let creds = self.discover_blocking().await;
        match creds.and_then(|c| LcuClient::new(&c).ok()) {
            Some(client) => {
                self.state.set_client(Some(client.clone()));
                self.client = Some(client);
                self.misses = 0;
                // Found the process but the API isn't confirmed yet.
                self.set_status(ClientStatus::Searching);
                true
            }
            None => {
                self.misses = self.misses.saturating_add(1);
                self.set_status(if self.misses >= MISSES_BEFORE_DISCONNECTED {
                    ClientStatus::Disconnected
                } else {
                    ClientStatus::Searching
                });
                false
            }
        }
    }

    async fn discover_blocking(&self) -> Option<LcuCredentials> {
        let discovery = self.discovery.clone();
        tauri::async_runtime::spawn_blocking(move || discovery.lock().ok()?.discover())
            .await
            .ok()
            .flatten()
    }

    // ---------------------------------------------------------------- data fetchers

    async fn refresh_profile(&mut self, client: &LcuClient) {
        self.last_profile = Some(Instant::now());

        if let Ok(Some(v)) = client.get("/lol-summoner/v1/current-summoner").await {
            if let Some(mut s) = parse_summoner(&v) {
                // The summoner has no server in it. Without an answer, what was known stays.
                s.region = match client.get("/riotclient/region-locale").await {
                    Ok(Some(r)) => parse_region(&r),
                    _ => self
                        .summoner
                        .as_ref()
                        .map(|o| o.region.clone())
                        .unwrap_or_default(),
                };
                if self.summoner.as_ref() != Some(&s) {
                    self.summoner = Some(s.clone());
                    self.emit("lcu:summoner", Some(s.clone()));
                    self.state.update(|st| st.summoner = Some(s));
                }
            }
        }

        if let Ok(Some(v)) = client.get("/lol-ranked/v1/current-ranked-stats").await {
            let r = parse_ranked(&v);
            if self.ranked.as_ref() != Some(&r) {
                self.ranked = Some(r.clone());
                self.emit("lcu:ranked", Some(r.clone()));
                self.state.update(|st| st.ranked = Some(r));
            }
        }
    }

    async fn refresh_champ_select(&mut self, client: &LcuClient) {
        let Ok(Some(v)) = client.get("/lol-champ-select/v1/session").await else {
            return; // 404 between phases or transient error: keep what we have
        };
        let session = parse_champ_select(&v, now_ms());
        let changed = self
            .champ
            .as_ref()
            .map_or(true, |old| !old.same_content(&session));
        if changed {
            self.champ = Some(session.clone());
            self.emit("lcu:champ-select", Some(session.clone()));
            self.state.update(|st| st.champ_select = Some(session));
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
