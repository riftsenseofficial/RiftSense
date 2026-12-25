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
        region: String::new(),
    })
}

/// GET /riotclient/region-locale
pub fn parse_region(v: &Value) -> String {
    str_of(v, "region").to_uppercase()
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
    // Completed ban actions, keyed by actor cell. `bans.myTeamBans/theirTeamBans` are often empty
    // until the whole ban phase is revealed, so these keep "already banned" accurate mid-phase.
    let mut banned_by: Vec<(i32, i32)> = Vec::new();
    let local_cell = v.get("localPlayerCellId").and_then(Value::as_i64).unwrap_or(-1) as i32;
    let mut my_ban_turn = false;
    if let Some(rounds) = v.get("actions").and_then(Value::as_array) {
        for action in rounds.iter().filter_map(Value::as_array).flatten() {
            if action.get("type").and_then(Value::as_str) == Some("ban") {
                let cell = i32_of(action, "actorCellId");
                let champ = i32_of(action, "championId");
                let done = bool_of(action, "completed");
                if done && champ > 0 {
                    banned_by.push((cell, champ));
                }
                if cell == local_cell && !done && bool_of(action, "isInProgress") {
                    my_ban_turn = true;
                }
                continue;
            }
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
                        // Ranked Solo/Duo hides the other players' names in champion select. Riot
                        // forbids revealing them, so a hidden player gets no name and no puuid here:
                        // nothing downstream can look them up (their stats come on the loading screen).
                        let is_local = cell == local_cell;
                        let hidden = !is_local
                            && (str_of(p, "nameVisibilityType").eq_ignore_ascii_case("HIDDEN")
                                || str_of(p, "gameName").is_empty());
                        let keep = |key: &str| if hidden { String::new() } else { str_of(p, key) };
                        CsPlayer {
                            cell_id: cell,
                            champion_id: locked_id,
                            hovered_champion_id: hovered,
                            locked: locked_id != 0,
                            assigned_position: str_of(p, "assignedPosition").to_uppercase(),
                            puuid: keep("puuid"),
                            game_name: keep("gameName"),
                            tag_line: keep("tagLine"),
                            spell1_id: i32_of(p, "spell1Id"),
                            spell2_id: i32_of(p, "spell2Id"),
                            is_local,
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

    let my_cells: Vec<i32> = v
        .get("myTeam")
        .and_then(Value::as_array)
        .map(|a| a.iter().map(|p| i32_of(p, "cellId")).collect())
        .unwrap_or_default();
    let mut my_bans = ban_list("myTeamBans");
    let mut their_bans = ban_list("theirTeamBans");
    for (cell, champ) in banned_by {
        let list = if my_cells.contains(&cell) { &mut my_bans } else { &mut their_bans };
        if !list.contains(&champ) {
            list.push(champ);
        }
    }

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
            my_team: my_bans,
            their_team: their_bans,
        },
        is_custom_game: bool_of(v, "isCustomGame"),
        my_ban_turn,
    }
}

/// Your ban action for a click on a suggested ban.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BanAction {
    pub id: i64,
    /// True during YOUR ban turn: the ban is locked right away (`completed: true`). False = your
    /// next ban slot: the champion is only hovered on it (`completed: false`) until your turn.
    pub in_progress: bool,
}

/// Which champ-select action a ban of `champion_id` should go to, from a raw
/// GET /lol-champ-select/v1/session payload: the action with `actorCellId == localPlayerCellId`
/// that `isInProgress`, else your next not completed ban. Errors are user-facing (toasts).
pub fn find_ban_action(v: &Value, champion_id: i32) -> Result<BanAction, String> {
    let local = v
        .get("localPlayerCellId")
        .and_then(Value::as_i64)
        .ok_or_else(|| "Could not tell which slot is yours".to_string())?;

    let phase = v
        .get("timer")
        .map(|t| str_of(t, "phase"))
        .unwrap_or_default();
    if phase == "PLANNING" {
        return Err("Bans haven't started yet (planning phase)".into());
    }

    let mut target: Option<BanAction> = None;
    let mut next_mine: Option<BanAction> = None;
    let mut already_banned_by_me = false;
    let mut taken = false;
    if let Some(rounds) = v.get("actions").and_then(Value::as_array) {
        for a in rounds.iter().filter_map(Value::as_array).flatten() {
            if a.get("type").and_then(Value::as_str) != Some("ban") {
                continue;
            }
            let mine = a.get("actorCellId").and_then(Value::as_i64) == Some(local);
            let done = bool_of(a, "completed");
            if done && i32_of(a, "championId") == champion_id {
                taken = true;
            }
            if mine && done {
                already_banned_by_me = true;
            }
            if mine && !done {
                if let Some(id) = a.get("id").and_then(Value::as_i64) {
                    if bool_of(a, "isInProgress") {
                        target = Some(BanAction { id, in_progress: true });
                    } else if next_mine.is_none() {
                        next_mine = Some(BanAction { id, in_progress: false });
                    }
                }
            }
        }
    }
    for key in ["myTeamBans", "theirTeamBans"] {
        if let Some(list) = v.get("bans").and_then(|b| b.get(key)).and_then(Value::as_array) {
            if list.iter().filter_map(Value::as_i64).any(|x| x == champion_id as i64) {
                taken = true;
            }
        }
    }
    if taken {
        return Err("That champion is already banned".into());
    }
    match target.or(next_mine) {
        Some(a) => Ok(a),
        None if already_banned_by_me => Err("You've already banned this draft".into()),
        None => Err("It's not your turn to ban yet".into()),
    }
}

/// What a click on a suggested pick should do in the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PickAction {
    pub id: i64,
    /// True while it is YOUR pick turn: the pick can be locked in right away.
    pub in_progress: bool,
}

/// Your own, not yet completed pick action. Hovering (PATCH championId) is allowed on it at any
/// time of the draft (planning phase = pick intent, other players' turns = hover); locking in only
/// while it is in progress. Fails with a readable message when the champion is banned, already
/// picked by someone else, or you've already locked in.
pub fn find_pick_action(v: &Value, champion_id: i32) -> Result<PickAction, String> {
    let local = v
        .get("localPlayerCellId")
        .and_then(Value::as_i64)
        .ok_or_else(|| "Could not tell which slot is yours".to_string())?;

    let mut mine: Option<PickAction> = None;
    let mut locked_by_me = false;
    let mut banned = false;
    let mut taken = false;
    if let Some(rounds) = v.get("actions").and_then(Value::as_array) {
        for a in rounds.iter().filter_map(Value::as_array).flatten() {
            let kind = a.get("type").and_then(Value::as_str).unwrap_or("");
            let is_me = a.get("actorCellId").and_then(Value::as_i64) == Some(local);
            let done = bool_of(a, "completed");
            let champ = i32_of(a, "championId");
            if kind == "ban" && done && champ == champion_id {
                banned = true;
            }
            if kind != "pick" {
                continue;
            }
            if done && champ == champion_id && !is_me {
                taken = true;
            }
            if is_me && done {
                locked_by_me = true;
            }
            // The in-progress action wins; otherwise your next not completed pick.
            if is_me && !done && !mine.is_some_and(|m| m.in_progress) {
                if let Some(id) = a.get("id").and_then(Value::as_i64) {
                    let in_progress = bool_of(a, "isInProgress");
                    if in_progress || mine.is_none() {
                        mine = Some(PickAction { id, in_progress });
                    }
                }
            }
        }
    }
    for key in ["myTeamBans", "theirTeamBans"] {
        if let Some(list) = v.get("bans").and_then(|b| b.get(key)).and_then(Value::as_array) {
            if list.iter().filter_map(Value::as_i64).any(|x| x == champion_id as i64) {
                banned = true;
            }
        }
    }
    if banned {
        return Err("That champion is banned".into());
    }
    if taken {
        return Err("That champion is already picked".into());
    }
    match mine {
        Some(a) => Ok(a),
        None if locked_by_me => Err("You've already locked in your champion".into()),
        None => Err("No pick slot found for you in this champion select".into()),
    }
}

#[cfg(test)]
mod pick_tests {
    use super::*;
    use serde_json::json;
    fn sess(actions: serde_json::Value) -> serde_json::Value {
        json!({"localPlayerCellId":2,"timer":{"phase":"BAN_PICK"},
          "bans":{"myTeamBans":[],"theirTeamBans":[]},"actions":actions})
    }
    #[test] fn hover_before_turn_and_lock_on_turn() {
        let s = sess(json!([[{"id":1,"actorCellId":2,"type":"ban","championId":0,"completed":true,"isInProgress":false}],
                             [{"id":9,"actorCellId":0,"type":"pick","championId":32,"completed":true,"isInProgress":false},
                              {"id":11,"actorCellId":2,"type":"pick","championId":0,"completed":false,"isInProgress":false}]]));
        assert_eq!(find_pick_action(&s, 266), Ok(PickAction { id: 11, in_progress: false }));
        assert!(find_pick_action(&s, 32).unwrap_err().contains("already picked"));
        let s = sess(json!([[{"id":11,"actorCellId":2,"type":"pick","championId":0,"completed":false,"isInProgress":true}]]));
        assert_eq!(find_pick_action(&s, 266), Ok(PickAction { id: 11, in_progress: true }));
    }
    #[test] fn refuses_banned_and_done() {
        let s = sess(json!([[{"id":3,"actorCellId":5,"type":"ban","championId":266,"completed":true,"isInProgress":false},
                             {"id":11,"actorCellId":2,"type":"pick","championId":0,"completed":false,"isInProgress":true}]]));
        assert!(find_pick_action(&s, 266).unwrap_err().contains("banned"));
        let s = sess(json!([[{"id":11,"actorCellId":2,"type":"pick","championId":64,"completed":true,"isInProgress":false}]]));
        assert!(find_pick_action(&s, 266).unwrap_err().contains("already locked in"));
    }
}

#[cfg(test)]
mod ban_tests {
    use super::*;
    use serde_json::json;
    fn sess(actions: serde_json::Value, phase: &str) -> serde_json::Value {
        json!({"localPlayerCellId":2,"timer":{"phase":phase,"adjustedTimeLeftInPhase":20000},
          "myTeam":[{"cellId":0},{"cellId":1},{"cellId":2}],"theirTeam":[{"cellId":5},{"cellId":6}],
          "bans":{"myTeamBans":[],"theirTeamBans":[]},"actions":actions})
    }
    #[test] fn my_turn() {
        let s = sess(json!([[{"id":1,"actorCellId":0,"type":"ban","championId":103,"completed":true,"isInProgress":false},
                             {"id":3,"actorCellId":2,"type":"ban","championId":0,"completed":false,"isInProgress":true},
                             {"id":7,"actorCellId":5,"type":"ban","championId":238,"completed":true,"isInProgress":false}]]),"BAN_PICK");
        assert_eq!(find_ban_action(&s, 266), Ok(BanAction { id: 3, in_progress: true }));
        assert!(find_ban_action(&s, 103).unwrap_err().contains("already banned"));
        let cs = parse_champ_select(&s, 0);
        assert!(cs.my_ban_turn);
        assert_eq!(cs.bans.my_team, vec![103]);
        assert_eq!(cs.bans.their_team, vec![238]);
    }
    #[test] fn not_turn() {
        // Your ban slot exists but it isn't your turn yet: the champion is hovered on it.
        let s = sess(json!([[{"id":3,"actorCellId":2,"type":"ban","championId":0,"completed":false,"isInProgress":false}]]),"BAN_PICK");
        assert_eq!(find_ban_action(&s, 266), Ok(BanAction { id: 3, in_progress: false }));
        let s = sess(json!([[{"id":4,"actorCellId":0,"type":"ban","championId":0,"completed":false,"isInProgress":true}]]),"BAN_PICK");
        assert!(find_ban_action(&s, 266).unwrap_err().contains("not your turn"));
        assert!(!parse_champ_select(&s,0).my_ban_turn);
        let s = sess(json!([[{"id":3,"actorCellId":2,"type":"ban","championId":0,"completed":false,"isInProgress":true}]]),"PLANNING");
        assert!(find_ban_action(&s, 266).unwrap_err().contains("planning"));
        let s = sess(json!([[{"id":3,"actorCellId":2,"type":"ban","championId":12,"completed":true,"isInProgress":false}]]),"BAN_PICK");
        assert!(find_ban_action(&s, 266).unwrap_err().contains("already banned this draft"));
    }
}

#[cfg(test)]
mod hidden_name_tests {
    use super::*;
    use serde_json::json;
    #[test] fn hidden_players_get_no_name_or_puuid() {
        let s = json!({"localPlayerCellId":0,"timer":{"phase":"BAN_PICK"},"actions":[],
          "bans":{"myTeamBans":[],"theirTeamBans":[]},
          "myTeam":[
            {"cellId":0,"puuid":"me","gameName":"Me","tagLine":"EUW","nameVisibilityType":"HIDDEN"},
            {"cellId":1,"puuid":"p1","gameName":"","tagLine":"","nameVisibilityType":"HIDDEN"},
            {"cellId":2,"puuid":"p2","gameName":"Friend","tagLine":"EUW","nameVisibilityType":"HIDDEN"},
            {"cellId":3,"puuid":"p3","gameName":"Duo","tagLine":"EUW","nameVisibilityType":"VISIBLE"}],
          "theirTeam":[{"cellId":5,"puuid":"e1","gameName":""}]});
        let cs = parse_champ_select(&s, 0);
        assert_eq!(cs.my_team[0].puuid, "me");
        assert_eq!(cs.my_team[1].puuid, "");
        assert_eq!(cs.my_team[2].puuid, "");
        assert_eq!(cs.my_team[2].game_name, "");
        assert_eq!(cs.my_team[3].game_name, "Duo");
        assert_eq!(cs.their_team[0].puuid, "");
    }
}
