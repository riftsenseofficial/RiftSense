use crate::{commands::database, db::DbState};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use tauri::{State, WebviewWindow};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Hash)]
pub enum Ability {
    Q,
    W,
    E,
    R,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BuildKit {
    pub primary_tree: u32,
    pub primary: [u32; 4],
    pub secondary_tree: u32,
    pub secondary: [Option<u32>; 3],
    pub shards: [u32; 3],
    pub priority: [Ability; 3],
    pub levels: [Ability; 18],
    pub spells: [String; 2],
    pub starting: Vec<String>,
    pub path: Vec<String>,
    pub completed: Vec<String>,
    pub situational: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PresetInput {
    pub champion_id: String,
    pub role: String,
    pub name: String,
    pub category: String,
    pub matchup_id: Option<String>,
    pub kit: BuildKit,
}

#[derive(Serialize)]
pub struct Preset {
    pub id: i64,
    #[serde(flatten)]
    pub value: PresetInput,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BuildPreview {
    pub champion_id: String,
    pub role: String,
    pub name: String,
    pub keystone: u32,
    pub secondary: Vec<u32>,
    pub core: Vec<String>,
    pub priority: [Ability; 3],
}

pub fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 48 && key.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn numeric_id(key: &str) -> bool {
    !key.is_empty() && key.len() <= 8 && key.bytes().all(|byte| byte.is_ascii_digit())
}

pub fn valid_context(champion: &str, role: &str) -> bool {
    valid_key(champion) && ["Top", "Jungle", "Mid", "ADC", "Support"].contains(&role)
}

fn valid_priority(order: &[Ability; 3]) -> bool {
    order.contains(&Ability::Q) && order.contains(&Ability::W) && order.contains(&Ability::E)
}

impl BuildPreview {
    pub fn is_valid(&self) -> bool {
        valid_context(&self.champion_id, &self.role)
            && (1..=56).contains(&self.name.trim().chars().count())
            && self.keystone > 0
            && self.secondary.len() == 2
            && self.secondary[0] != self.secondary[1]
            && self
                .secondary
                .iter()
                .all(|&id| id > 0 && id != self.keystone)
            && self.core.len() <= 3
            && self.core.iter().all(|id| numeric_id(id))
            && valid_priority(&self.priority)
    }
}

impl PresetInput {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !valid_context(&self.champion_id, &self.role)
            || !(1..=56).contains(&self.name.trim().chars().count())
            || !["OTP", "Custom"].contains(&self.category.as_str())
            || self.matchup_id.as_deref().is_some_and(|id| !valid_key(id))
        {
            return Err("Choose a champion, role and a preset name of 1–56 characters.");
        }
        let kit = &self.kit;
        if kit.primary_tree == 0
            || kit.secondary_tree == 0
            || kit.primary_tree == kit.secondary_tree
            || kit.secondary.iter().flatten().count() != 2
            || kit.primary.contains(&0)
            || kit.shards.contains(&0)
            || kit
                .primary
                .iter()
                .chain(kit.secondary.iter().flatten())
                .any(|&id| id == 0)
        {
            return Err("Choose a keystone, two secondary runes and three stat shards.");
        }
        let runes: HashSet<_> = kit
            .primary
            .iter()
            .chain(kit.secondary.iter().flatten())
            .collect();
        if runes.len() != 6 || !valid_priority(&kit.priority) {
            return Err("Runes and ability priorities must be distinct.");
        }
        let mut ranks = [0u8; 4];
        for ability in kit.levels {
            ranks[ability as usize] += 1;
        }
        if ranks != [5, 5, 5, 3]
            || kit.spells[0] == kit.spells[1]
            || !kit.spells.iter().all(|id| valid_key(id))
        {
            return Err(
                "Choose two different summoner spells and a complete 18-level ability plan.",
            );
        }
        if [&kit.starting, &kit.path, &kit.completed, &kit.situational]
            .iter()
            .any(|items| items.len() > 8 || !items.iter().all(|id| numeric_id(id)))
        {
            return Err("Item groups can contain up to eight Data Dragon item IDs.");
        }
        Ok(())
    }
}

#[tauri::command]
pub fn list_build_presets(
    db: State<'_, DbState>,
    champion_id: String,
    role: String,
) -> Result<Vec<Preset>, String> {
    if !valid_context(&champion_id, &role) {
        return Err("Unknown build context.".into());
    }
    database(&db)?
        .build_presets(&champion_id, &role)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn store_build_preset(
    window: WebviewWindow,
    db: State<'_, DbState>,
    id: Option<i64>,
    preset: PresetInput,
) -> Result<i64, String> {
    if window.label() != "main" {
        return Err("Build presets are edited in the main window.".into());
    }
    database(&db)?
        .save_build_preset(id, preset)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn remove_build_preset(
    window: WebviewWindow,
    db: State<'_, DbState>,
    id: i64,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Build presets are edited in the main window.".into());
    }
    database(&db)?
        .delete_build_preset(id)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_requires_two_distinct_secondary_runes() {
        let mut preview: BuildPreview = serde_json::from_value(serde_json::json!({
            "championId":"Ahri", "role":"Mid", "name":"AP Burst", "keystone":8112,
            "secondary":[8226,8210], "core":["6655","4645","3089"], "priority":["Q","W","E"]
        }))
        .unwrap();
        assert!(preview.is_valid());
        preview.secondary = vec![8226, 8226];
        assert!(!preview.is_valid());
        preview.secondary = vec![8112, 8210];
        assert!(!preview.is_valid());
        preview.secondary = vec![8210];
        assert!(!preview.is_valid());
    }
}
