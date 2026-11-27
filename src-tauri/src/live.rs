use crate::riot_http;
use serde::{Deserialize, Serialize};

const ENDPOINT: &str = "https://127.0.0.1:2999/liveclientdata/";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveMatch {
    pub elapsed_seconds: u32,
    practice_tool: bool,
    players: Vec<LivePlayer>,
    objectives: Vec<ObjectiveEvent>,
}

#[cfg(test)]
impl LiveMatch {
    pub fn for_test(elapsed_seconds: u32) -> Self {
        Self {
            elapsed_seconds,
            practice_tool: false,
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
    /// True only for the player whose saved Riot ID matches; no Riot ID is projected.
    you: bool,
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
    #[serde(default)]
    riot_id: String,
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

/// Summoner's Rift modes the feed supports: matchmade games and the Practice Tool.
fn supported_mode(stats: &GameStats) -> Option<bool> {
    match (stats.map_number, stats.game_mode.as_str()) {
        (11, "CLASSIC") => Some(false),
        (11, "PRACTICETOOL") => Some(true),
        _ => None,
    }
}

/// `own_riot_id` is the saved `GameName#TAG`, used only to mark the player's own champion.
pub async fn read(own_riot_id: Option<&str>) -> Result<Feed, &'static str> {
    let client = riot_http::client()?;
    let Some(stats): Option<GameStats> =
        riot_http::read(client.get(format!("{ENDPOINT}gamestats"))).await?
    else {
        return Ok(Feed::Unavailable);
    };
    let Some(practice_tool) = supported_mode(&stats) else {
        return Ok(Feed::Unavailable);
    };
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
    Ok(Feed::Running(snapshot(
        stats,
        practice_tool,
        players,
        events,
        own_riot_id,
    )))
}

fn completed_duration(events: &Events) -> Option<u32> {
    events
        .events
        .iter()
        .rev()
        .find(|event| event.event_name == "GameEnd" && event.event_time > 0.0)
        .map(|event| event.event_time as u32)
}

fn snapshot(
    stats: GameStats,
    practice_tool: bool,
    players: Vec<Player>,
    events: Events,
    own_riot_id: Option<&str>,
) -> LiveMatch {
    let is_own = |riot_id: &str| {
        own_riot_id
            .is_some_and(|own| !riot_id.is_empty() && own.to_lowercase() == riot_id.to_lowercase())
    };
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
                you: is_own(&player.riot_id),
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
        practice_tool,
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
        let result = serde_json::to_value(snapshot(stats, false, players, events, None)).unwrap();
        assert_eq!(result["elapsedSeconds"], 104);
        assert_eq!(
            result["players"][0],
            serde_json::json!({"champion":"Ahri","side":"Blue","role":"Mid","level":3,"you":false})
        );
        assert_eq!(
            result["players"][1],
            serde_json::json!({"champion":"Jinx","side":"Red","role":null,"level":2,"you":false})
        );
        assert_eq!(result["players"].as_array().unwrap().len(), 2);
        assert_eq!(
            result["objectives"],
            serde_json::json!([{"kind":"Dragons","occurredAt":64}])
        );
    }

    #[test]
    fn practice_tool_is_supported_and_other_modes_are_not() {
        let stats = |mode: &str, map: u8| -> GameStats {
            serde_json::from_value(
                serde_json::json!({"gameTime": 1.0, "gameMode": mode, "mapNumber": map}),
            )
            .unwrap()
        };
        assert_eq!(supported_mode(&stats("CLASSIC", 11)), Some(false));
        assert_eq!(supported_mode(&stats("PRACTICETOOL", 11)), Some(true));
        assert_eq!(supported_mode(&stats("ARAM", 12)), None);
        assert_eq!(supported_mode(&stats("PRACTICETOOL", 12)), None);
    }

    #[test]
    fn marks_only_the_saved_riot_id_without_projecting_identities() {
        let stats =
            serde_json::from_str(r#"{"gameTime":42.0,"gameMode":"PRACTICETOOL","mapNumber":11}"#)
                .unwrap();
        let players = serde_json::from_str(r#"[
            {"championName":"Ahri","team":"ORDER","position":"","level":7,"riotId":"Igrac#EUNE"},
            {"championName":"Target Dummy","team":"CHAOS","position":"","level":1,"riotId":"Target Dummy"}
        ]"#).unwrap();
        let events = serde_json::from_str(r#"{"Events":[]}"#).unwrap();
        let result =
            serde_json::to_value(snapshot(stats, true, players, events, Some("igrac#eune")))
                .unwrap();
        assert_eq!(result["practiceTool"], true);
        assert_eq!(result["players"][0]["you"], true);
        assert_eq!(result["players"][1]["you"], false);
        assert!(
            !result.to_string().contains("Igrac"),
            "Riot IDs stay out of the UI payload"
        );
    }
}
