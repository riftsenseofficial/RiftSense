use reqwest::{redirect::Policy, Certificate, Client, StatusCode};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{sync::OnceLock, time::Duration};

const ENDPOINT: &str = "https://127.0.0.1:2999/liveclientdata/";
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
// Riot's published Live Client Data API root, scoped to this loopback client.
const RIOT_ROOT: &[u8] = include_bytes!("../certs/riotgames.pem");
static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveMatch {
    elapsed_seconds: u32,
    players: Vec<LivePlayer>,
    objectives: Vec<ObjectiveEvent>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LivePlayer {
    champion: String,
    side: &'static str,
    role: Option<&'static str>,
    level: u8,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ObjectiveEvent {
    kind: &'static str,
    occurred_at: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameStats {
    game_time: f64,
    game_mode: String,
    map_number: u8,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Player {
    champion_name: String,
    team: String,
    #[serde(default)]
    position: String,
    level: u8,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Events {
    events: Vec<Event>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Event {
    event_name: String,
    event_time: f64,
}

fn client() -> Result<&'static Client, String> {
    CLIENT
        .get_or_init(|| {
            let certificate =
                Certificate::from_pem(RIOT_ROOT).map_err(|error| error.to_string())?;
            Client::builder()
                .tls_backend_native()
                .tls_certs_only([certificate])
                .no_proxy()
                .redirect(Policy::none())
                .timeout(Duration::from_secs(2))
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

async fn read_endpoint<T: DeserializeOwned>(
    client: &Client,
    endpoint: &str,
) -> Result<Option<T>, String> {
    let response = client.get(format!("{ENDPOINT}{endpoint}")).send().await;
    let mut response = match response {
        Ok(response) if response.status() == StatusCode::OK => response,
        Ok(response)
            if matches!(
                response.status(),
                StatusCode::NOT_FOUND | StatusCode::SERVICE_UNAVAILABLE
            ) =>
        {
            return Ok(None)
        }
        Ok(response) => {
            return Err(format!(
                "Live Client Data returned HTTP {}.",
                response.status()
            ))
        }
        Err(error) if error.is_connect() && error.source_chain_has_connection_refused() => {
            return Ok(None)
        }
        Err(_) => return Err("Could not read the local Riot Live Client Data feed.".into()),
    };

    let mut data = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Live Client Data response was interrupted.")?
    {
        if data.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("Live Client Data response exceeded the size limit.".into());
        }
        data.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&data)
        .map(Some)
        .map_err(|_| "Live Client Data response did not match the expected format.".into())
}

trait ConnectionError {
    fn source_chain_has_connection_refused(&self) -> bool;
}

impl ConnectionError for reqwest::Error {
    fn source_chain_has_connection_refused(&self) -> bool {
        let mut error: Option<&dyn std::error::Error> = Some(self);
        while let Some(cause) = error {
            if cause
                .downcast_ref::<std::io::Error>()
                .is_some_and(|cause| cause.kind() == std::io::ErrorKind::ConnectionRefused)
            {
                return true;
            }
            error = cause.source();
        }
        false
    }
}

#[tauri::command]
pub async fn read_live_match() -> Result<Option<LiveMatch>, String> {
    let client = client()?;
    let Some(stats): Option<GameStats> = read_endpoint(client, "gamestats").await? else {
        return Ok(None);
    };
    if stats.map_number != 11 || stats.game_mode != "CLASSIC" {
        return Ok(None);
    }
    let Some(players): Option<Vec<Player>> = read_endpoint(client, "playerlist").await? else {
        return Ok(None);
    };
    let Some(events): Option<Events> = read_endpoint(client, "eventdata").await? else {
        return Ok(None);
    };
    if events
        .events
        .iter()
        .any(|event| event.event_name == "GameEnd")
    {
        return Ok(None);
    }
    Ok(Some(snapshot(stats, players, events)))
}

fn snapshot(stats: GameStats, players: Vec<Player>, events: Events) -> LiveMatch {
    let players = players
        .into_iter()
        .filter_map(|player| {
            let side = match player.team.as_str() {
                "ORDER" => "Blue",
                "CHAOS" => "Red",
                _ => return None,
            };
            let role = match player.position.as_str() {
                "TOP" => Some("Top"),
                "JUNGLE" => Some("Jungle"),
                "MIDDLE" | "MID" => Some("Mid"),
                "BOTTOM" | "BOT" => Some("ADC"),
                "UTILITY" | "SUPPORT" => Some("Support"),
                _ => None,
            };
            Some(LivePlayer {
                champion: player.champion_name,
                side,
                role,
                level: player.level,
            })
        })
        .collect();

    let objectives = events
        .events
        .into_iter()
        .filter_map(|event| {
            let kind = match event.event_name.as_str() {
                "HordeKill" | "VoidGrubKill" => "Voidgrubs",
                "DragonKill" => "Dragons",
                "HeraldKill" => "Rift Herald",
                "BaronKill" => "Baron",
                "TurretKilled" => "Turrets",
                _ => return None,
            };
            Some(ObjectiveEvent {
                kind,
                occurred_at: event.event_time.max(0.0) as u32,
            })
        })
        .collect();
    LiveMatch {
        elapsed_seconds: stats.game_time.max(0.0) as u32,
        players,
        objectives,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projects_only_champions_visible_roles_and_objective_events() {
        let stats =
            serde_json::from_str(r#"{"gameTime":104.8,"gameMode":"CLASSIC","mapNumber":11}"#)
                .unwrap();
        let players = serde_json::from_str(r#"[
            {"championName":"Ahri","team":"ORDER","position":"MIDDLE","level":3,"riotId":"Hidden#Name"},
            {"championName":"Jinx","team":"CHAOS","position":"NONE","level":2,"summonerName":"Other"},
            {"championName":"Unassigned","team":"OTHER","level":2}
        ]"#).unwrap();
        let events = serde_json::from_str(
            r#"{"Events":[
            {"EventName":"GameStart","EventTime":0.15},
            {"EventName":"DragonKill","EventTime":64.5,"KillerName":"Hidden#Name"}
        ]}"#,
        )
        .unwrap();
        let result = serde_json::to_value(snapshot(stats, players, events)).unwrap();
        assert_eq!(result["elapsedSeconds"], 104);
        assert_eq!(
            result["players"][0],
            serde_json::json!({"champion":"Ahri","side":"Blue","role":"Mid","level":3})
        );
        assert_eq!(
            result["players"][1],
            serde_json::json!({"champion":"Jinx","side":"Red","role":null,"level":2})
        );
        assert_eq!(result["players"].as_array().unwrap().len(), 2);
        assert_eq!(
            result["objectives"],
            serde_json::json!([{"kind":"Dragons","occurredAt":64}])
        );
    }
}
