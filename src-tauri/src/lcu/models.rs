//! Typed data sent to the frontend. Everything is camelCase on the wire.

use serde::Serialize;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ClientStatus {
    #[default]
    Searching,
    Connected,
    Disconnected,
}

impl ClientStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            ClientStatus::Searching => "searching",
            ClientStatus::Connected => "connected",
            ClientStatus::Disconnected => "disconnected",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summoner {
    pub summoner_id: u64,
    pub account_id: u64,
    pub game_name: String,
    pub tag_line: String,
    pub summoner_level: u32,
    pub profile_icon_id: i32,
    pub puuid: String,
    pub percent_to_next_level: u32,
    /// "EUNE", "EUW"... from /riotclient/region-locale; "" = the client did not say.
    pub region: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RankEntry {
    pub queue: String,
    /// Title case: "Emerald", "Grandmaster"
    pub tier: String,
    /// "I".."IV", empty for apex tiers
    pub division: String,
    pub league_points: i32,
    pub wins: u32,
    pub losses: u32,
    pub is_provisional: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RankedStats {
    pub solo_duo: Option<RankEntry>,
    pub tft: Option<RankEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsPlayer {
    pub cell_id: i32,
    /// Locked-in champion id (0 = not locked yet). Names need Data Dragon / CommunityDragon.
    pub champion_id: i32,
    /// Currently hovered champion id (0 = none, or already locked).
    pub hovered_champion_id: i32,
    pub locked: bool,
    /// "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY" | "" (enemy roles are unknown)
    pub assigned_position: String,
    pub puuid: String,
    pub game_name: String,
    pub tag_line: String,
    pub spell1_id: i32,
    pub spell2_id: i32,
    pub is_local: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsBans {
    pub my_team: Vec<i32>,
    pub their_team: Vec<i32>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampSelectSession {
    /// "PLANNING" | "BAN_PICK" | "FINALIZATION" | ...
    pub phase: String,
    /// Epoch ms at which the current phase ends. The UI counts down locally, so we don't
    /// re-emit every tick just because time passed.
    pub timer_ends_at_ms: Option<u64>,
    pub is_infinite: bool,
    pub local_player_cell_id: i32,
    pub my_team: Vec<CsPlayer>,
    pub their_team: Vec<CsPlayer>,
    pub bans: CsBans,
    pub is_custom_game: bool,
    /// True while YOUR ban action is in progress (the only moment the client accepts a ban).
    pub my_ban_turn: bool,
}

impl ChampSelectSession {
    /// Equality that ignores the timer (it changes on every poll; the UI counts down locally).
    pub fn same_content(&self, other: &Self) -> bool {
        self.phase == other.phase
            && self.is_infinite == other.is_infinite
            && self.local_player_cell_id == other.local_player_cell_id
            && self.my_team == other.my_team
            && self.their_team == other.their_team
            && self.bans == other.bans
            && self.is_custom_game == other.is_custom_game
            && self.my_ban_turn == other.my_ban_turn
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LcuSnapshot {
    pub status: ClientStatus,
    pub summoner: Option<Summoner>,
    pub ranked: Option<RankedStats>,
    pub gameflow: String,
    pub champ_select: Option<ChampSelectSession>,
}
