use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveItem {
    pub id: i32,
    pub name: String,
    pub count: u32,
    pub price: u32,
    pub slot: i32,
    pub can_use: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveAbility {
    /// "Q" | "W" | "E" | "R" | "Passive"
    pub key: String,
    pub name: String,
    pub level: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePlayer {
    pub summoner_name: String,
    pub riot_id: String,
    pub champion_name: String,
    /// Data Dragon champion id ("MonkeyKing"), from rawChampionName: the same in every client
    /// language, while `champion_name` is localized. Empty when the payload doesn't have it.
    pub champion_id: String,
    /// "ORDER" | "CHAOS"
    pub team: String,
    /// "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY" | "" (empty in custom / some modes)
    pub position: String,
    pub level: u32,
    pub is_dead: bool,
    pub respawn_timer: f64,
    pub is_bot: bool,
    pub is_active: bool,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    pub cs: u32,
    pub ward_score: f64,
    pub items: Vec<LiveItem>,
    pub spells: Vec<String>,
    /// Data Dragon ids of both summoner spells ("SummonerFlash"), from rawDisplayName: the same in
    /// every client language. Icons only (v2.2.0 Live Game cards); RiftSense never times enemy spells.
    pub spell_ids: Vec<String>,
    /// Keystone rune id and secondary tree id of this player (allplayerdata `runes`), 0 when absent.
    pub keystone_id: i32,
    pub secondary_tree_id: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivePlayer {
    pub riot_id: String,
    pub summoner_name: String,
    pub champion_name: String,
    pub champion_id: String,
    pub team: String,
    pub level: u32,
    pub current_gold: f64,
    pub abilities: Vec<LiveAbility>,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    pub cs: u32,
    /// championStats.currentHealth / maxHealth (AI Coach "low HP" card). 0 when not reported.
    pub current_health: f64,
    pub max_health: f64,
    /// Your own rune page in this match (activePlayer.fullRunes). The Live Client API gives the
    /// runes of the active player only, never the enemies'.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runes: Option<ActiveRunes>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ActiveRunes {
    pub keystone_id: i32,
    pub keystone: String,
    pub primary_tree_id: i32,
    pub secondary_tree_id: i32,
    /// Every rune of the page (keystone + minors), ids.
    pub rune_ids: Vec<i32>,
}

/// Raw Live Client event (EventName / EventTime), forwarded to the AI Coach backend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameEvent {
    pub name: String,
    pub time: f64,
    /// Which structure, for InhibKilled / InhibRespawned / TurretKilled (e.g. "Barracks_T1_L1").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KillEvent {
    pub time: f64,
    pub killer: String,
    pub victim: String,
    pub assisters: Vec<String>,
}

/// A neutral objective and when it (re)spawns, in GAME seconds.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Objective {
    /// "Dragon" | "Elder Dragon" | "Baron" | "Herald" | "Voidgrubs"
    pub kind: String,
    /// "pending" (not spawned yet) | "up" | "dead" (waiting to respawn) | "taken" | "expired"
    pub status: String,
    /// Game time (s) at which it spawns / respawns. None when it won't come back.
    pub spawn_at: Option<f64>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveGame {
    pub game_time: f64,
    pub game_mode: String,
    pub map_number: i32,
    pub active: Option<ActivePlayer>,
    pub players: Vec<LivePlayer>,
    pub kills: Vec<KillEvent>,
    pub objectives: Vec<Objective>,
    pub events: Vec<GameEvent>,
}
