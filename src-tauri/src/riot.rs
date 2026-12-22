//! Riot Games web API (Account-V1, Summoner-V4, League-V4, Match-V5) for the title bar player search.
//!
//! The API key is NEVER compiled into the binary. It is read at runtime, in this order:
//!   1. the `RIOT_API_KEY` environment variable
//!   2. `RIOT_API_KEY=...` in a `.env.local` file in the working directory or its parent
//!      (`npm run tauri dev` runs from `src-tauri/`, so the project root `.env.local` is found;
//!      `*.local` is git-ignored and Vite only exposes `VITE_*` variables, so it never reaches the UI bundle)
//!   3. `riot_api_key.txt` in the app config directory (%APPDATA%\<identifier>\)
//! Long term this module is replaced by a server-side proxy (Supabase Edge Function) that holds the key.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::Manager;

use crate::lcu::history::{parse_timeline, Deltas, MatchSummary, MatchTimeline, RosterEntry, TeamLine};

const ACCOUNT_REGION: &str = "europe"; // Account-V1 answers for every account on any cluster
const MATCH_COUNT: usize = 20;
/// Start of the current League season (Season 2026, patch 26.1: 8 January 2026, 00:00 UTC).
/// Match history only goes back to here ("current season"). Bump it when a new season starts.
pub const SEASON_START_EPOCH: i64 = 1_767_830_400;
/// "Load more" pages are at most this many matches.
const MAX_PAGE: usize = 20;
/// Match details are fetched this many at a time, a second apart (dev keys allow 20 requests / s).
const MATCH_BATCH: usize = 10;
const TIMEOUT: Duration = Duration::from_secs(10);
/// Retries after a 429 / 5xx before giving up on one request.
const RETRIES: u32 = 2;
const MAX_RETRY_WAIT_SECS: u64 = 10;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RankedEntry {
    queue: String,
    tier: String,
    division: String,
    league_points: i64,
    wins: i64,
    losses: i64,
}

/// One player's line in the scoreboard of a match.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreRow {
    participant_id: i64,
    team_id: i64,
    puuid: String,
    game_name: String,
    tag_line: String,
    champion_id: i64,
    position: String,
    level: i64,
    kills: i64,
    deaths: i64,
    assists: i64,
    cs: i64,
    gold: i64,
    damage: i64,
    damage_taken: i64,
    vision: i64,
    wards_placed: i64,
    control_wards: i64,
    items: Vec<i64>,
    spells: Vec<i64>,
    /// Keystone rune id and secondary path id (0 when missing).
    keystone: i64,
    sub_style: i64,
    /// Arena: final placement (1-8) and duo id; 0 in other modes.
    placement: i64,
    subteam: i64,
    is_me: bool,
}

/// A Match-V5 game as the app's own `MatchSummary` (so My Profile's analysis components work on it)
/// plus the full scoreboard.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerMatch {
    #[serde(flatten)]
    summary: MatchSummary,
    match_id: String,
    game_end: i64,
    // "remake" is serialized by the flattened summary (MatchSummary::remake).
    players: Vec<ScoreRow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerProfile {
    puuid: String,
    game_name: String,
    tag_line: String,
    platform: String,
    summoner_level: i64,
    profile_icon_id: i64,
    ranked: Vec<RankedEntry>,
    matches: Vec<PlayerMatch>,
    /// False when match history could not be loaded (rate limit, ...): the profile is still shown.
    matches_ok: bool,
}

/// Errors reach the UI as short codes it turns into friendly text.
fn err(code: &str) -> String {
    code.to_string()
}

fn key_from_env_file(path: &std::path::Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    text.lines().find_map(|line| {
        let rest = line.trim().strip_prefix("RIOT_API_KEY")?.trim_start().strip_prefix('=')?;
        let v = rest.trim().trim_matches('"').trim_matches('\'').trim();
        (!v.is_empty()).then(|| v.to_string())
    })
}

fn api_key(app: &tauri::AppHandle) -> Option<String> {
    if let Ok(k) = std::env::var("RIOT_API_KEY") {
        let k = k.trim().to_string();
        if !k.is_empty() {
            return Some(k);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for dir in [Some(cwd.as_path()), cwd.parent()].into_iter().flatten() {
            if let Some(k) = key_from_env_file(&dir.join(".env.local")) {
                return Some(k);
            }
        }
    }
    let file = app.path().app_config_dir().ok()?.join("riot_api_key.txt");
    let k = std::fs::read_to_string(file).ok()?.trim().to_string();
    (!k.is_empty()).then_some(k)
}

/// Platform (euw1, eun1, na1...) -> regional cluster used by Match-V5.
fn regional(platform: &str) -> &'static str {
    match platform {
        "na1" | "br1" | "la1" | "la2" => "americas",
        "kr" | "jp1" => "asia",
        "oc1" | "ph2" | "sg2" | "th2" | "tw2" | "vn2" => "sea",
        _ => "europe",
    }
}

const PLATFORMS: [&str; 17] = [
    "euw1", "eun1", "tr1", "ru", "me1", "na1", "br1", "la1", "la2", "kr", "jp1", "oc1", "ph2", "sg2", "th2", "tw2", "vn2",
];

struct Riot {
    http: reqwest::Client,
    key: String,
}

impl Riot {
    /// GET https://{host}.api.riotgames.com + path segments (each one URL-encoded) + query.
    async fn get(&self, host: &str, segments: &[&str], query: &[(&str, String)]) -> Result<Value, String> {
        let mut url = reqwest::Url::parse(&format!("https://{host}.api.riotgames.com")).map_err(|e| format!("network: {e}"))?;
        url.path_segments_mut().map_err(|_| err("network: bad url"))?.extend(segments);
        // A 429 (or a 5xx hiccup) used to silently drop that match from the history. Wait as long as
        // Riot asks (Retry-After, capped) and try again, so the list is complete.
        let mut attempt = 0;
        loop {
            attempt += 1;
            let res = self
                .http
                .get(url.clone())
                .header("X-Riot-Token", &self.key)
                .query(query)
                .send()
                .await
                .map_err(|e| format!("network: {e}"))?;
            let status = res.status().as_u16();
            let retryable = status == 429 || (500..=504).contains(&status);
            if retryable && attempt <= RETRIES {
                let wait = res
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.trim().parse::<u64>().ok())
                    .unwrap_or(attempt as u64)
                    .clamp(1, MAX_RETRY_WAIT_SECS);
                tokio::time::sleep(Duration::from_secs(wait)).await;
                continue;
            }
            return match status {
                200 => res.json::<Value>().await.map_err(|e| format!("network: {e}")),
                401 | 403 => Err(err("invalid_key")),
                404 => Err(err("not_found")),
                429 => Err(err("rate_limited")),
                s => Err(format!("network: Riot API answered {s}")),
            };
        }
    }
}

fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}
fn n(v: &Value, k: &str) -> i64 {
    v.get(k).and_then(Value::as_i64).unwrap_or_default()
}

fn lane_of(p: &Value) -> String {
    match s(p, "teamPosition").as_str() {
        x @ ("TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY") => x.to_string(),
        _ => String::new(),
    }
}

fn parse_match(m: &Value, puuid: &str) -> Option<PlayerMatch> {
    let info = m.get("info")?;
    let parts = info.get("participants")?.as_array()?;
    let me = parts.iter().find(|p| p.get("puuid").and_then(Value::as_str) == Some(puuid))?;
    // gameDuration is seconds on current patches (it was ms before 11.20 when gameEndTimestamp was missing).
    let mut duration = n(info, "gameDuration");
    if info.get("gameEndTimestamp").is_none() {
        duration /= 1000;
    }
    let game_end = info
        .get("gameEndTimestamp")
        .and_then(Value::as_i64)
        .unwrap_or_else(|| n(info, "gameStartTimestamp") + duration * 1000);
    let cs = |p: &Value| n(p, "totalMinionsKilled") + n(p, "neutralMinionsKilled");
    let my_pid = n(me, "participantId");

    let players: Vec<ScoreRow> = parts
        .iter()
        .map(|p| {
            let styles = p.pointer("/perks/styles").and_then(Value::as_array);
            let g = s(p, "riotIdGameName");
            ScoreRow {
                participant_id: n(p, "participantId"),
                team_id: n(p, "teamId"),
                puuid: s(p, "puuid"),
                game_name: if g.is_empty() { s(p, "summonerName") } else { g },
                tag_line: s(p, "riotIdTagline"),
                champion_id: n(p, "championId"),
                position: lane_of(p),
                level: n(p, "champLevel"),
                kills: n(p, "kills"),
                deaths: n(p, "deaths"),
                assists: n(p, "assists"),
                cs: cs(p),
                gold: n(p, "goldEarned"),
                damage: n(p, "totalDamageDealtToChampions"),
                damage_taken: n(p, "totalDamageTaken"),
                vision: n(p, "visionScore"),
                wards_placed: n(p, "wardsPlaced"),
                control_wards: n(p, "visionWardsBoughtInGame"),
                items: (0..7).map(|i| n(p, &format!("item{i}"))).collect(),
                spells: vec![n(p, "summoner1Id"), n(p, "summoner2Id")],
                keystone: styles
                    .and_then(|a| a.first())
                    .and_then(|st| st.pointer("/selections/0/perk"))
                    .and_then(Value::as_i64)
                    .unwrap_or(0),
                sub_style: styles.and_then(|a| a.get(1)).map(|st| n(st, "style")).unwrap_or(0),
                placement: n(p, "placement"),
                subteam: n(p, "playerSubteamId"),
                is_me: n(p, "participantId") == my_pid,
            }
        })
        .collect();

    let roster = players
        .iter()
        .map(|r| RosterEntry {
            participant_id: r.participant_id as i32,
            team_id: r.team_id as i32,
            champion_id: r.champion_id as i32,
            name: if r.tag_line.is_empty() { r.game_name.clone() } else { format!("{}#{}", r.game_name, r.tag_line) },
            tag_line: r.tag_line.clone(),
            kills: r.kills as i32,
            deaths: r.deaths as i32,
            assists: r.assists as i32,
            gold: r.gold,
            damage: r.damage,
            cs: r.cs as i32,
            is_me: r.is_me,
        })
        .collect();

    let obj = |t: &Value, k: &str| t.pointer(&format!("/objectives/{k}/kills")).and_then(Value::as_i64).unwrap_or(0) as i32;
    let teams = info
        .get("teams")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|t| TeamLine {
                    team_id: n(t, "teamId") as i32,
                    win: t.get("win").and_then(Value::as_bool).unwrap_or(false),
                    towers: obj(t, "tower"),
                    inhibitors: obj(t, "inhibitor"),
                    barons: obj(t, "baron"),
                    dragons: obj(t, "dragon"),
                    heralds: obj(t, "riftHerald"),
                })
                .collect()
        })
        .unwrap_or_default();

    let summary = MatchSummary {
        game_id: info.get("gameId").and_then(Value::as_u64).unwrap_or(0),
        platform_id: s(info, "platformId"),
        created_at: info.get("gameCreation").and_then(Value::as_u64).unwrap_or(0),
        duration_sec: duration.max(0) as u32,
        queue_id: n(info, "queueId") as i32,
        game_mode: s(info, "gameMode"),
        game_version: s(info, "gameVersion"),
        win: me.get("win").and_then(Value::as_bool).unwrap_or(false),
        remake: me.get("gameEndedInEarlySurrender").and_then(Value::as_bool).unwrap_or(false),
        participant_id: my_pid as i32,
        team_id: n(me, "teamId") as i32,
        champion_id: n(me, "championId") as i32,
        spell1_id: n(me, "summoner1Id") as i32,
        spell2_id: n(me, "summoner2Id") as i32,
        lane: lane_of(me),
        level: n(me, "champLevel") as i32,
        kills: n(me, "kills") as i32,
        deaths: n(me, "deaths") as i32,
        assists: n(me, "assists") as i32,
        cs: cs(me) as i32,
        gold: n(me, "goldEarned"),
        damage: n(me, "totalDamageDealtToChampions"),
        vision_score: n(me, "visionScore") as i32,
        items: (0..7).map(|i| n(me, &format!("item{i}")) as i32).collect(),
        roster,
        teams,
        // Match-V5 has no per-10-minute deltas; the analyzer uses the timeline instead.
        deltas: Deltas::default(),
    };

    Some(PlayerMatch {
        summary,
        match_id: m.pointer("/metadata/matchId").and_then(Value::as_str).unwrap_or_default().to_string(),
        game_end,
        players,
    })
}

fn client(app: &tauri::AppHandle) -> Result<Riot, String> {
    let key = api_key(app).ok_or_else(|| err("no_key"))?;
    let http = reqwest::Client::builder().timeout(TIMEOUT).build().map_err(|e| format!("network: {e}"))?;
    Ok(Riot { http, key })
}

fn id_list(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

/// Query for match ids of the current season, optionally one queue.
fn season_query(start: usize, count: usize, queue: &[(&str, String)]) -> Vec<(&'static str, String)> {
    let mut q = vec![
        ("start", start.to_string()),
        ("count", count.to_string()),
        ("startTime", SEASON_START_EPOCH.to_string()),
    ];
    for (k, v) in queue {
        if *k == "queue" {
            q.push(("queue", v.clone()));
        }
    }
    q
}

/// Every match of `ids`, 10 in parallel then a second's pause (inside the dev key's 20 / s), newest first.
async fn fetch_matches(riot: std::sync::Arc<Riot>, region: &'static str, ids: &[String], puuid: &str) -> (Vec<PlayerMatch>, bool) {
    let mut out = Vec::new();
    let mut all_ok = true;
    for (i, chunk) in ids.chunks(MATCH_BATCH).enumerate() {
        if i > 0 {
            tokio::time::sleep(Duration::from_millis(1100)).await;
        }
        let handles: Vec<_> = chunk
            .iter()
            .cloned()
            .map(|id| {
                let riot = riot.clone();
                tauri::async_runtime::spawn(async move { riot.get(region, &["lol", "match", "v5", "matches", &id], &[]).await })
            })
            .collect();
        for h in handles {
            match h.await {
                Ok(Ok(m)) => out.extend(parse_match(&m, puuid)),
                _ => all_ok = false,
            }
        }
    }
    out.sort_by(|a, b| b.game_end.cmp(&a.game_end));
    (out, all_ok)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchPage {
    matches: Vec<PlayerMatch>,
    /// Ids Riot returned for this page (a full page means there may be more).
    fetched: usize,
    all_ok: bool,
}

/// "Load more": the next page of a player's current-season matches, optionally of one or more
/// queues (URF runs on two). `start` counts matches already loaded for that same filter.
#[tauri::command]
pub async fn riot_match_page(
    app: tauri::AppHandle,
    puuid: String,
    platform: String,
    start: u32,
    count: Option<u32>,
    queues: Option<Vec<i32>>,
) -> Result<MatchPage, String> {
    let riot = client(&app)?;
    let platform = platform.to_lowercase();
    if !PLATFORMS.contains(&platform.as_str()) {
        return Err(err("not_found"));
    }
    let region = regional(&platform);
    let count = (count.unwrap_or(MATCH_COUNT as u32) as usize).clamp(1, MAX_PAGE);
    let queues = queues.unwrap_or_default();
    let mut ids: Vec<String> = Vec::new();
    if queues.is_empty() {
        let v = riot.get(region, &["lol", "match", "v5", "matches", "by-puuid", &puuid, "ids"], &season_query(start as usize, count, &[])).await?;
        ids = id_list(&v);
    } else {
        for q in &queues {
            let v = riot
                .get(region, &["lol", "match", "v5", "matches", "by-puuid", &puuid, "ids"], &season_query(start as usize, count, &[("queue", q.to_string())]))
                .await?;
            for id in id_list(&v) {
                if !ids.contains(&id) {
                    ids.push(id);
                }
            }
        }
    }
    let fetched = ids.len();
    let (matches, all_ok) = fetch_matches(std::sync::Arc::new(riot), region, &ids, &puuid).await;
    Ok(MatchPage { matches, fetched, all_ok })
}

/// One Match-V5 game ("EUW1_123...") seen from one player (`puuid`), for Match Insight of any
/// participant opened from another player's scoreboard.
#[tauri::command]
pub async fn riot_match(app: tauri::AppHandle, match_id: String, puuid: String) -> Result<PlayerMatch, String> {
    let riot = client(&app)?;
    let platform = match_id.split('_').next().unwrap_or_default().to_lowercase();
    let v = riot.get(regional(&platform), &["lol", "match", "v5", "matches", &match_id], &[]).await?;
    parse_match(&v, &puuid).ok_or_else(|| err("not_found"))
}

/// Frames + events of one Match-V5 game ("EUW1_123..."), seen from `participant_id`, in the same
/// shape the League client timeline uses, so the post-match engine can analyse it.
#[tauri::command]
pub async fn riot_match_timeline(app: tauri::AppHandle, match_id: String, participant_id: i32) -> Result<MatchTimeline, String> {
    let riot = client(&app)?;
    let platform = match_id.split('_').next().unwrap_or_default().to_lowercase();
    let v = riot.get(regional(&platform), &["lol", "match", "v5", "matches", &match_id, "timeline"], &[]).await?;
    Ok(parse_timeline(&v, participant_id))
}

/// One finished match with its raw timeline (null when Riot has none), for the LoL coach. Same shape as
/// GET /api/v1/players/match/{id}/full; src/intelligence/lol/normalize.ts drops all names.
#[tauri::command]
pub async fn riot_match_full(app: tauri::AppHandle, match_id: String) -> Result<Value, String> {
    let riot = client(&app)?;
    let platform = match_id.split('_').next().unwrap_or_default().to_lowercase();
    let region = regional(&platform);
    let path = ["lol", "match", "v5", "matches", match_id.as_str(), "timeline"];
    let mut game = riot.get(region, &path[..5], &[]).await?;
    let timeline = match riot.get(region, &path, &[]).await {
        Ok(v) => v,
        Err(e) if e == err("not_found") => Value::Null,
        Err(e) => return Err(e),
    };
    if let Some(m) = game.as_object_mut() {
        m.remove("metadata");
    }
    Ok(serde_json::json!({ "match": game, "timeline": timeline }))
}

const TFT_INFO: [&str; 7] = ["game_datetime", "game_length", "game_version", "queue_id", "queueId", "tft_game_type", "tft_set_number"];
const TFT_PLAYER: [&str; 9] = [
    "puuid", "placement", "level", "gold_left", "last_round", "players_eliminated", "total_damage_to_players", "time_eliminated", "augments",
];

fn pick(v: &Value, keys: &[&str]) -> serde_json::Map<String, Value> {
    keys.iter().filter_map(|k| v.get(*k).map(|x| (k.to_string(), x.clone()))).collect()
}

/// A TFT Match-V1 document with only this player's own row (same as own_tft_match in the backend).
fn own_tft_match(raw: &Value, puuid: &str) -> Option<Value> {
    let info = raw.get("info")?;
    let id = raw.get("metadata")?.get("match_id")?.as_str()?;
    let me = info.get("participants")?.as_array()?.iter().find(|p| p.get("puuid").and_then(Value::as_str) == Some(puuid))?;
    let rows = |k: &str, keys: &[&str]| -> Value {
        me.get(k).and_then(Value::as_array).map(|a| a.iter().map(|x| Value::Object(pick(x, keys))).collect()).unwrap_or_else(|| Value::Array(vec![]))
    };
    let mut own = pick(me, &TFT_PLAYER);
    own.insert("traits".into(), rows("traits", &["name", "num_units", "tier_current"]));
    own.insert("units".into(), rows("units", &["character_id", "tier", "itemNames"]));
    let mut out = pick(info, &TFT_INFO);
    out.insert("participants".into(), Value::Array(vec![Value::Object(own)]));
    Some(serde_json::json!({ "metadata": { "match_id": id }, "info": out }))
}

/// One page of the user's own finished TFT matches. Same shape as GET /api/v1/players/tft/matches.
#[tauri::command]
pub async fn riot_tft_match_page(
    app: tauri::AppHandle,
    game_name: String,
    tag_line: String,
    platform: Option<String>,
    start: u32,
    count: u32,
) -> Result<Value, String> {
    let riot = client(&app)?;
    let account = riot
        .get(ACCOUNT_REGION, &["riot", "account", "v1", "accounts", "by-riot-id", game_name.trim(), tag_line.trim()], &[])
        .await?;
    let puuid = s(&account, "puuid");
    if puuid.is_empty() {
        return Err(err("not_found"));
    }
    let detected = match riot.get(ACCOUNT_REGION, &["riot", "account", "v1", "region", "by-game", "tft", "by-puuid", &puuid], &[]).await {
        Ok(v) => s(&v, "region").to_lowercase(),
        Err(e) if e == "invalid_key" || e == "rate_limited" => return Err(e),
        Err(_) => String::new(),
    };
    let platform = [detected, platform.unwrap_or_default().to_lowercase()]
        .into_iter()
        .find(|p| PLATFORMS.contains(&p.as_str()))
        .ok_or_else(|| err("not_found"))?;
    let region = regional(&platform);
    let query = [("start", start.min(1000).to_string()), ("count", (count as usize).clamp(1, MAX_PAGE).to_string())];
    let ids = id_list(&riot.get(region, &["tft", "match", "v1", "matches", "by-puuid", &puuid, "ids"], &query).await?);
    let riot = std::sync::Arc::new(riot);
    let (mut matches, mut all_ok) = (Vec::new(), true);
    for (i, chunk) in ids.chunks(MATCH_BATCH).enumerate() {
        if i > 0 {
            tokio::time::sleep(Duration::from_millis(1100)).await;
        }
        let handles: Vec<_> = chunk
            .iter()
            .cloned()
            .map(|id| {
                let riot = riot.clone();
                tauri::async_runtime::spawn(async move { riot.get(region, &["tft", "match", "v1", "matches", &id], &[]).await })
            })
            .collect();
        for h in handles {
            match h.await {
                Ok(Ok(m)) => matches.extend(own_tft_match(&m, &puuid)),
                _ => all_ok = false,
            }
        }
    }
    Ok(serde_json::json!({ "puuid": puuid, "platform": platform, "matches": matches, "fetched": ids.len(), "allOk": all_ok }))
}

/// Look up a Riot ID ("Name" + "Tag"): account, level, ranked entries and the last matches.
/// `platform` is a hint (e.g. the connected client's region); the account's real region wins.
#[tauri::command]
pub async fn riot_player_lookup(
    app: tauri::AppHandle,
    game_name: String,
    tag_line: String,
    platform: Option<String>,
) -> Result<PlayerProfile, String> {
    lookup(client(&app)?, game_name, tag_line, platform).await
}

async fn lookup(riot: Riot, game_name: String, tag_line: String, platform: Option<String>) -> Result<PlayerProfile, String> {

    let account = riot
        .get(ACCOUNT_REGION, &["riot", "account", "v1", "accounts", "by-riot-id", game_name.trim(), tag_line.trim()], &[])
        .await?;
    let puuid = s(&account, "puuid");
    if puuid.is_empty() {
        return Err(err("not_found"));
    }

    // Which LoL server the account plays on. Falls back to the hint, then EUW.
    let detected = match riot
        .get(ACCOUNT_REGION, &["riot", "account", "v1", "region", "by-game", "lol", "by-puuid", &puuid], &[])
        .await
    {
        Ok(v) => s(&v, "region").to_lowercase(),
        Err(e) if e == "invalid_key" || e == "rate_limited" => return Err(e),
        Err(_) => String::new(),
    };
    let hint = platform.unwrap_or_default().to_lowercase();
    let known = [detected, hint].into_iter().find(|p| PLATFORMS.contains(&p.as_str()));

    let (platform, summoner) = match known {
        Some(platform) => {
            let summoner = match riot.get(&platform, &["lol", "summoner", "v4", "summoners", "by-puuid", &puuid], &[]).await {
                Ok(v) => v,
                // Riot ID exists but never played LoL on that server.
                Err(e) if e == "not_found" => Value::Null,
                Err(e) => return Err(e),
            };
            (platform, summoner)
        }
        // Region lookup failed and there is no hint: guessing EUW showed an empty profile for
        // everyone else. Ask each server for the summoner instead; the first one that knows it wins.
        None => {
            let mut found = None;
            for p in PLATFORMS {
                match riot.get(p, &["lol", "summoner", "v4", "summoners", "by-puuid", &puuid], &[]).await {
                    Ok(v) => {
                        found = Some((p.to_string(), v));
                        break;
                    }
                    Err(e) if e == "invalid_key" || e == "rate_limited" => return Err(e),
                    Err(_) => {}
                }
            }
            found.unwrap_or_else(|| ("euw1".to_string(), Value::Null))
        }
    };

    let ranked = riot
        .get(&platform, &["lol", "league", "v4", "entries", "by-puuid", &puuid], &[])
        .await
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .map(|e| RankedEntry {
            queue: s(e, "queueType"),
            tier: s(e, "tier"),
            division: s(e, "rank"),
            league_points: n(e, "leaguePoints"),
            wins: n(e, "wins"),
            losses: n(e, "losses"),
        })
        .collect();

    // Match history: ids, then every match in parallel (10 requests, inside the dev key's 20/s).
    let region = regional(&platform);
    let (matches, matches_ok) = match riot
        .get(region, &["lol", "match", "v5", "matches", "by-puuid", &puuid, "ids"], &season_query(0, MATCH_COUNT, &[]))
        .await
    {
        Ok(ids) => {
            let ids = id_list(&ids);
            let riot = std::sync::Arc::new(riot);
            let (out, all_ok) = fetch_matches(riot, region, &ids, &puuid).await;
            (out, all_ok)
        }
        Err(e) if e == "invalid_key" => return Err(e),
        Err(_) => (Vec::new(), false),
    };

    Ok(PlayerProfile {
        puuid,
        game_name: s(&account, "gameName"),
        tag_line: s(&account, "tagLine"),
        platform,
        summoner_level: n(&summoner, "summonerLevel"),
        profile_icon_id: n(&summoner, "profileIconId"),
        ranked,
        matches,
        matches_ok,
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn tft_match_keeps_only_the_own_row() {
        let raw = serde_json::json!({
            "metadata": { "match_id": "EUW1_7", "participants": ["me", "other"] },
            "info": { "queue_id": 1100, "secret": 1, "participants": [
                { "puuid": "other", "placement": 1, "units": [], "traits": [] },
                { "puuid": "me", "placement": 3, "riotIdGameName": "Me", "units": [{ "character_id": "A", "tier": 2, "itemNames": ["B"], "rarity": 1 }], "traits": [] }
            ] }
        });
        assert_eq!(super::own_tft_match(&raw, "me").unwrap(), serde_json::json!({
            "metadata": { "match_id": "EUW1_7" },
            "info": { "queue_id": 1100, "participants": [
                { "puuid": "me", "placement": 3, "units": [{ "character_id": "A", "tier": 2, "itemNames": ["B"] }], "traits": [] }
            ] }
        }));
        assert!(super::own_tft_match(&raw, "nobody").is_none());
    }

    /// Live smoke test against Riot (needs RIOT_API_KEY in env or ../.env.local). Writes the JSON the UI gets.
    /// cargo test riot_live -- --ignored --nocapture   (env RIOT_TEST_ID="Name#Tag", RIOT_TEST_OUT=path)
    #[test]
    #[ignore]
    fn riot_live() {
        let key = std::env::var("RIOT_API_KEY").ok().or_else(|| super::key_from_env_file(std::path::Path::new("../.env.local"))).expect("no key");
        let id = std::env::var("RIOT_TEST_ID").unwrap_or_else(|_| "Agurin#EUW".into());
        let (name, tag) = id.split_once('#').unwrap();
        let riot = super::Riot { http: reqwest::Client::new(), key };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let p = rt.block_on(super::lookup(riot, name.into(), tag.into(), None)).expect("lookup failed");
        let json = serde_json::to_string(&p).unwrap();
        println!("matches={} ok={}", p.matches.len(), p.matches_ok);
        if let Ok(out) = std::env::var("RIOT_TEST_OUT") {
            std::fs::write(&out, json).unwrap();
            for m in p.matches.iter().take(std::env::var("RIOT_TEST_TL").ok().and_then(|x| x.parse().ok()).unwrap_or(1)) {
                let platform = m.match_id.split('_').next().unwrap_or_default().to_lowercase();
                let key = std::env::var("RIOT_API_KEY").ok().or_else(|| super::key_from_env_file(std::path::Path::new("../.env.local"))).unwrap();
                let riot = super::Riot { http: reqwest::Client::new(), key };
                let v = rt
                    .block_on(riot.get(super::regional(&platform), &["lol", "match", "v5", "matches", &m.match_id, "timeline"], &[]))
                    .expect("timeline");
                let tl = super::parse_timeline(&v, m.summary.participant_id);
                println!("timeline frames={} events={}", tl.frames.len(), tl.events.len());
                std::fs::write(format!("{out}.{}.tl.json", m.match_id), serde_json::to_string(&tl).unwrap()).unwrap();
                std::thread::sleep(std::time::Duration::from_millis(120));
            }
        }
    }
}
