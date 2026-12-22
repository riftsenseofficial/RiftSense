//! Match history + end-of-game reader.
//!
//! Endpoints (all read-only):
//!   GET /lol-match-history/v1/products/lol/current-summoner/matches   recent games (list)
//!   GET /lol-match-history/v1/games/{id}                              one game with the full roster
//!   GET /lol-match-history/v1/game-timelines/{id}                     frames + events (best effort)
//!   GET /lol-end-of-game/v1/eog-stats-block                           only valid right after a game
//!
//! LCU payloads change between patches, so everything is read tolerantly: a missing field becomes
//! 0 / "" and never an error. The frontend (`src/engine/postMatchEngine.ts`) copes with partial data
//! and labels its output as an estimate.

use std::sync::Arc;

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use super::{connector::LcuClient, LcuState};

// ------------------------------------------------------------------ models (camelCase on the wire)

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RosterEntry {
    pub participant_id: i32,
    pub team_id: i32,
    pub champion_id: i32,
    pub name: String,
    /// Riot ID tag ("EUW"); empty for old games. Lets the app open that player's profile.
    pub tag_line: String,
    pub kills: i32,
    pub deaths: i32,
    pub assists: i32,
    pub gold: i64,
    pub damage: i64,
    pub cs: i32,
    pub is_me: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TeamLine {
    pub team_id: i32,
    pub win: bool,
    pub towers: i32,
    pub inhibitors: i32,
    pub barons: i32,
    pub dragons: i32,
    pub heralds: i32,
}

/// Per-10-minute buckets from the participant timeline: index 0 = 0-10 min, 1 = 10-20 ...
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Deltas {
    pub gold_per_min: Vec<f64>,
    pub cs_per_min: Vec<f64>,
    /// vs the lane opponent (can be empty)
    pub cs_diff_per_min: Vec<f64>,
    pub xp_diff_per_min: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MatchSummary {
    pub game_id: u64,
    /// "EUW1": with game_id it makes the Match-V5 id ("EUW1_123") for the Riot timeline.
    pub platform_id: String,
    /// epoch milliseconds
    pub created_at: u64,
    pub duration_sec: u32,
    pub queue_id: i32,
    pub game_mode: String,
    /// "16.24.735.1" (empty when unknown): the patch the game was played on.
    pub game_version: String,
    pub win: bool,
    /// Remake (early surrender before ~3:30): not a real win or loss, left out of win rates.
    pub remake: bool,
    pub participant_id: i32,
    pub team_id: i32,
    pub champion_id: i32,
    pub spell1_id: i32,
    pub spell2_id: i32,
    /// "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY" | ""
    pub lane: String,
    pub level: i32,
    pub kills: i32,
    pub deaths: i32,
    pub assists: i32,
    /// lane + jungle minions
    pub cs: i32,
    pub gold: i64,
    pub damage: i64,
    pub vision_score: i32,
    pub items: Vec<i32>,
    /// All players when the payload has them (list payloads may only contain you).
    pub roster: Vec<RosterEntry>,
    pub teams: Vec<TeamLine>,
    pub deltas: Deltas,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimelineFrame {
    pub t_ms: u64,
    pub gold_blue: i64,
    pub gold_red: i64,
    /// the requested participant
    pub my_gold: i64,
    pub my_cs: i32,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEvent {
    pub t_ms: u64,
    /// "kill" | "monster" | "building" | "ward" | "wardKill"
    pub kind: String,
    /// participant id (0 = none)
    pub actor: i32,
    pub victim: i32,
    pub assists: Vec<i32>,
    /// 100 / 200: team that benefits from the event
    pub team_id: i32,
    /// monster type ("DRAGON", "BARON_NASHOR", "RIFTHERALD", "HORDE") or building type
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MatchTimeline {
    pub frames: Vec<TimelineFrame>,
    pub events: Vec<TimelineEvent>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchEnded {
    /// None when the end-of-game block wasn't readable in time; the UI then just refreshes history.
    pub game_id: Option<u64>,
    pub win: Option<bool>,
    pub game_mode: String,
    pub queue_type: String,
    pub duration_sec: u32,
}

// ------------------------------------------------------------------ tolerant getters

fn i(v: &Value, k: &str) -> i64 {
    v.get(k).and_then(Value::as_i64).unwrap_or(0)
}
fn f(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}
fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}
fn b(v: &Value, k: &str) -> bool {
    match v.get(k) {
        Some(Value::Bool(x)) => *x,
        Some(Value::String(t)) => t.eq_ignore_ascii_case("win") || t.eq_ignore_ascii_case("true"),
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        _ => false,
    }
}
fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// {"0-10": 5.1, "10-20": 6.0, "20-30": ..} -> [5.1, 6.0, ..] ordered by the first number.
fn buckets(timeline: &Value, key: &str) -> Vec<f64> {
    let Some(map) = timeline.get(key).and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut v: Vec<(i64, f64)> = map
        .iter()
        .map(|(k, val)| {
            let start = k
                .split('-')
                .next()
                .and_then(|n| n.parse().ok())
                .unwrap_or(0);
            (start, val.as_f64().unwrap_or(0.0))
        })
        .collect();
    v.sort_by_key(|(start, _)| *start);
    v.into_iter().map(|(_, x)| x).collect()
}

fn lane(timeline: &Value) -> String {
    let l = s(timeline, "lane");
    let support = s(timeline, "role").contains("SUPPORT");
    let out = match l.as_str() {
        "TOP" => "TOP",
        "JUNGLE" => "JUNGLE",
        "MIDDLE" | "MID" => "MIDDLE",
        "BOTTOM" | "BOT" if support => "UTILITY",
        "BOTTOM" | "BOT" => "BOTTOM",
        _ => "",
    };
    out.to_string()
}

/// The LCU's legacy timeline lane/role is often "NONE" on current patches. Whoever carries Smite
/// (spell id 11) is the jungler, so that wins; everything else falls back to the timeline guess.
fn lane_with_smite(timeline: &Value, spell1: i64, spell2: i64) -> String {
    if spell1 == 11 || spell2 == 11 {
        return "JUNGLE".to_string();
    }
    let l = lane(timeline);
    // Without Smite the timeline's "JUNGLE" is wrong (roams are logged as jungle); say unknown.
    if l == "JUNGLE" {
        String::new()
    } else {
        l
    }
}

// ------------------------------------------------------------------ parsing

/// Parse one game object. `my_puuid` / `my_name` identify the local player when the payload
/// contains several participants; a single-participant payload is assumed to be you.
pub fn parse_game(game: &Value, my_puuid: &str, my_name: &str) -> Option<MatchSummary> {
    let participants = arr(game, "participants");
    let identities = arr(game, "participantIdentities");
    if participants.is_empty() {
        return None;
    }

    let identity_of = |pid: i64| {
        identities
            .iter()
            .find(|x| i(x, "participantId") == pid)
            .and_then(|x| x.get("player"))
    };
    let is_me = |p: &Value| -> bool {
        let pid = i(p, "participantId");
        match identity_of(pid) {
            Some(pl) => {
                (!my_puuid.is_empty() && s(pl, "puuid") == my_puuid)
                    || (!my_name.is_empty()
                        && (s(pl, "gameName").eq_ignore_ascii_case(my_name)
                            || s(pl, "summonerName").eq_ignore_ascii_case(my_name)))
            }
            None => false,
        }
    };

    let me = participants
        .iter()
        .find(|p| is_me(p))
        .or(if participants.len() == 1 {
            participants.first()
        } else {
            None
        })?;

    let stats = me.get("stats").cloned().unwrap_or(Value::Null);
    let tl = me.get("timeline").cloned().unwrap_or(Value::Null);
    let my_pid = i(me, "participantId") as i32;

    let roster: Vec<RosterEntry> = if participants.len() > 1 {
        participants
            .iter()
            .map(|p| {
                let st = p.get("stats").cloned().unwrap_or(Value::Null);
                let pid = i(p, "participantId");
                let name = identity_of(pid)
                    .map(|pl| {
                        let g = s(pl, "gameName");
                        if g.is_empty() {
                            s(pl, "summonerName")
                        } else {
                            g
                        }
                    })
                    .unwrap_or_default();
                let tag_line = identity_of(pid).map(|pl| s(pl, "tagLine")).unwrap_or_default();
                RosterEntry {
                    participant_id: pid as i32,
                    team_id: i(p, "teamId") as i32,
                    champion_id: i(p, "championId") as i32,
                    name,
                    tag_line,
                    kills: i(&st, "kills") as i32,
                    deaths: i(&st, "deaths") as i32,
                    assists: i(&st, "assists") as i32,
                    gold: i(&st, "goldEarned"),
                    damage: i(&st, "totalDamageDealtToChampions"),
                    cs: (i(&st, "totalMinionsKilled") + i(&st, "neutralMinionsKilled")) as i32,
                    is_me: pid as i32 == my_pid,
                }
            })
            .collect()
    } else {
        Vec::new()
    };

    let teams: Vec<TeamLine> = arr(game, "teams")
        .iter()
        .map(|t| TeamLine {
            team_id: i(t, "teamId") as i32,
            win: b(t, "win"),
            towers: i(t, "towerKills") as i32,
            inhibitors: i(t, "inhibitorKills") as i32,
            barons: i(t, "baronKills") as i32,
            dragons: i(t, "dragonKills") as i32,
            heralds: i(t, "riftHeraldKills") as i32,
        })
        .collect();

    let items = (0..7)
        .map(|n| i(&stats, &format!("item{n}")) as i32)
        .collect();

    Some(MatchSummary {
        game_id: game.get("gameId").and_then(Value::as_u64).unwrap_or(0),
        platform_id: s(game, "platformId"),
        created_at: game
            .get("gameCreation")
            .and_then(Value::as_u64)
            .unwrap_or(0),
        duration_sec: i(game, "gameDuration") as u32,
        queue_id: i(game, "queueId") as i32,
        game_mode: s(game, "gameMode"),
        game_version: s(game, "gameVersion"),
        win: b(&stats, "win"),
        remake: b(&stats, "gameEndedInEarlySurrender"),
        participant_id: my_pid,
        team_id: i(me, "teamId") as i32,
        champion_id: i(me, "championId") as i32,
        spell1_id: i(me, "spell1Id") as i32,
        spell2_id: i(me, "spell2Id") as i32,
        lane: lane_with_smite(&tl, i(me, "spell1Id"), i(me, "spell2Id")),
        level: i(&stats, "champLevel") as i32,
        kills: i(&stats, "kills") as i32,
        deaths: i(&stats, "deaths") as i32,
        assists: i(&stats, "assists") as i32,
        cs: (i(&stats, "totalMinionsKilled") + i(&stats, "neutralMinionsKilled")) as i32,
        gold: i(&stats, "goldEarned"),
        damage: i(&stats, "totalDamageDealtToChampions"),
        vision_score: i(&stats, "visionScore") as i32,
        items,
        roster,
        teams,
        deltas: Deltas {
            gold_per_min: buckets(&tl, "goldPerMinDeltas"),
            cs_per_min: buckets(&tl, "creepsPerMinDeltas"),
            cs_diff_per_min: buckets(&tl, "csDiffPerMinDeltas"),
            xp_diff_per_min: buckets(&tl, "xpDiffPerMinDeltas"),
        },
    })
}

/// participants 1-5 are the blue team (100), 6-10 red (200).
fn team_of(participant: i64) -> i32 {
    if (1..=5).contains(&participant) {
        100
    } else {
        200
    }
}

/// Compact the (large) timeline payload into frames + the events the analyzer uses.
pub fn parse_timeline(v: &Value, my_participant: i32) -> MatchTimeline {
    // Riot's own format nests under "info"; the LCU one is flat. Accept both.
    let root = v.get("info").unwrap_or(v);
    let mut out = MatchTimeline::default();

    for frame in arr(root, "frames") {
        let t = frame.get("timestamp").and_then(Value::as_u64).unwrap_or(0);

        if let Some(pf) = frame.get("participantFrames").and_then(Value::as_object) {
            let (mut blue, mut red, mut mine, mut cs) = (0i64, 0i64, 0i64, 0i32);
            for (k, p) in pf {
                let pid = k.parse::<i64>().unwrap_or_else(|_| i(p, "participantId"));
                let gold = i(p, "totalGold");
                if team_of(pid) == 100 {
                    blue += gold
                } else {
                    red += gold
                }
                if pid == my_participant as i64 {
                    mine = gold;
                    cs = (i(p, "minionsKilled") + i(p, "jungleMinionsKilled")) as i32;
                }
            }
            out.frames.push(TimelineFrame {
                t_ms: t,
                gold_blue: blue,
                gold_red: red,
                my_gold: mine,
                my_cs: cs,
            });
        }

        for e in arr(frame, "events") {
            let kind = s(e, "type");
            let ts = e.get("timestamp").and_then(Value::as_u64).unwrap_or(t);
            let ev = match kind.as_str() {
                "CHAMPION_KILL" => {
                    let killer = i(e, "killerId");
                    TimelineEvent {
                        t_ms: ts,
                        kind: "kill".into(),
                        actor: killer as i32,
                        victim: i(e, "victimId") as i32,
                        assists: arr(e, "assistingParticipantIds")
                            .iter()
                            .filter_map(|x| x.as_i64().map(|n| n as i32))
                            .collect(),
                        team_id: if killer == 0 { 0 } else { team_of(killer) },
                        detail: String::new(),
                    }
                }
                "ELITE_MONSTER_KILL" => {
                    let killer = i(e, "killerId");
                    let team = if i(e, "killerTeamId") != 0 {
                        i(e, "killerTeamId") as i32
                    } else {
                        team_of(killer)
                    };
                    TimelineEvent {
                        t_ms: ts,
                        kind: "monster".into(),
                        actor: killer as i32,
                        team_id: team,
                        detail: s(e, "monsterType"),
                        ..Default::default()
                    }
                }
                "BUILDING_KILL" => {
                    // "teamId" is the team that LOST the building.
                    let lost = i(e, "teamId") as i32;
                    TimelineEvent {
                        t_ms: ts,
                        kind: "building".into(),
                        actor: i(e, "killerId") as i32,
                        team_id: if lost == 100 { 200 } else { 100 },
                        detail: s(e, "buildingType"),
                        ..Default::default()
                    }
                }
                "WARD_PLACED" => TimelineEvent {
                    t_ms: ts,
                    kind: "ward".into(),
                    actor: i(e, "creatorId") as i32,
                    ..Default::default()
                },
                "WARD_KILL" => TimelineEvent {
                    t_ms: ts,
                    kind: "wardKill".into(),
                    actor: i(e, "killerId") as i32,
                    ..Default::default()
                },
                _ => continue,
            };
            out.events.push(ev);
        }
    }
    out
}

fn parse_eog(v: &Value) -> MatchEnded {
    let win = arr(v, "teams")
        .iter()
        .find(|t| b(t, "isPlayerTeam"))
        .map(|t| b(t, "isWinningTeam"));
    MatchEnded {
        game_id: v.get("gameId").and_then(Value::as_u64),
        win,
        game_mode: s(v, "gameMode"),
        queue_type: s(v, "queueType"),
        duration_sec: i(v, "gameLength") as u32,
    }
}

/// Used by the poller when gameflow reaches EndOfGame. None = block not available yet.
pub async fn read_end_of_game(client: &LcuClient) -> Option<MatchEnded> {
    match client.get("/lol-end-of-game/v1/eog-stats-block").await {
        Ok(Some(v)) => Some(parse_eog(&v)),
        _ => None,
    }
}

// ------------------------------------------------------------------ commands

fn client_and_me(state: &LcuState) -> Result<(LcuClient, String, String), String> {
    let client = state
        .client()
        .ok_or_else(|| "League client not connected".to_string())?;
    let snap = state.snapshot();
    let (puuid, name) = snap
        .summoner
        .map(|s| (s.puuid, s.game_name))
        .unwrap_or_default();
    Ok((client, puuid, name))
}

/// Newest first. `count` is clamped to 1..=50; `beg` skips that many games ("Load more").
#[tauri::command]
pub async fn get_recent_matches(
    state: State<'_, Arc<LcuState>>,
    count: Option<u32>,
    beg: Option<u32>,
) -> Result<Vec<MatchSummary>, String> {
    let (client, puuid, name) = client_and_me(&state)?;
    let count = count.unwrap_or(20).clamp(1, 50);
    let beg = beg.unwrap_or(0).min(10_000);
    let end = beg + count;
    let path = format!(
        "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex={beg}&endIndex={end}"
    );

    let v = client
        .get_slow(&path)
        .await
        .map_err(|e| format!("Could not read match history: {e}"))?
        .ok_or_else(|| "Match history is not available yet".to_string())?;

    let games = v
        .get("games")
        .and_then(|g| g.get("games"))
        .or_else(|| v.get("games"));
    let mut out: Vec<MatchSummary> = games
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|g| parse_game(g, &puuid, &name))
                .collect()
        })
        .unwrap_or_default();

    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out.truncate(count as usize);
    Ok(out)
}

/// One game with the full roster (the list endpoint may only include you).
#[tauri::command]
pub async fn get_match_detail(
    state: State<'_, Arc<LcuState>>,
    game_id: u64,
) -> Result<MatchSummary, String> {
    let (client, puuid, name) = client_and_me(&state)?;
    let v = client
        .get_slow(&format!("/lol-match-history/v1/games/{game_id}"))
        .await
        .map_err(|e| format!("Could not read the match: {e}"))?
        .ok_or_else(|| "Match not found".to_string())?;
    parse_game(&v, &puuid, &name).ok_or_else(|| "Match data has an unexpected shape".to_string())
}

/// Frames + events for one game, or None when the client has no timeline for it.
#[tauri::command]
pub async fn get_match_timeline(
    state: State<'_, Arc<LcuState>>,
    game_id: u64,
    participant_id: i32,
) -> Result<Option<MatchTimeline>, String> {
    let (client, _, _) = client_and_me(&state)?;
    match client
        .get_slow(&format!("/lol-match-history/v1/game-timelines/{game_id}"))
        .await
    {
        Ok(Some(v)) => {
            let tl = parse_timeline(&v, participant_id);
            Ok(if tl.frames.is_empty() && tl.events.is_empty() {
                None
            } else {
                Some(tl)
            })
        }
        Ok(None) => Ok(None),
        Err(e) => Err(format!("Could not read the timeline: {e}")),
    }
}
