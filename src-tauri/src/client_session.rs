use crate::{
    commands::database,
    db::DbState,
    lcu::{self, AlliedDraft, Phase, Snapshot},
    live::{self, Feed, LiveMatch},
};
use chrono::{DateTime, TimeDelta, Utc};
use serde::Serialize;
use std::{collections::VecDeque, sync::Mutex};
use tauri::{async_runtime, State, WebviewWindow};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Activity {
    #[default]
    Idle,
    Draft {
        draft: Option<AlliedDraft>,
    },
    Match {
        data: Option<LiveMatch>,
    },
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    #[default]
    Standby,
    TestLab,
    LiveClient,
}

impl Mode {
    pub fn resolve(simulation_active: bool, activity: &Activity) -> Self {
        if simulation_active {
            Self::TestLab
        } else if matches!(activity, Activity::Idle) {
            Self::Standby
        } else {
            Self::LiveClient
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientStatus {
    activity: Activity,
    lcu_connected: bool,
    feed_error: bool,
    history_changed: bool,
    history_pending: bool,
}

#[derive(Clone, Debug)]
struct TrackedMatch {
    game_id: Option<u64>,
    started_at: DateTime<Utc>,
    elapsed: Option<u32>,
    confirmed: bool,
}

#[derive(Debug)]
struct CompletedMatch {
    game_id: Option<u64>,
    started_at: DateTime<Utc>,
    duration: u32,
}

impl CompletedMatch {
    fn key(&self) -> String {
        match self.game_id {
            Some(id) => format!("riot-match-{id}"),
            None => format!("riot-loopback-{}", self.started_at.timestamp_millis()),
        }
    }
}

#[derive(Default)]
struct Tracker {
    activity: Activity,
    active: Option<TrackedMatch>,
    last_end: Option<(Option<u64>, u32, DateTime<Utc>)>,
    pending: VecDeque<CompletedMatch>,
}

fn compatible(left: Option<u64>, right: Option<u64>) -> bool {
    left.zip(right).is_none_or(|(left, right)| left == right)
}

impl Tracker {
    fn observe(&mut self, lcu: Option<Snapshot>, feed: Feed, now: DateTime<Utc>) {
        let phase = lcu.as_ref().map(|value| value.phase);
        let lcu_match = matches!(
            phase,
            Some(Phase::GameStart | Phase::InProgress | Phase::Reconnect)
        );
        let lcu_ended = matches!(phase, Some(Phase::PreEndOfGame | Phase::EndOfGame));
        let lcu_outside_match =
            lcu_ended || matches!(phase, Some(Phase::ChampSelect | Phase::WaitingForStats));
        let game_id = lcu
            .as_ref()
            .and_then(|snapshot| snapshot.game_id)
            .filter(|_| lcu_match || lcu_ended);
        let live_end = match &feed {
            Feed::Finished(elapsed) => Some(*elapsed),
            _ => None,
        };
        let running = match feed {
            Feed::Running(data) => Some(data),
            _ => None,
        };

        if let Some(active) = self
            .active
            .as_ref()
            .filter(|active| compatible(active.game_id, game_id))
        {
            let usable_live_end = live_end.filter(|&duration| {
                active
                    .elapsed
                    .map_or(lcu_ended, |elapsed| duration.saturating_add(15) >= elapsed)
            });
            if lcu_ended || usable_live_end.is_some() {
                let active = self.active.take().expect("tracked match");
                if active.confirmed {
                    let elapsed = usable_live_end.or(active.elapsed);
                    let duration = elapsed.unwrap_or_default();
                    let started_at = if active.elapsed.is_none() {
                        elapsed.map_or(active.started_at, |elapsed| {
                            now - TimeDelta::seconds(i64::from(elapsed))
                        })
                    } else {
                        active.started_at
                    };
                    let game_id = game_id.or(active.game_id);
                    self.last_end = Some((game_id, duration, now));
                    self.pending.push_back(CompletedMatch {
                        game_id,
                        started_at,
                        duration,
                    });
                }
            }
        }

        let elapsed = running.as_ref().map(|data| data.elapsed_seconds);
        let recently_ended = self
            .last_end
            .is_some_and(|(previous_id, duration, ended_at)| {
                if let (Some(previous_id), Some(game_id)) = (previous_id, game_id) {
                    return previous_id == game_id;
                }
                // A closing game process can briefly serve its final running clock.
                // A fresh LCU match or a clock restart denotes a new session.
                now - ended_at <= TimeDelta::seconds(45)
                    && elapsed.map_or(lcu_match && phase != Some(Phase::GameStart), |elapsed| {
                        elapsed.saturating_add(30) >= duration
                    })
            });
        if !lcu_outside_match && !recently_ended && (lcu_match || running.is_some()) {
            let reset = self.active.as_ref().is_some_and(|active| {
                !compatible(active.game_id, game_id)
                    || (game_id.is_none()
                        && active
                            .elapsed
                            .zip(elapsed)
                            .is_some_and(|(previous, current)| {
                                current.saturating_add(30) < previous
                            }))
            });
            let started_at =
                elapsed.map_or(now, |elapsed| now - TimeDelta::seconds(i64::from(elapsed)));
            if reset || self.active.is_none() {
                self.active = Some(TrackedMatch {
                    game_id,
                    started_at,
                    elapsed,
                    confirmed: false,
                });
            }
            let active = self.active.as_mut().expect("tracked match");
            active.game_id = game_id.or(active.game_id);
            if let Some(elapsed) = elapsed {
                if active.elapsed.is_none() {
                    active.started_at = started_at;
                }
                active.elapsed = Some(active.elapsed.map_or(elapsed, |last| last.max(elapsed)));
            }
            active.confirmed |=
                running.is_some() || matches!(phase, Some(Phase::InProgress | Phase::Reconnect));
            self.activity = Activity::Match { data: running };
        } else if let Some(snapshot) = lcu.filter(|snapshot| snapshot.phase == Phase::ChampSelect) {
            self.activity = Activity::Draft {
                draft: snapshot.draft,
            };
        } else {
            self.activity = Activity::Idle;
        }
    }
}

#[derive(Default)]
pub struct ClientState {
    poll: async_runtime::Mutex<()>,
    tracker: Mutex<Tracker>,
}

impl ClientState {
    pub fn activity(&self) -> Result<Activity, String> {
        Ok(self
            .tracker
            .lock()
            .map_err(|_| "Client state is unavailable.")?
            .activity
            .clone())
    }
}

#[tauri::command]
pub async fn poll_client(
    window: WebviewWindow,
    state: State<'_, ClientState>,
    db: State<'_, DbState>,
) -> Result<ClientStatus, String> {
    if window.label() != "main" {
        return Err("Client polling is available in the main window.".into());
    }
    let _poll = state.poll.lock().await;
    // A missing or unreadable Riot ID only disables the "You" marker.
    let own_riot_id = database(&db)
        .ok()
        .and_then(|db| db.read_riot_id().ok().flatten())
        .map(|id| id.display());
    let lcu_task = async_runtime::spawn(lcu::read());
    let feed = live::read(own_riot_id.as_deref()).await;
    let lcu = lcu_task
        .await
        .map_err(|_| "LCU polling did not complete.")?;
    let feed_error = lcu.is_err() || feed.is_err();
    let lcu = lcu.ok().flatten();
    let lcu_connected = lcu.is_some();
    let mut tracker = state
        .tracker
        .lock()
        .map_err(|_| "Client state is unavailable.")?;
    tracker.observe(lcu, feed.unwrap_or(Feed::Unavailable), Utc::now());

    let mut history_changed = false;
    while let Some(record) = tracker.pending.front() {
        let result = database(&db).and_then(|db| {
            db.record_match(&record.key(), record.started_at, record.duration)
                .map_err(|error| error.to_string())
        });
        match result {
            Ok(inserted) => {
                tracker.pending.pop_front();
                history_changed |= inserted;
            }
            Err(_) => break,
        }
    }
    Ok(ClientStatus {
        activity: tracker.activity.clone(),
        lcu_connected,
        feed_error,
        history_changed,
        history_pending: !tracker.pending.is_empty(),
    })
}

#[cfg(test)]
mod tests;
