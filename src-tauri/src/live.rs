use crate::riot_http;
use serde::{Deserialize, Serialize};

const ENDPOINT: &str = "https://127.0.0.1:2999/liveclientdata/";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveMatch {
    pub elapsed_seconds: u32,
    players: Vec<LivePlayer>,
    objectives: Vec<ObjectiveEvent>,
}

#[cfg(test)]
impl LiveMatch {
    pub fn for_test(elapsed_seconds: u32) -> Self {
        Self {
            elapsed_seconds,
            players: Vec::new(),
            objectives: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct LivePlayer {
    champion: String,
    side: &'static str,
    role: Option<&'static str>,
    level: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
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

#[derive(Debug)]
pub enum Feed {
    Unavailable,
    Running(LiveMatch),
    Finished(u32),
}

pub async fn read() -> Result<Feed, &'static str> {
    let client = riot_http::client()?;
    let Some(stats): Option<GameStats> =
        riot_http::read(client.get(format!("{ENDPOINT}gamestats"))).await?
    else {
        return Ok(Feed::Unavailable);
    };
    if stats.map_number != 11 || stats.game_mode != "CLASSIC" {
        return Ok(Feed::Unavailable);
    }
    let events: Option<Events> =
        riot_http::read(client.get(format!("{ENDPOINT}eventdata"))).await?;
    let Some(events) = events else {
        return Ok(Feed::Unavailable);
    };
    if let Some(duration) = completed_duration(&events) {
        return Ok(Feed::Finished(duration));
    }
    let Some(players): Option<Vec<Player>> =
        riot_http::read(client.get(format!("{ENDPOINT}playerlist"))).await?
    else {
        return Ok(Feed::Unavailable);
    };
    Ok(Feed::Running(snapshot(stats, players, events)))
}

fn completed_duration(events: &Events) -> Option<u32> {
    events
        .events
        .iter()
        .rev()
        .find(|event| event.event_name == "GameEnd" && event.event_time > 0.0)
        .map(|event| event.event_time as u32)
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
    fn game_end_uses_the_confirmed_game_clock() {
        let events: Events = serde_json::from_str(
            r#"{"Events":[
            {"EventName":"GameStart","EventTime":0.15},
            {"EventName":"GameEnd","EventTime":1843.26,"Result":"Win"}
        ]}"#,
        )
        .unwrap();
        assert_eq!(completed_duration(&events), Some(1843));
        assert_eq!(completed_duration(&Events { events: Vec::new() }), None);
    }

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
