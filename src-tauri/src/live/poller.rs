//! Polls the Live Client Data API once per second, but ONLY while a game is running
//! (LCU gameflow == "InProgress", or forced for testing). Outside a game it does no network work.
//!
//! Events: `live:status` ("idle" | "waiting" | "live"), `live:game-data` (LiveGame | null)

use std::{sync::Arc, time::Duration};

use tauri::{AppHandle, Emitter};
use tokio::time::{interval, MissedTickBehavior};

use super::{models::LiveGame, parse::parse_all, LiveState};
use crate::lcu::LcuState;

const URL: &str = "https://127.0.0.1:2999/liveclientdata/allgamedata";

pub fn spawn(app: AppHandle, lcu: Arc<LcuState>, live: Arc<LiveState>) {
    tauri::async_runtime::spawn(async move {
        let http = match reqwest::Client::builder()
            // Riot's local certificate is not trusted by Windows; we only ever call 127.0.0.1.
            .danger_accept_invalid_certs(true)
            .no_proxy()
            .timeout(Duration::from_millis(900))
            .connect_timeout(Duration::from_millis(500))
            .build()
        {
            Ok(c) => c,
            Err(_) => return,
        };
        Poller { app, lcu, live, http, status: "", last_time: -1.0, had_data: false }.run().await;
    });
}

struct Poller {
    app: AppHandle,
    lcu: Arc<LcuState>,
    live: Arc<LiveState>,
    http: reqwest::Client,
    status: &'static str,
    last_time: f64,
    had_data: bool,
}

impl Poller {
    async fn run(mut self) {
        let mut timer = interval(Duration::from_millis(1000));
        timer.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            timer.tick().await;
            self.step().await;
        }
    }

    fn set_status(&mut self, s: &'static str) {
        if self.status != s {
            self.status = s;
            let _ = self.app.emit("live:status", s);
        }
    }

    async fn step(&mut self) {
        let wanted = self.live.forced() || self.lcu.snapshot().gameflow == "InProgress";

        if !wanted {
            self.set_status("idle");
            if self.had_data {
                self.had_data = false;
                self.last_time = -1.0;
                self.live.set_latest(None);
                let _ = self.app.emit("live:game-data", Option::<LiveGame>::None);
            }
            return;
        }

        match self.fetch().await {
            Some(game) => {
                self.set_status("live");
                // Paused game / duplicate sample: nothing new to say.
                if (game.game_time - self.last_time).abs() > f64::EPSILON {
                    self.last_time = game.game_time;
                    self.had_data = true;
                    self.live.set_latest(Some(game.clone()));
                    let _ = self.app.emit("live:game-data", Some(game));
                }
            }
            // Loading screen or API not up yet.
            None => self.set_status("waiting"),
        }
    }

    async fn fetch(&self) -> Option<LiveGame> {
        let resp = self.http.get(URL).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let v: serde_json::Value = resp.json().await.ok()?;
        parse_all(&v)
    }
}
