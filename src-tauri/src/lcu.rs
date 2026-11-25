use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub enum Phase {
    ChampSelect,
    GameStart,
    InProgress,
    Reconnect,
    WaitingForStats,
    PreEndOfGame,
    EndOfGame,
    #[serde(other)]
    Other,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlliedDraft {
    pub picks: [Option<String>; 5],
    pub unassigned: Vec<String>,
    pub role: Option<&'static str>,
    pub champion: Option<String>,
}

#[derive(Debug)]
pub struct Snapshot {
    pub phase: Phase,
    pub game_id: Option<u64>,
    pub draft: Option<AlliedDraft>,
}

#[cfg(any(windows, test))]
mod parser {
    use super::*;
    use std::{collections::HashMap, sync::OnceLock};

    #[derive(PartialEq, Eq)]
    pub struct Lockfile<'a> {
        pub port: u16,
        pub password: &'a str,
    }

    pub fn parse_lockfile(contents: &str) -> Option<Lockfile<'_>> {
        let [process, pid, port, password, protocol]: [&str; 5] = contents
            .trim()
            .split(':')
            .collect::<Vec<_>>()
            .try_into()
            .ok()?;
        if process != "LeagueClient"
            || pid.parse::<u32>().ok()? == 0
            || protocol != "https"
            || password.is_empty()
            || password.len() > 256
            || !password.bytes().all(|byte| byte.is_ascii_graphic())
        {
            return None;
        }
        let port = port.parse::<u16>().ok()?;
        (port > 0).then_some(Lockfile { port, password })
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Gameflow {
        pub phase: Phase,
        pub game_data: Option<GameData>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct GameData {
        pub game_id: Option<u64>,
    }

    impl Gameflow {
        pub fn snapshot(self) -> Snapshot {
            Snapshot {
                phase: self.phase,
                game_id: self
                    .game_data
                    .and_then(|data| data.game_id)
                    .filter(|&id| id != 0),
                draft: None,
            }
        }
    }

    // Deserialization is allowlisted. Enemy team records and player identifiers have no fields.
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct ChampSelect {
        #[serde(default)]
        pub actions: Vec<Vec<Action>>,
        #[serde(default)]
        pub my_team: Vec<Ally>,
        pub local_player_cell_id: Option<u16>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Ally {
        cell_id: u16,
        #[serde(default)]
        assigned_position: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Action {
        actor_cell_id: u16,
        champion_id: u32,
        completed: bool,
        #[serde(default)]
        is_ally_action: bool,
        #[serde(rename = "type")]
        action_type: String,
    }

    pub fn allied_draft(champ_select: ChampSelect) -> AlliedDraft {
        static NAMES: OnceLock<HashMap<u32, String>> = OnceLock::new();
        let names = NAMES.get_or_init(|| {
            serde_json::from_str(include_str!("champion_ids.json"))
                .expect("valid Riot champion catalog")
        });
        let mut picks: [Option<String>; 5] = Default::default();
        let mut unassigned = Vec::new();
        let mut role = None;
        let mut champion = None;
        for ally in champ_select.my_team {
            let position = position(&ally.assigned_position);
            if Some(ally.cell_id) == champ_select.local_player_cell_id {
                role = position.map(|(name, _)| name);
            }
            let name = champ_select
                .actions
                .iter()
                .flatten()
                .rev()
                .find(|action| {
                    action.actor_cell_id == ally.cell_id
                        && action.is_ally_action
                        && action.completed
                        && action.action_type == "pick"
                })
                .and_then(|action| names.get(&action.champion_id));
            if let Some(name) = name {
                if Some(ally.cell_id) == champ_select.local_player_cell_id {
                    champion = Some(name.clone());
                }
                match position {
                    Some((_, index)) if picks[index].is_none() => picks[index] = Some(name.clone()),
                    _ => unassigned.push(name.clone()),
                }
            }
        }
        AlliedDraft {
            picks,
            unassigned,
            role,
            champion,
        }
    }

    fn position(value: &str) -> Option<(&'static str, usize)> {
        match value.to_ascii_lowercase().as_str() {
            "top" => Some(("Top", 0)),
            "jungle" => Some(("Jungle", 1)),
            "middle" | "mid" => Some(("Mid", 2)),
            "bottom" | "bot" => Some(("ADC", 3)),
            "utility" | "support" => Some(("Support", 4)),
            _ => None,
        }
    }
}

#[cfg(windows)]
mod windows {
    use super::{parser::*, *};
    use crate::riot_http;
    use std::{fs::File, io::Read, path::Path};
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

    pub async fn read() -> Result<Option<Snapshot>, &'static str> {
        let Some(contents) = discover_lockfile() else {
            return Ok(None);
        };
        let Some(lockfile) = parse_lockfile(&contents) else {
            return Err("The League lockfile format was invalid.");
        };
        let client = riot_http::client()?;
        let origin = format!("https://127.0.0.1:{}", lockfile.port);
        let Some(gameflow): Option<Gameflow> = riot_http::read(
            client
                .get(format!("{origin}/lol-gameflow/v1/session"))
                .basic_auth("riot", Some(lockfile.password)),
        )
        .await?
        else {
            return Ok(None);
        };

        let mut snapshot = gameflow.snapshot();
        if snapshot.phase == Phase::ChampSelect {
            let result = riot_http::read::<ChampSelect>(
                client
                    .get(format!("{origin}/lol-champ-select/v1/session"))
                    .basic_auth("riot", Some(lockfile.password)),
            )
            .await;
            snapshot.draft = result.ok().flatten().map(allied_draft);
        }
        Ok(Some(snapshot))
    }

    fn discover_lockfile() -> Option<String> {
        let mut system = System::new();
        system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
        );
        system
            .processes()
            .values()
            .filter(|process| {
                process.name().to_str().is_some_and(|name| {
                    name.eq_ignore_ascii_case("LeagueClientUx.exe")
                        || name.eq_ignore_ascii_case("LeagueClient.exe")
                })
            })
            .filter_map(|process| process.exe().and_then(Path::parent))
            .find_map(|path| {
                let mut contents = String::new();
                File::open(path.join("lockfile"))
                    .ok()?
                    .take(512)
                    .read_to_string(&mut contents)
                    .ok()?;
                parse_lockfile(&contents)?;
                Some(contents)
            })
    }
}

#[cfg(windows)]
pub use windows::read;

#[cfg(not(windows))]
pub async fn read() -> Result<Option<Snapshot>, &'static str> {
    Ok(None)
}

#[cfg(test)]
mod tests;
