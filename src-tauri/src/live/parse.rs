//! Live Client Data -> models. Everything is read defensively; a missing field never fails the poll.

use std::collections::HashMap;

use serde_json::Value;

use super::models::{ActivePlayer, ActiveRunes,GameEvent, KillEvent, LiveAbility, LiveGame, LiveItem, LivePlayer, Objective};

// ---------------------------------------------------------------- objective rules (game seconds)
// These change with patches. They are the ONLY place to edit when Riot retimes an objective.
// The Live Client API does not expose objective timers; we derive them from kill events + these rules.
const DRAGON_FIRST_SPAWN: f64 = 300.0;
const DRAGON_RESPAWN: f64 = 300.0;
const ELDER_RESPAWN: f64 = 360.0;
const SOUL_AT_DRAGONS: u32 = 4;
const GRUB_SPAWN: f64 = 360.0;
const GRUB_TOTAL: u32 = 3;
const HERALD_SPAWN: f64 = 840.0; // grubs despawn when the Herald appears
const HERALD_DESPAWN: f64 = 1185.0;
const BARON_SPAWN: f64 = 1200.0;
const BARON_RESPAWN: f64 = 360.0;

fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}
fn n(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}
fn u(v: &Value, k: &str) -> u32 {
    v.get(k).and_then(Value::as_u64).unwrap_or(0) as u32
}
fn b(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(false)
}

/// GET /liveclientdata/allgamedata
pub fn parse_all(v: &Value) -> Option<LiveGame> {
    let game_time = v.get("gameData").map(|g| n(g, "gameTime"))?;

    let active_raw = v.get("activePlayer");
    let active_riot_id = active_raw.map(|a| s(a, "riotId")).unwrap_or_default();
    let active_name = active_raw.map(|a| s(a, "summonerName")).unwrap_or_default();

    let mut players: Vec<LivePlayer> = v
        .get("allPlayers")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().map(parse_player).collect())
        .unwrap_or_default();

    // Mark the active player (riotId is "Name#TAG"; older payloads only have summonerName).
    for p in players.iter_mut() {
        p.is_active = (!active_riot_id.is_empty() && p.riot_id == active_riot_id)
            || (!active_name.is_empty() && p.summoner_name == active_name);
    }

    let active = active_raw.map(|a| {
        let me = players.iter().find(|p| p.is_active);
        ActivePlayer {
            riot_id: active_riot_id.clone(),
            summoner_name: active_name.clone(),
            champion_name: me.map(|p| p.champion_name.clone()).unwrap_or_default(),
            champion_id: me.map(|p| p.champion_id.clone()).unwrap_or_default(),
            team: me.map(|p| p.team.clone()).unwrap_or_default(),
            level: u(a, "level"),
            current_gold: n(a, "currentGold"),
            abilities: parse_abilities(a),
            kills: me.map(|p| p.kills).unwrap_or(0),
            deaths: me.map(|p| p.deaths).unwrap_or(0),
            assists: me.map(|p| p.assists).unwrap_or(0),
            cs: me.map(|p| p.cs).unwrap_or(0),
            current_health: a.get("championStats").map(|c| n(c, "currentHealth")).unwrap_or(0.0),
            max_health: a.get("championStats").map(|c| n(c, "maxHealth")).unwrap_or(0.0),
            runes: a.get("fullRunes").and_then(parse_runes),
        }
    });

    let events: Vec<&Value> = v
        .get("events")
        .and_then(|e| e.get("Events"))
        .and_then(Value::as_array)
        .map(|a| a.iter().collect())
        .unwrap_or_default();

    let kills = events
        .iter()
        .filter(|e| s(e, "EventName") == "ChampionKill")
        .map(|e| KillEvent {
            time: n(e, "EventTime"),
            killer: s(e, "KillerName"),
            victim: s(e, "VictimName"),
            assisters: e
                .get("Assisters")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default(),
        })
        .collect();

    Some(LiveGame {
        game_time,
        game_mode: v.get("gameData").map(|g| s(g, "gameMode")).unwrap_or_default(),
        map_number: v.get("gameData").map(|g| n(g, "mapNumber") as i32).unwrap_or(0),
        active,
        objectives: objectives(&events, &players, game_time),
        events: events
            .iter()
            .map(|e| GameEvent {
                name: s(e, "EventName"),
                time: n(e, "EventTime"),
                target: ["InhibKilled", "InhibRespawned", "InhibRespawningSoon", "TurretKilled"]
                    .iter()
                    .map(|k| s(e, k))
                    .find(|v| !v.is_empty()),
            })
            .filter(|e| !e.name.is_empty())
            .collect(),
        players,
        kills,
    })
}

/// activePlayer.fullRunes: keystone, both trees and the general runes (ids).
pub fn parse_runes(r: &Value) -> Option<ActiveRunes> {
    let id = |v: Option<&Value>| v.map(|x| n(x, "id") as i32).unwrap_or(0);
    let keystone_id = id(r.get("keystone"));
    if keystone_id == 0 {
        return None;
    }
    Some(ActiveRunes {
        keystone_id,
        keystone: r.get("keystone").map(|k| s(k, "displayName")).unwrap_or_default(),
        primary_tree_id: id(r.get("primaryRuneTree")),
        secondary_tree_id: id(r.get("secondaryRuneTree")),
        rune_ids: r
            .get("generalRunes")
            .and_then(Value::as_array)
            .map(|a| a.iter().map(|x| n(x, "id") as i32).filter(|i| *i > 0).collect())
            .unwrap_or_default(),
    })
}

#[cfg(test)]
mod rune_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn reads_full_runes() {
        let r = parse_runes(&json!({
            "keystone": {"id": 8010, "displayName": "Conqueror"},
            "primaryRuneTree": {"id": 8000}, "secondaryRuneTree": {"id": 8400},
            "generalRunes": [{"id": 8010}, {"id": 9111}, {"id": 9104}, {"id": 8299}, {"id": 8444}, {"id": 8453}]
        }))
        .unwrap();
        assert_eq!((r.keystone_id, r.keystone.as_str(), r.primary_tree_id, r.secondary_tree_id), (8010, "Conqueror", 8000, 8400));
        assert_eq!(r.rune_ids.len(), 6);
        assert!(parse_runes(&json!({})).is_none());
    }
}

fn parse_abilities(active: &Value) -> Vec<LiveAbility> {
    let Some(ab) = active.get("abilities") else { return Vec::new() };
    ["Q", "W", "E", "R", "Passive"]
        .iter()
        .filter_map(|k| {
            ab.get(*k).map(|a| LiveAbility {
                key: k.to_string(),
                name: s(a, "displayName"),
                level: u(a, "abilityLevel"),
            })
        })
        .collect()
}

/// "game_character_displayname_MonkeyKing" -> "MonkeyKing" (Data Dragon id, any client language).
fn champion_id(raw: &str) -> String {
    raw.strip_prefix("game_character_displayname_").unwrap_or("").to_string()
}

#[cfg(test)]
mod champion_id_tests {
    #[test]
    fn strips_the_raw_prefix() {
        assert_eq!(super::champion_id("game_character_displayname_MonkeyKing"), "MonkeyKing");
        assert_eq!(super::champion_id("Wukong"), "");
        assert_eq!(super::champion_id(""), "");
    }
}

fn parse_player(p: &Value) -> LivePlayer {
    let scores = p.get("scores");
    let sc = |k: &str| scores.map(|x| u(x, k)).unwrap_or(0);
    let spells = p
        .get("summonerSpells")
        .map(|sp| {
            ["summonerSpellOne", "summonerSpellTwo"]
                .iter()
                .map(|k| sp.get(*k).map(|x| s(x, "displayName")).unwrap_or_default())
                .collect()
        })
        .unwrap_or_default();
    let spell_ids = p
        .get("summonerSpells")
        .map(|sp| {
            ["summonerSpellOne", "summonerSpellTwo"]
                .iter()
                .map(|k| sp.get(*k).map(|x| spell_id(&s(x, "rawDisplayName"))).unwrap_or_default())
                .collect()
        })
        .unwrap_or_default();
    let runes = p.get("runes");
    let rune_id = |k: &str| runes.and_then(|r| r.get(k)).map(|x| n(x, "id") as i32).unwrap_or(0);

    LivePlayer {
        summoner_name: s(p, "summonerName"),
        riot_id: s(p, "riotId"),
        champion_name: s(p, "championName"),
        champion_id: champion_id(&s(p, "rawChampionName")),
        team: s(p, "team"),
        position: s(p, "position"),
        level: u(p, "level"),
        is_dead: b(p, "isDead"),
        respawn_timer: n(p, "respawnTimer"),
        is_bot: b(p, "isBot"),
        is_active: false,
        kills: sc("kills"),
        deaths: sc("deaths"),
        assists: sc("assists"),
        cs: sc("creepScore"),
        ward_score: scores.map(|x| n(x, "wardScore")).unwrap_or(0.0),
        items: p
            .get("items")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .map(|i| LiveItem {
                        id: n(i, "itemID") as i32,
                        name: s(i, "displayName"),
                        count: u(i, "count").max(1),
                        price: u(i, "price"),
                        slot: n(i, "slot") as i32,
                        can_use: b(i, "canUse"),
                    })
                    .collect()
            })
            .unwrap_or_default(),
        spells,
        spell_ids,
        keystone_id: rune_id("keystone"),
        secondary_tree_id: rune_id("secondaryRuneTree"),
    }
}

/// "GeneratedTip_SummonerSpell_SummonerFlash_DisplayName" -> "SummonerFlash" (Data Dragon id).
fn spell_id(raw: &str) -> String {
    raw.strip_prefix("GeneratedTip_SummonerSpell_")
        .and_then(|r| r.strip_suffix("_DisplayName"))
        .unwrap_or("")
        .to_string()
}

#[cfg(test)]
mod spell_id_tests {
    #[test]
    fn strips_the_raw_spell_name() {
        assert_eq!(super::spell_id("GeneratedTip_SummonerSpell_SummonerFlash_DisplayName"), "SummonerFlash");
        assert_eq!(super::spell_id("Flash"), "");
    }
}

// ---------------------------------------------------------------- objectives

fn named<'a>(events: &[&'a Value], name: &str) -> Vec<&'a Value> {
    events.iter().copied().filter(|e| s(e, "EventName") == name).collect()
}

fn objectives(events: &[&Value], players: &[LivePlayer], now: f64) -> Vec<Objective> {
    // Map every spelling of a player's name to a team, for dragon-soul counting.
    let mut team_of: HashMap<String, String> = HashMap::new();
    for p in players {
        team_of.insert(p.summoner_name.clone(), p.team.clone());
        team_of.insert(p.riot_id.clone(), p.team.clone());
        if let Some((name, _)) = p.riot_id.split_once('#') {
            team_of.insert(name.to_string(), p.team.clone());
        }
    }

    vec![
        dragon(events, &team_of, now),
        baron(events, now),
        herald(events, now),
        grubs(events, now),
    ]
}

fn timed(kind: &str, last_kill: Option<f64>, first_spawn: f64, respawn: f64, now: f64, detail: Option<String>) -> Objective {
    let spawn_at = last_kill.map(|t| t + respawn).unwrap_or(first_spawn);
    let status = if now >= spawn_at {
        "up"
    } else if last_kill.is_some() {
        "dead"
    } else {
        "pending"
    };
    Objective {
        kind: kind.to_string(),
        status: status.to_string(),
        spawn_at: Some(spawn_at),
        detail,
    }
}

fn dragon(events: &[&Value], team_of: &HashMap<String, String>, now: f64) -> Objective {
    let mut last: Option<f64> = None;
    let mut counts: HashMap<String, u32> = HashMap::new();
    let mut soul = false;

    for e in named(events, "DragonKill") {
        let t = n(e, "EventTime");
        last = Some(t);
        if s(e, "DragonType").eq_ignore_ascii_case("Elder") {
            continue;
        }
        let team = team_of.get(&s(e, "KillerName")).cloned().unwrap_or_default();
        let c = counts.entry(team).or_insert(0);
        *c += 1;
        if *c >= SOUL_AT_DRAGONS {
            soul = true;
        }
    }

    let order = counts.get("ORDER").copied().unwrap_or(0);
    let chaos = counts.get("CHAOS").copied().unwrap_or(0);
    let detail = Some(format!("Blue {order} · Red {chaos}"));
    if soul {
        timed("Elder Dragon", last, last.unwrap_or(0.0) + ELDER_RESPAWN, ELDER_RESPAWN, now, detail)
    } else {
        timed("Dragon", last, DRAGON_FIRST_SPAWN, DRAGON_RESPAWN, now, detail)
    }
}

fn baron(events: &[&Value], now: f64) -> Objective {
    let last = named(events, "BaronKill").iter().map(|e| n(e, "EventTime")).last();
    timed("Baron", last, BARON_SPAWN, BARON_RESPAWN, now, None)
}

fn herald(events: &[&Value], now: f64) -> Objective {
    let taken = !named(events, "HeraldKill").is_empty();
    let (status, spawn_at) = if taken {
        ("taken", None)
    } else if now < HERALD_SPAWN {
        ("pending", Some(HERALD_SPAWN))
    } else if now >= HERALD_DESPAWN {
        ("expired", None)
    } else {
        ("up", Some(HERALD_SPAWN))
    };
    Objective {
        kind: "Herald".to_string(),
        status: status.to_string(),
        spawn_at,
        detail: None,
    }
}

fn grubs(events: &[&Value], now: f64) -> Objective {
    let killed = named(events, "HordeKill").len() as u32;
    let (status, spawn_at) = if killed >= GRUB_TOTAL {
        ("taken", None)
    } else if now < GRUB_SPAWN {
        ("pending", Some(GRUB_SPAWN))
    } else if now >= HERALD_SPAWN {
        ("expired", None)
    } else {
        ("up", Some(GRUB_SPAWN))
    };
    Objective {
        kind: "Voidgrubs".to_string(),
        status: status.to_string(),
        spawn_at,
        detail: Some(format!("{}/{} taken", killed.min(GRUB_TOTAL), GRUB_TOTAL)),
    }
}
