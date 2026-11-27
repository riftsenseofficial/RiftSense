use crate::builds::{Preset, PresetInput};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path, sync::Mutex, time::Duration};

const MIGRATIONS: [&str; 6] = [
    include_str!("../migrations/001_schema.sql"),
    include_str!("../migrations/002_seed.sql"),
    include_str!("../migrations/003_pool_details.sql"),
    include_str!("../migrations/004_overlay_click_through.sql"),
    include_str!("../migrations/005_build_presets.sql"),
    include_str!("../migrations/006_riot_id.sql"),
];

pub type DataResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub telemetry_enabled: bool,
    pub overlay_preview_enabled: bool,
    pub overlay_click_through: bool,
}

/// The player's own Riot ID, entered manually and used only to mark their champion.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RiotId {
    pub game_name: String,
    pub tag_line: String,
}

impl RiotId {
    /// Trims input, collapses inner spaces, drops a leading `#` and applies Riot's format:
    /// a 3–16 character game name and a 3–5 character alphanumeric tagline.
    pub fn normalized(self) -> DataResult<Self> {
        let game_name = self
            .game_name
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let tag_line = self.tag_line.trim().trim_start_matches('#').to_owned();
        if !(3..=16).contains(&game_name.chars().count()) || game_name.contains('#') {
            return Err("Enter a game name of 3–16 characters without #.".into());
        }
        if !(3..=5).contains(&tag_line.chars().count())
            || !tag_line.chars().all(char::is_alphanumeric)
        {
            return Err("Enter a tagline of 3–5 letters or digits.".into());
        }
        Ok(Self {
            game_name,
            tag_line,
        })
    }

    pub fn display(&self) -> String {
        format!("{}#{}", self.game_name, self.tag_line)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OverlayWidget {
    pub id: String,
    pub label: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub visible: bool,
    pub opacity: f64,
    pub locked: bool,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Champion {
    pub role: String,
    pub champion: String,
    pub tier: String,
    pub preference: String,
    pub style: String,
    pub notes: String,
    pub matchup_notes: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct ChampionEntry {
    pub id: i64,
    #[serde(flatten)]
    pub champion: Champion,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioData {
    pub focus: String,
    pub elapsed_seconds: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub controls: Option<ScenarioControls>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScenarioControls {
    pub role: String,
    pub champion: String,
    pub allies: [Option<String>; 5],
    pub opponents: [Option<String>; 5],
    pub phase: Option<GamePhase>,
    pub gold_diff: Option<i32>,
    pub objectives: BTreeMap<ObjectiveKind, ObjectiveControl>,
    pub threats: Vec<Threat>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum GamePhase {
    Early,
    Mid,
    Late,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum ObjectiveKind {
    Voidgrubs,
    Dragons,
    #[serde(rename = "Rift Herald")]
    RiftHerald,
    Baron,
    Turrets,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ObjectiveControl {
    pub status: ObjectiveStatus,
    pub seconds: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum ObjectiveStatus {
    Available,
    Countdown,
    Cleared,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum Threat {
    #[serde(rename = "Heavy engage")]
    HeavyEngage,
    #[serde(rename = "Backline dive")]
    BacklineDive,
    #[serde(rename = "Split push")]
    SplitPush,
    #[serde(rename = "Objective contest")]
    ObjectiveContest,
}

impl ScenarioData {
    pub fn validate(&self) -> DataResult<()> {
        if !(1..=100).contains(&self.focus.trim().chars().count()) || self.elapsed_seconds > 7200 {
            return Err(
                "Enter a focus of 1–100 characters and a clock of at most 7,200 seconds.".into(),
            );
        }
        if let Some(controls) = &self.controls {
            let valid_role =
                ["Top", "Jungle", "Mid", "ADC", "Support"].contains(&controls.role.as_str());
            let invalid_pick = controls
                .allies
                .iter()
                .chain(&controls.opponents)
                .flatten()
                .any(|pick| !(1..=48).contains(&pick.trim().chars().count()));
            let invalid_objective = controls
                .objectives
                .values()
                .any(|objective| objective.seconds > 7200);
            if !valid_role
                || controls.champion.chars().count() > 48
                || invalid_pick
                || invalid_objective
                || controls
                    .gold_diff
                    .is_some_and(|gold| !(-100_000..=100_000).contains(&gold))
                || controls.threats.len() > 4
            {
                return Err("The simulation controls contain unsupported values.".into());
            }
        }
        Ok(())
    }
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Scenario {
    pub name: String,
    pub kind: String,
    pub description: String,
    pub data: ScenarioData,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct ScenarioEntry {
    pub id: i64,
    #[serde(flatten)]
    pub scenario: Scenario,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub started_at: DateTime<Utc>,
    pub duration_seconds: u32,
    pub summary: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppData {
    pub settings: AppSettings,
    pub riot_id: Option<RiotId>,
    pub widgets: Vec<OverlayWidget>,
    pub champions: Vec<ChampionEntry>,
    pub scenarios: Vec<ScenarioEntry>,
    pub sessions: Vec<Session>,
}

pub struct Database {
    connection: Connection,
}

pub struct DbState(pub Mutex<Database>);

impl Database {
    pub fn open(path: impl AsRef<Path>) -> DataResult<Self> {
        Self::initialize(Connection::open(path)?)
    }

    fn initialize(mut connection: Connection) -> DataResult<Self> {
        connection.busy_timeout(Duration::from_secs(3))?;
        migrate(&mut connection)?;
        Ok(Self { connection })
    }

    pub fn read(&self) -> DataResult<AppData> {
        let tx = self.connection.unchecked_transaction()?;
        let data = AppData {
            settings: Self::settings(&tx)?,
            riot_id: Self::riot_id(&tx)?,
            widgets: Self::widgets(&tx)?,
            champions: Self::champions(&tx)?,
            scenarios: list(
                &tx,
                "SELECT id, name, kind, description, data FROM test_scenarios ORDER BY id",
                |row| {
                    let json: String = row.get(4)?;
                    let data = serde_json::from_str(&json).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            4,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
                    Ok(ScenarioEntry {
                        id: row.get(0)?,
                        scenario: Scenario {
                            name: row.get(1)?,
                            kind: row.get(2)?,
                            description: row.get(3)?,
                            data,
                        },
                    })
                },
            )?,
            sessions: list(
                &tx,
                "SELECT id, kind, label, started_at, duration_seconds, summary FROM session_history
                 ORDER BY started_at DESC, id DESC",
                |row| {
                    let timestamp: String = row.get(3)?;
                    let started_at = DateTime::parse_from_rfc3339(&timestamp).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            3,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
                    Ok(Session {
                        id: row.get(0)?,
                        kind: row.get(1)?,
                        label: row.get(2)?,
                        started_at: started_at.with_timezone(&Utc),
                        duration_seconds: row.get(4)?,
                        summary: row.get(5)?,
                    })
                },
            )?,
        };
        tx.commit()?;
        Ok(data)
    }

    fn settings(connection: &Connection) -> DataResult<AppSettings> {
        Ok(connection.query_row(
            "SELECT telemetry_enabled, overlay_preview_enabled, overlay_click_through FROM app_settings WHERE id = 1",
            [],
            |row| Ok(AppSettings {
                telemetry_enabled: row.get(0)?,
                overlay_preview_enabled: row.get(1)?,
                overlay_click_through: row.get(2)?,
            }),
        )?)
    }

    fn riot_id(connection: &Connection) -> DataResult<Option<RiotId>> {
        let (game_name, tag_line): (Option<String>, Option<String>) = connection.query_row(
            "SELECT riot_game_name, riot_tag_line FROM app_settings WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        Ok(game_name.zip(tag_line).map(|(game_name, tag_line)| RiotId {
            game_name,
            tag_line,
        }))
    }

    pub fn read_riot_id(&self) -> DataResult<Option<RiotId>> {
        Self::riot_id(&self.connection)
    }

    /// Saves a validated Riot ID, or clears it with `None`.
    pub fn save_riot_id(&self, riot_id: Option<RiotId>) -> DataResult<Option<RiotId>> {
        let riot_id = riot_id.map(RiotId::normalized).transpose()?;
        let (game_name, tag_line) = riot_id
            .as_ref()
            .map(|id| (id.game_name.as_str(), id.tag_line.as_str()))
            .unzip();
        let changed = self.connection.execute(
            "UPDATE app_settings SET riot_game_name = ?1, riot_tag_line = ?2 WHERE id = 1",
            params![game_name, tag_line],
        )?;
        require_row(changed, "Application settings")?;
        Ok(riot_id)
    }

    fn widgets(connection: &Connection) -> DataResult<Vec<OverlayWidget>> {
        list(
            connection,
            "SELECT id, label, x, y, width, height, visible, opacity, locked FROM overlay_widgets ORDER BY rowid",
            |row| Ok(OverlayWidget {
                id: row.get(0)?, label: row.get(1)?, x: row.get(2)?, y: row.get(3)?,
                width: row.get(4)?, height: row.get(5)?, visible: row.get(6)?,
                opacity: row.get(7)?, locked: row.get(8)?,
            }),
        )
    }

    pub fn overlay_configuration(&self) -> DataResult<(bool, Vec<OverlayWidget>)> {
        let tx = self.connection.unchecked_transaction()?;
        let settings = Self::settings(&tx)?;
        let widgets = Self::widgets(&tx)?;
        tx.commit()?;
        Ok((settings.overlay_click_through, widgets))
    }

    pub fn set_overlay_click_through(&self, enabled: bool) -> DataResult<()> {
        let changed = self.connection.execute(
            "UPDATE app_settings SET overlay_click_through = ?1 WHERE id = 1",
            [enabled],
        )?;
        require_row(changed, "Application settings")
    }

    fn champions(connection: &Connection) -> DataResult<Vec<ChampionEntry>> {
        list(
            connection,
            "SELECT id, role, champion, tier, preference, style, notes, matchup_notes FROM champion_pool
             ORDER BY CASE role WHEN 'Top' THEN 1 WHEN 'Jungle' THEN 2 WHEN 'Mid' THEN 3
                                WHEN 'ADC' THEN 4 ELSE 5 END, tier, champion COLLATE NOCASE",
            |row| Ok(ChampionEntry {
                id: row.get(0)?,
                champion: Champion {
                    role: row.get(1)?,
                    champion: row.get(2)?,
                    tier: row.get(3)?,
                    preference: row.get(4)?,
                    style: row.get(5)?,
                    notes: row.get(6)?,
                    matchup_notes: row.get(7)?,
                },
            }),
        )
    }

    pub fn read_champions(&self) -> DataResult<Vec<ChampionEntry>> {
        Self::champions(&self.connection)
    }

    pub fn save_settings(&self, settings: AppSettings) -> DataResult<()> {
        let changed = self.connection.execute(
            "UPDATE app_settings SET telemetry_enabled = ?1, overlay_preview_enabled = ?2 WHERE id = 1",
            params![settings.telemetry_enabled, settings.overlay_preview_enabled],
        )?;
        require_row(changed, "Application settings")
    }

    pub fn save_widget(&self, widget: OverlayWidget) -> DataResult<()> {
        let changed = self.connection.execute(
            "UPDATE overlay_widgets SET x = ?1, y = ?2, width = ?3, height = ?4,
             visible = ?5, opacity = ?6, locked = ?7 WHERE id = ?8
             AND (locked = 0 OR (x = ?1 AND y = ?2 AND width = ?3 AND height = ?4))",
            params![
                widget.x,
                widget.y,
                widget.width,
                widget.height,
                widget.visible,
                widget.opacity,
                widget.locked,
                widget.id
            ],
        )?;
        require_row(changed, "Editable overlay widget")
    }

    pub fn save_champion(&self, id: Option<i64>, entry: Champion) -> DataResult<i64> {
        let sql = match id {
            Some(_) => "UPDATE champion_pool SET role = ?1, champion = ?2, tier = ?3, preference = ?4, style = ?5, notes = ?6, matchup_notes = ?7 WHERE id = ?8",
            None => "INSERT INTO champion_pool (role, champion, tier, preference, style, notes, matchup_notes, id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        };
        let changed = self.connection.execute(
            sql,
            params![
                entry.role,
                entry.champion.trim(),
                entry.tier,
                entry.preference,
                entry.style,
                entry.notes.trim(),
                entry.matchup_notes.trim(),
                id
            ],
        )?;
        require_row(changed, "Champion")?;
        Ok(id.unwrap_or_else(|| self.connection.last_insert_rowid()))
    }

    pub fn delete_champion(&self, id: i64) -> DataResult<()> {
        let changed = self
            .connection
            .execute("DELETE FROM champion_pool WHERE id = ?1", [id])?;
        require_row(changed, "Champion")
    }

    pub fn save_scenario(&self, id: Option<i64>, scenario: Scenario) -> DataResult<i64> {
        scenario.data.validate()?;
        let data = serde_json::to_string(&scenario.data)?;
        let sql = match id {
            Some(_) => "UPDATE test_scenarios SET name = ?1, kind = ?2, description = ?3, data = ?4 WHERE id = ?5",
            None => "INSERT INTO test_scenarios (name, kind, description, data, id) VALUES (?1, ?2, ?3, ?4, ?5)",
        };
        let changed = self.connection.execute(
            sql,
            params![
                scenario.name.trim(),
                scenario.kind,
                scenario.description.trim(),
                data,
                id
            ],
        )?;
        require_row(changed, "Test scenario")?;
        Ok(id.unwrap_or_else(|| self.connection.last_insert_rowid()))
    }

    pub fn delete_scenario(&self, id: i64) -> DataResult<()> {
        let changed = self
            .connection
            .execute("DELETE FROM test_scenarios WHERE id = ?1", [id])?;
        require_row(changed, "Test scenario")
    }

    pub fn build_presets(&self, champion: &str, role: &str) -> DataResult<Vec<Preset>> {
        let mut statement = self.connection.prepare(
            "SELECT id, name, category, matchup_id, kit FROM build_presets
             WHERE champion_id = ?1 AND role = ?2 ORDER BY id DESC",
        )?;
        let mut rows = statement.query(params![champion, role])?;
        let mut result = Vec::new();
        while let Some(row) = rows.next()? {
            let kit: String = row.get(4)?;
            result.push(Preset {
                id: row.get(0)?,
                value: PresetInput {
                    champion_id: champion.to_owned(),
                    role: role.to_owned(),
                    name: row.get(1)?,
                    category: row.get(2)?,
                    matchup_id: row.get(3)?,
                    kit: serde_json::from_str(&kit)?,
                },
            });
        }
        Ok(result)
    }

    pub fn save_build_preset(&self, id: Option<i64>, preset: PresetInput) -> DataResult<i64> {
        preset.validate()?;
        let kit = serde_json::to_string(&preset.kit)?;
        if let Some(id) = id {
            let changed = self.connection.execute(
                "UPDATE build_presets SET name = ?1, category = ?2, matchup_id = ?3, kit = ?4
                 WHERE id = ?5 AND champion_id = ?6 AND role = ?7",
                params![
                    preset.name.trim(),
                    preset.category,
                    preset.matchup_id,
                    kit,
                    id,
                    preset.champion_id,
                    preset.role
                ],
            )?;
            require_row(changed, "Build preset")?;
            return Ok(id);
        }
        self.connection.execute(
            "INSERT INTO build_presets (champion_id, role, name, category, matchup_id, kit)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                preset.champion_id,
                preset.role,
                preset.name.trim(),
                preset.category,
                preset.matchup_id,
                kit
            ],
        )?;
        Ok(self.connection.last_insert_rowid())
    }

    pub fn delete_build_preset(&self, id: i64) -> DataResult<()> {
        let changed = self
            .connection
            .execute("DELETE FROM build_presets WHERE id = ?1", [id])?;
        require_row(changed, "Build preset")
    }

    pub fn record_match(
        &self,
        id: &str,
        started_at: DateTime<Utc>,
        duration_seconds: u32,
    ) -> DataResult<bool> {
        let timestamp = started_at.to_rfc3339_opts(SecondsFormat::Millis, true);
        let inserted = self.connection.execute(
            "INSERT INTO session_history (id, kind, label, started_at, duration_seconds, summary)
             VALUES (?1, 'Match', 'League of Legends match', ?2, ?3, 'Completed in the local Riot client.')
             ON CONFLICT (id) DO NOTHING",
            params![id, timestamp, duration_seconds],
        )?;
        Ok(inserted == 1)
    }

    pub fn record_simulation(
        &self,
        started_at: DateTime<Utc>,
        label: String,
        duration_seconds: u32,
    ) -> DataResult<()> {
        let timestamp = started_at.to_rfc3339_opts(SecondsFormat::Millis, true);
        let id = format!("simulation-{timestamp}");
        self.connection.execute(
            "INSERT INTO session_history (id, kind, label, started_at, duration_seconds, summary)
             VALUES (?1, 'Simulation', ?2, ?3, ?4, 'Completed in Test Lab.')
             ON CONFLICT (id) DO NOTHING",
            params![id, label.trim(), timestamp, duration_seconds],
        )?;
        Ok(())
    }
}

fn list<T>(
    connection: &Connection,
    sql: &str,
    mapper: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> DataResult<Vec<T>> {
    let mut statement = connection.prepare(sql)?;
    let rows = statement.query_map([], mapper)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn require_row(changed: usize, entity: &str) -> DataResult<()> {
    if changed == 0 {
        return Err(format!("{entity} was not found or could not be updated.").into());
    }
    Ok(())
}

fn migrate(connection: &mut Connection) -> DataResult<()> {
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: usize = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version > MIGRATIONS.len() {
        return Err(
            format!("Database version {version} requires a newer release of RiftSense.").into(),
        );
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(version) {
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", index + 1)?;
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests;
