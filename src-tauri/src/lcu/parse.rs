//! Tolerant JSON -> model conversion. The LCU is an undocumented, patch-to-patch API, so every
//! field is read defensively (missing / wrong type = default) instead of failing the whole poll.

use std::collections::HashMap;

use serde_json::Value;

use super::models::{
    CsBans, CsPlayer, ChampSelectSession, RankEntry, RankedStats, Summoner,
};

fn str_of(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}
fn i32_of(v: &Value, key: &str) -> i32 {
    v.get(key).and_then(Value::as_i64).unwrap_or(0) as i32
}
fn u32_of(v: &Value, key: &str) -> u32 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0) as u32
}
fn u64_of(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}
fn bool_of(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/// GET /lol-summoner/v1/current-summoner
pub fn parse_summoner(v: &Value) -> Option<Summoner> {
    let mut game_name = str_of(v, "gameName");
    let mut tag_line = str_of(v, "tagLine");
    if game_name.is_empty() {
        // Older payloads: only displayName ("Name" or legacy name)
        game_name = str_of(v, "displayName");
        tag_line = String::new();
    }
    if game_name.is_empty() {
        return None;
    }
    Some(Summoner {
        summoner_id: u64_of(v, "summonerId"),
        account_id: u64_of(v, "accountId"),
        game_name,
        tag_line,
        summoner_level: u32_of(v, "summonerLevel"),
        profile_icon_id: i32_of(v, "profileIconId"),
        puuid: str_of(v, "puuid"),
        percent_to_next_level: u32_of(v, "percentCompleteForNextLevel"),
    })
}

fn title_case(s: &str) -> String {
    let lower = s.to_lowercase();
    let mut chars = lower.chars();
    match chars.next() {
        Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn parse_rank_entry(q: &Value, queue: &str) -> Option<RankEntry> {
    let tier = str_of(q, "tier");
    if tier.is_empty() || tier.eq_ignore_ascii_case("NA") || tier.eq_ignore_ascii_case("NONE") {
        return None; // unranked / placements not finished
    }
    let division = str_of(q, "division");
    let division = if division.eq_ignore_ascii_case("NA") || division.eq_ignore_ascii_case("NONE") {
        String::new()
    } else {
        division
    };
    Some(RankEntry {
        queue: queue.to_string(),
        tier: title_case(&tier),
        division,
        league_points: i32_of(q, "leaguePoints"),
        wins: u32_of(q, "wins"),
        losses: u32_of(q, "losses"),
        is_provisional: bool_of(q, "isProvisional"),
    })
}

/// GET /lol-ranked/v1/current-ranked-stats
pub fn parse_ranked(v: &Value) -> RankedStats {
    let find = |queue: &str| -> Option<RankEntry> {
        if let Some(q) = v.get("queueMap").and_then(|m| m.get(queue)) {
            return parse_rank_entry(q, queue);
        }
        v.get("queues")
            .and_then(Value::as_array)
            .and_then(|arr| arr.iter().find(|q| q.get("queueType").and_then(Value::as_str) == Some(queue)))
            .and_then(|q| parse_rank_entry(q, queue))
    };
    RankedStats {
        solo_duo: find("RANKED_SOLO_5x5"),
        tft: find("RANKED_TFT"),
    }
}

/// GET /lol-champ-select/v1/session
pub fn parse_champ_select(v: &Value, now_ms: u64) -> ChampSelectSession {
    // Pick actions, keyed by the acting cell (cell ids are unique across both teams).
    let mut locked: HashMap<i32, i32> = HashMap::new();
    let mut hover: HashMap<i32, i32> = HashMap::new();
    if let Some(rounds) = v.get("actions").and_then(Value::as_array) {
        for action in rounds.iter().filter_map(Value::as_array).flatten() {
            if action.get("type").and_then(Value::as_str) != Some("pick") {
                continue;
            }
            let cell = i32_of(action, "actorCellId");
            let champ = i32_of(action, "championId");
            if bool_of(action, "completed") {
                if champ != 0 {
                    locked.insert(cell, champ);
                }
            } else if champ != 0 {
                hover.insert(cell, champ);
            }
        }
    }

    let local_cell = v.get("localPlayerCellId").and_then(Value::as_i64).unwrap_or(-1) as i32;

    let team = |key: &str| -> Vec<CsPlayer> {
        v.get(key)
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .map(|p| {
                        let cell = i32_of(p, "cellId");
                        let locked_id = locked.get(&cell).copied().unwrap_or(0);
                        let hovered = if locked_id != 0 {
                            0
                        } else {
                            hover
                                .get(&cell)
                                .copied()
                                .filter(|c| *c != 0)
                                .or_else(|| Some(i32_of(p, "championPickIntent")).filter(|c| *c != 0))
                                .or_else(|| Some(i32_of(p, "championId")).filter(|c| *c != 0))
                                .unwrap_or(0)
                        };
                        CsPlayer {
                            cell_id: cell,
                            champion_id: locked_id,
                            hovered_champion_id: hovered,
                            locked: locked_id != 0,
                            assigned_position: str_of(p, "assignedPosition").to_uppercase(),
                            puuid: str_of(p, "puuid"),
                            game_name: str_of(p, "gameName"),
                            tag_line: str_of(p, "tagLine"),
                            spell1_id: i32_of(p, "spell1Id"),
                            spell2_id: i32_of(p, "spell2Id"),
                            is_local: cell == local_cell,
                        }
                    })
                    .collect()
            })
            .unwrap_or_default()
    };

    let ban_list = |key: &str| -> Vec<i32> {
        v.get("bans")
            .and_then(|b| b.get(key))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_i64).map(|x| x as i32).filter(|x| *x > 0).collect())
            .unwrap_or_default()
    };

    let timer = v.get("timer");
    let is_infinite = timer.map(|t| bool_of(t, "isInfinite")).unwrap_or(false);
    let left = timer.map(|t| u64_of(t, "adjustedTimeLeftInPhase")).unwrap_or(0);

    ChampSelectSession {
        phase: timer.map(|t| str_of(t, "phase")).unwrap_or_default(),
        timer_ends_at_ms: if is_infinite || left == 0 { None } else { Some(now_ms + left) },
        is_infinite,
        local_player_cell_id: local_cell,
        my_team: team("myTeam"),
        their_team: team("theirTeam"),
        bans: CsBans {
            my_team: ban_list("myTeamBans"),
            their_team: ban_list("theirTeamBans"),
        },
        is_custom_game: bool_of(v, "isCustomGame"),
    }
}
