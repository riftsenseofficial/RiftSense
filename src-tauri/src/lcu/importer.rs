//! One-click import of runes, summoner spells and item sets into the League client.
//!
//! All commands take plain numeric ids (they come from our own build data, Step 4 will generate
//! them per matchup) and return `Result<(), String>` with a human-readable error the UI can toast.
//!
//! What we touch, and how we avoid trampling the player's own stuff:
//!  * Rune pages: only pages whose name starts with "RiftSense" (or the older "Companion") are
//!                ever deleted.
//!  * Item sets:  the endpoint REPLACES the whole list, so we GET the existing sets first and
//!                write them back untouched, minus our own (uid starts with "riftsense-" or the
//!                older "companion-").

use std::sync::Arc;

use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;

use super::{connector::LcuClient, parse::parse_summoner, LcuState};

const PAGE_PREFIX: &str = "RiftSense";
const ITEM_SET_UID_PREFIX: &str = "riftsense-";
/// Names used by earlier builds of the app: still ours, so still cleaned up (never left behind).
const LEGACY_PAGE_PREFIX: &str = "Companion";
const LEGACY_ITEM_SET_UID_PREFIX: &str = "companion-";
/// The client truncates / rejects very long rune page names.
const MAX_PAGE_NAME_CHARS: usize = 25;

// ------------------------------------------------------------------ input / output types

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunePageInput {
    /// Shown as "RiftSense • <name>" in the client.
    pub name: String,
    pub primary_style_id: i32,
    pub sub_style_id: i32,
    /// 6 runes (4 primary + 2 secondary) followed by 3 stat shards, in that order.
    pub selected_perk_ids: Vec<i32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellsInput {
    pub spell1_id: i32,
    pub spell2_id: i32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemBlockInput {
    /// Block header in the shop, e.g. "Starter", "Core", "Situational: Anti-AD".
    pub name: String,
    pub item_ids: Vec<i32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemSetInput {
    pub title: String,
    /// Associates the set with a champion so it shows up for that pick. None = every champion.
    pub champion_id: Option<i32>,
    pub blocks: Vec<ItemBlockInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildImportInput {
    pub runes: Option<RunePageInput>,
    pub spells: Option<SpellsInput>,
    pub item_set: Option<ItemSetInput>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StepResult {
    pub ok: bool,
    pub error: Option<String>,
}

impl From<Result<(), String>> for StepResult {
    fn from(r: Result<(), String>) -> Self {
        match r {
            Ok(()) => StepResult {
                ok: true,
                error: None,
            },
            Err(e) => StepResult {
                ok: false,
                error: Some(e),
            },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub runes: Option<StepResult>,
    pub spells: Option<StepResult>,
    pub item_set: Option<StepResult>,
}

// ------------------------------------------------------------------ commands

#[tauri::command]
pub async fn import_rune_page(
    state: State<'_, Arc<LcuState>>,
    input: RunePageInput,
) -> Result<(), String> {
    let client = live_client(&state)?;
    do_import_runes(&client, &input).await
}

#[tauri::command]
pub async fn import_summoner_spells(
    state: State<'_, Arc<LcuState>>,
    input: SpellsInput,
) -> Result<(), String> {
    let client = live_client(&state)?;
    do_import_spells(&state, &client, &input).await
}

#[tauri::command]
pub async fn import_item_set(
    state: State<'_, Arc<LcuState>>,
    input: ItemSetInput,
) -> Result<(), String> {
    let client = live_client(&state)?;
    do_import_item_set(&client, &input).await
}

/// Runes + spells + item set in one call. Each step is independent: one failing doesn't stop the
/// others, and the report says which worked (the UI toasts the right message).
#[tauri::command]
pub async fn import_build(
    state: State<'_, Arc<LcuState>>,
    input: BuildImportInput,
) -> Result<ImportReport, String> {
    let client = live_client(&state)?;

    let runes = match &input.runes {
        Some(r) => Some(do_import_runes(&client, r).await.into()),
        None => None,
    };
    let spells = match &input.spells {
        Some(s) => Some(do_import_spells(&state, &client, s).await.into()),
        None => None,
    };
    let item_set = match &input.item_set {
        Some(i) => Some(do_import_item_set(&client, i).await.into()),
        None => None,
    };

    Ok(ImportReport {
        runes,
        spells,
        item_set,
    })
}

/// The stat-shard ids the client currently offers, one list per shard row (offense, flex,
/// defense). Lets the UI pick real options instead of guessing what this patch allows.
#[tauri::command]
pub async fn lcu_shard_options(state: State<'_, Arc<LcuState>>) -> Result<Vec<Vec<i32>>, String> {
    let client = live_client(&state)?;
    let styles = client
        .get("/lol-perks/v1/styles")
        .await
        .map_err(|e| format!("Could not read rune styles: {e}"))?
        .unwrap_or(Value::Null);

    // Every tree carries the same three stat-mod slots; the first one is enough.
    let rows = styles
        .as_array()
        .and_then(|a| a.first())
        .and_then(|s| s.get("slots"))
        .and_then(Value::as_array)
        .map(|slots| {
            slots
                .iter()
                .filter(|s| s.get("type").and_then(Value::as_str) == Some("kStatMod"))
                .map(|s| {
                    s.get("perks")
                        .and_then(Value::as_array)
                        .map(|p| {
                            p.iter()
                                .filter_map(Value::as_i64)
                                .map(|x| x as i32)
                                .collect()
                        })
                        .unwrap_or_default()
                })
                .collect::<Vec<Vec<i32>>>()
        })
        .unwrap_or_default();
    Ok(rows)
}

/// What `lcu_ban_champion` did: `locked` = ban locked in, false = only hovered on your next ban.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BanOutcome {
    pub locked: bool,
}

/// Ban a champion: finds YOUR ban action in /lol-champ-select/v1/session (`actorCellId ==
/// localPlayerCellId` and `isInProgress`, else your next not completed ban) and PATCHes
/// /lol-champ-select/v1/session/actions/{id} with `{ championId, completed: true }` during your
/// ban turn (`completed: false` = hover only, before your turn). If the client refuses the
/// one-shot PATCH, it falls back to hover followed by POST .../actions/{id}/complete. Fails with
/// a readable message when the champion is already banned etc., so the UI can toast it.
#[tauri::command]
pub async fn lcu_ban_champion(
    state: State<'_, Arc<LcuState>>,
    champion_id: i32,
) -> Result<BanOutcome, String> {
    if champion_id <= 0 {
        return Err("No champion selected".into());
    }
    let client = live_client(&state)?;
    let session = client
        .get("/lol-champ-select/v1/session")
        .await
        .map_err(|e| format!("Could not read champion select: {e}"))?
        .ok_or_else(|| "Not in champion select".to_string())?;

    let action = super::parse::find_ban_action(&session, champion_id)?;
    let id = action.id;
    let path = format!("/lol-champ-select/v1/session/actions/{id}");

    // Not your ban turn yet: hover the champion on your ban slot so it is ready for your turn.
    if !action.in_progress {
        client
            .send(Method::PATCH, &path, Some(&json!({ "championId": champion_id, "completed": false })))
            .await
            .map_err(|e| format!("It's not your turn to ban yet ({e})"))?;
        return Ok(BanOutcome { locked: false });
    }

    let one_shot = client
        .send(Method::PATCH, &path, Some(&json!({ "championId": champion_id, "completed": true })))
        .await;

    if let Err(first) = one_shot {
        // Two-step fallback: hover the champion, then lock the ban.
        client
            .send(Method::PATCH, &path, Some(&json!({ "championId": champion_id, "completed": false })))
            .await
            .map_err(|e| format!("Ban was rejected: {e} (first try: {first})"))?;
        client
            .send(Method::POST, &format!("{path}/complete"), None)
            .await
            .map_err(|e| format!("Ban was rejected: {e}"))?;
        return Ok(BanOutcome { locked: true });
    }

    // Some client builds accept the PATCH but only hover. Make sure the ban is actually locked.
    if let Ok(Some(after)) = client.get("/lol-champ-select/v1/session").await {
        let still_open = after
            .get("actions")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_array)
            .flatten()
            .any(|a| {
                a.get("id").and_then(Value::as_i64) == Some(id)
                    && a.get("completed").and_then(Value::as_bool) != Some(true)
                    && a.get("isInProgress").and_then(Value::as_bool) == Some(true)
            });
        if still_open {
            client
                .send(Method::POST, &format!("{path}/complete"), None)
                .await
                .map_err(|e| format!("Champion hovered, but locking the ban failed: {e}"))?;
        }
    }
    Ok(BanOutcome { locked: true })
}

/// What `lcu_pick_champion` did, so the UI can say "hovered" or "locked in".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickOutcome {
    pub locked: bool,
}

/// Pick a champion in the real client: PATCH /lol-champ-select/v1/session/actions/{id} on YOUR
/// pick action (the in-progress one, else your next not completed pick) with
/// `{ championId, completed: false }`: the champion is selected (hovered) in the client right
/// away, at any point of the draft. It is NEVER locked in from here: locking in stays the
/// player's own click in the League client (Riot policy: no automated champion select actions).
#[tauri::command]
pub async fn lcu_pick_champion(
    state: State<'_, Arc<LcuState>>,
    champion_id: i32,
) -> Result<PickOutcome, String> {
    if champion_id <= 0 {
        return Err("No champion selected".into());
    }
    let client = live_client(&state)?;
    let session = client
        .get("/lol-champ-select/v1/session")
        .await
        .map_err(|e| format!("Could not read champion select: {e}"))?
        .ok_or_else(|| "Not in champion select".to_string())?;

    let action = super::parse::find_pick_action(&session, champion_id)?;
    let path = format!("/lol-champ-select/v1/session/actions/{}", action.id);
    client
        .send(Method::PATCH, &path, Some(&json!({ "championId": champion_id, "completed": false })))
        .await
        .map_err(|e| format!("The client refused the pick: {e}"))?;
    Ok(PickOutcome { locked: false })
}

/// Read-only LCU endpoints the UI may ask for (loading-screen scouting of all 10 players).
const READ_PREFIXES: [&str; 10] = [
    // Riot id -> puuid of an in-game player (Live Client list), for loading-screen scouting.
    "/lol-summoner/v1/alias/lookup?",
    "/lol-gameflow/v1/session",
    "/lol-ranked/v1/ranked-stats/",
    "/lol-match-history/v1/products/lol/",
    "/lol-summoner/v2/summoners/puuid/",
    "/lol-summoner/v1/summoners/",
    "/lol-champion-mastery/v1/",
    // Party members for the teammates rail (v2.6.0).
    "/lol-lobby/v2/lobby/members",
    // One finished match and its timeline, all ten players (post-game LoL coach).
    "/lol-match-history/v1/games/",
    "/lol-match-history/v1/game-timelines/",
];

pub(crate) fn read_allowed(path: &str) -> bool {
    path.len() < 300
        && !path.contains("..")
        && path.chars().all(|c| c.is_ascii_alphanumeric() || "/-_?=&%#.".contains(c))
        && READ_PREFIXES.iter().any(|p| path.starts_with(p))
}

/// GET one of the whitelisted read-only LCU endpoints. `null` = 404 (not available right now).
#[tauri::command]
pub async fn lcu_read(state: State<'_, Arc<LcuState>>, path: String) -> Result<Value, String> {
    if !read_allowed(&path) {
        return Err("Endpoint not allowed".into());
    }
    let client = live_client(&state)?;
    client
        .get_slow(&path)
        .await
        .map(|v| v.unwrap_or(Value::Null))
        .map_err(|e| format!("League client: {e}"))
}

#[cfg(test)]
mod read_tests {
    use super::read_allowed;
    #[test]
    fn whitelist() {
        assert!(read_allowed("/lol-gameflow/v1/session"));
        assert!(read_allowed("/lol-ranked/v1/ranked-stats/abc-123"));
        assert!(read_allowed("/lol-match-history/v1/products/lol/abc/matches?begIndex=0&endIndex=19"));
        assert!(read_allowed("/lol-summoner/v1/alias/lookup?gameName=Faker%20Jr&tagLine=KR1"));
        assert!(read_allowed("/lol-lobby/v2/lobby/members"));
        assert!(read_allowed("/lol-match-history/v1/games/3700000001"));
        assert!(read_allowed("/lol-match-history/v1/game-timelines/3700000001"));
        assert!(!read_allowed("/lol-match-history/v1/games/../../../lol-login/v1/session"));
        assert!(!read_allowed("/lol-lobby/v2/lobby/matchmaking/search"));
        assert!(!read_allowed("/lol-summoner/v1/alias/other"));
        assert!(!read_allowed("/lol-login/v1/session"));
        assert!(!read_allowed("/lol-ranked/v1/ranked-stats/../../lol-login"));
        assert!(!read_allowed("/riotclient/auth-token"));
    }
}

// ------------------------------------------------------------------ implementation

fn live_client(state: &LcuState) -> Result<LcuClient, String> {
    state
        .client()
        .ok_or_else(|| "League client not connected".to_string())
}

async fn do_import_runes(client: &LcuClient, input: &RunePageInput) -> Result<(), String> {
    if input.primary_style_id <= 0 || input.sub_style_id <= 0 {
        return Err("Rune page needs a primary and a secondary tree".into());
    }
    if input.primary_style_id == input.sub_style_id {
        return Err("Primary and secondary rune trees must differ".into());
    }
    if input.selected_perk_ids.len() != 9 || input.selected_perk_ids.iter().any(|p| *p <= 0) {
        return Err("Rune page needs exactly 9 perks (6 runes + 3 stat shards)".into());
    }

    let name: String = format!("{PAGE_PREFIX} • {}", input.name)
        .chars()
        .take(MAX_PAGE_NAME_CHARS)
        .collect();
    let body = json!({
        "name": name,
        "primaryStyleId": input.primary_style_id,
        "subStyleId": input.sub_style_id,
        "selectedPerkIds": input.selected_perk_ids,
        "current": true,
    });

    let existing = client
        .get("/lol-perks/v1/pages")
        .await
        .map_err(|e| format!("Could not read rune pages: {e}"))?
        .unwrap_or(Value::Null);

    // 1) Our own page already exists: overwrite it in place (keeps the slot, never "max pages").
    if let Some(id) = find_own_page(&existing) {
        if overwrite_page(client, id, &body).await.is_ok() {
            return Ok(());
        }
        // Could not edit it (old client build): delete it so the POST below has a free slot.
        let _ = client
            .send(Method::DELETE, &format!("/lol-perks/v1/pages/{id}"), None)
            .await;
    }

    // 2) No page of ours: create one and make it the active one.
    let created = client
        .send(Method::POST, "/lol-perks/v1/pages", Some(&body))
        .await;
    if created.is_ok() {
        return Ok(());
    }
    let create_err = created.err().map(|e| e.to_string()).unwrap_or_default();

    // 3) Every page slot is taken (POST refused): reuse the last editable page the player has
    //    (the active one when it is editable), so the import still goes through.
    let pages = client
        .get("/lol-perks/v1/pages")
        .await
        .ok()
        .flatten()
        .unwrap_or(existing);
    match fallback_page(&pages) {
        Some(id) => overwrite_page(client, id, &body)
            .await
            .map_err(|e| format!("Rune page rejected: {e}")),
        None => Err(format!(
            "Rune page rejected: {create_err}. No editable rune page found in the client."
        )),
    }
}

/// PUT the page body over an existing page, then make it the current page.
async fn overwrite_page(client: &LcuClient, id: u64, body: &Value) -> Result<(), String> {
    let mut page = body.clone();
    page["id"] = json!(id);
    client
        .send(Method::PUT, &format!("/lol-perks/v1/pages/{id}"), Some(&page))
        .await
        .map_err(|e| e.to_string())?;
    // Best effort: the PUT already sends `current: true`; some client builds need this too.
    let _ = client
        .send(Method::PUT, "/lol-perks/v1/currentpage", Some(&json!(id)))
        .await;
    Ok(())
}

fn page_bool(page: &Value, key: &str, default: bool) -> bool {
    page.get(key).and_then(Value::as_bool).unwrap_or(default)
}

fn is_own_page(page: &Value) -> bool {
    page.get("name")
        .and_then(Value::as_str)
        .is_some_and(|n| n.starts_with(PAGE_PREFIX) || n.starts_with(LEGACY_PAGE_PREFIX))
}

/// Editable page created by RiftSense (or its older "Companion" name).
pub(crate) fn find_own_page(pages: &Value) -> Option<u64> {
    pages.as_array()?.iter().find_map(|p| {
        let editable = page_bool(p, "isEditable", true) && page_bool(p, "isDeletable", true);
        (is_own_page(p) && editable).then(|| p.get("id").and_then(Value::as_u64)).flatten()
    })
}

/// Page to overwrite when no new page can be created: our own page first, then the active page
/// when it is editable, then the last editable page in the list. Riot's preset pages
/// (`isEditable: false`) are never touched.
pub(crate) fn fallback_page(pages: &Value) -> Option<u64> {
    if let Some(id) = find_own_page(pages) {
        return Some(id);
    }
    let list = pages.as_array()?;
    let editable: Vec<&Value> = list
        .iter()
        .filter(|p| page_bool(p, "isEditable", false) && p.get("id").and_then(Value::as_u64).is_some())
        .collect();
    editable
        .iter()
        .find(|p| page_bool(p, "isActive", false) || page_bool(p, "current", false))
        .or_else(|| editable.last())
        .and_then(|p| p.get("id").and_then(Value::as_u64))
}

#[cfg(test)]
mod rune_page_tests {
    use super::*;

    #[test]
    fn reuses_own_page() {
        let pages = json!([
            {"id": 1, "name": "My page", "isEditable": true, "isDeletable": true},
            {"id": 7, "name": "RiftSense • Ahri", "isEditable": true, "isDeletable": true}
        ]);
        assert_eq!(find_own_page(&pages), Some(7));
        assert_eq!(fallback_page(&pages), Some(7));
    }

    #[test]
    fn falls_back_to_active_editable_page() {
        let pages = json!([
            {"id": 1, "name": "Preset", "isEditable": false, "isActive": true},
            {"id": 2, "name": "Mine", "isEditable": true, "isActive": false},
            {"id": 3, "name": "Also mine", "isEditable": true, "isActive": true}
        ]);
        assert_eq!(find_own_page(&pages), None);
        assert_eq!(fallback_page(&pages), Some(3));
    }

    #[test]
    fn falls_back_to_last_editable_and_skips_presets() {
        let pages = json!([
            {"id": 2, "name": "Mine", "isEditable": true},
            {"id": 4, "name": "Mine 2", "isEditable": true},
            {"id": 9, "name": "Preset", "isEditable": false, "isActive": true}
        ]);
        assert_eq!(fallback_page(&pages), Some(4));
        assert_eq!(fallback_page(&json!([{"id": 9, "isEditable": false}])), None);
    }
}

async fn do_import_spells(
    state: &LcuState,
    client: &LcuClient,
    input: &SpellsInput,
) -> Result<(), String> {
    if state.snapshot().gameflow != "ChampSelect" {
        return Err("Summoner spells can only be set during champion select".into());
    }
    if input.spell1_id <= 0 || input.spell2_id <= 0 || input.spell1_id == input.spell2_id {
        return Err("Pick two different summoner spells".into());
    }
    let body = json!({ "spell1Id": input.spell1_id, "spell2Id": input.spell2_id });
    client
        .send(
            Method::PATCH,
            "/lol-champ-select/v1/session/my-selection",
            Some(&body),
        )
        .await
        .map(|_| ())
        .map_err(|e| format!("Summoner spells rejected: {e}"))
}

/// Collapse repeated ids into `{ id, count }` while keeping first-seen order (2x Health Potion).
fn block_items(ids: &[i32]) -> Vec<Value> {
    let mut order: Vec<i32> = Vec::new();
    let mut counts: Vec<u32> = Vec::new();
    for id in ids.iter().filter(|i| **i > 0) {
        match order.iter().position(|o| o == id) {
            Some(i) => counts[i] += 1,
            None => {
                order.push(*id);
                counts.push(1);
            }
        }
    }
    order
        .iter()
        .zip(counts)
        .map(|(id, count)| json!({ "id": id.to_string(), "count": count }))
        .collect()
}

async fn do_import_item_set(client: &LcuClient, input: &ItemSetInput) -> Result<(), String> {
    let blocks: Vec<Value> = input
        .blocks
        .iter()
        .map(|b| (b, block_items(&b.item_ids)))
        .filter(|(_, items)| !items.is_empty())
        .map(|(b, items)| {
            json!({
                "type": b.name,
                "recMath": false,
                "minSummonerLevel": -1,
                "maxSummonerLevel": -1,
                "showIfSummonerSpell": "",
                "hideIfSummonerSpell": "",
                "items": items,
            })
        })
        .collect();
    if blocks.is_empty() {
        return Err("Item set has no items".into());
    }

    // The item-sets endpoint is keyed by the current summoner.
    let me = client
        .get("/lol-summoner/v1/current-summoner")
        .await
        .map_err(|e| format!("Could not read your summoner: {e}"))?
        .and_then(|v| parse_summoner(&v))
        .ok_or_else(|| "Summoner not available yet".to_string())?;
    if me.summoner_id == 0 {
        return Err("Summoner id missing from the client response".into());
    }
    let path = format!("/lol-item-sets/v1/item-sets/{}/sets", me.summoner_id);

    // PUT replaces everything, so keep the player's own sets and drop only ours.
    let current = client
        .get(&path)
        .await
        .map_err(|e| format!("Could not read item sets: {e}"))?
        .unwrap_or(Value::Null);
    let mut sets: Vec<Value> = current
        .get("itemSets")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    sets.retain(|s| {
        !s.get("uid")
            .and_then(Value::as_str)
            .is_some_and(|u| u.starts_with(ITEM_SET_UID_PREFIX) || u.starts_with(LEGACY_ITEM_SET_UID_PREFIX))
    });

    let champ = input.champion_id.filter(|c| *c > 0);
    sets.insert(
        0,
        json!({
            "uid": format!("{ITEM_SET_UID_PREFIX}{}", champ.map_or("any".to_string(), |c| c.to_string())),
            "title": input.title,
            "type": "custom",
            "map": "any",
            "mode": "any",
            "sortrank": 0,
            "startedFrom": "blank",
            "associatedChampions": champ.map(|c| vec![c]).unwrap_or_default(),
            "associatedMaps": [11], // Summoner's Rift
            "preferredItemSlots": [],
            "blocks": blocks,
        }),
    );

    let body = json!({
        "accountId": me.account_id,
        "itemSets": sets,
        "timestamp": current.get("timestamp").cloned().unwrap_or(json!(0)),
    });
    client
        .send(Method::PUT, &path, Some(&body))
        .await
        .map(|_| ())
        .map_err(|e| format!("Item set rejected: {e}"))
}
