use super::*;
use std::{fs, time::SystemTime};

fn database() -> Database {
    Database::initialize(Connection::open_in_memory().unwrap()).unwrap()
}

#[test]
fn seeds_all_five_tables() {
    let db = database();
    let data = db.read().unwrap();
    assert!(data.settings.telemetry_enabled);
    assert!(data.settings.overlay_preview_enabled);
    assert_eq!(data.widgets.len(), 4);
    assert_eq!(data.champions.len(), 7);
    assert_eq!(data.scenarios.len(), 3);
    assert_eq!(data.scenarios[1].scenario.data.elapsed_seconds, 900);
    assert_eq!(data.sessions.len(), 1);
    assert_eq!(data.sessions[0].kind, "Demo");
}

#[test]
fn rerunning_migrations_keeps_changes_and_does_not_restore_deleted_seeds() {
    let mut db = database();
    let data = db.read().unwrap();
    db.save_settings(AppSettings {
        telemetry_enabled: false,
        overlay_preview_enabled: true,
        overlay_click_through: true,
    })
    .unwrap();
    db.delete_champion(data.champions[0].id).unwrap();
    db.delete_scenario(data.scenarios[0].id).unwrap();
    migrate(&mut db.connection).unwrap();
    migrate(&mut db.connection).unwrap();

    let data = db.read().unwrap();
    let version: usize = db
        .connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(version, MIGRATIONS.len());
    assert!(!data.settings.telemetry_enabled);
    assert_eq!(data.widgets.len(), 4);
    assert_eq!(data.champions.len(), 6);
    assert_eq!(data.scenarios.len(), 2);
    assert_eq!(data.sessions.len(), 1);
}

#[test]
fn upgrades_a_schema_only_database_without_overwriting_existing_settings() {
    let connection = Connection::open_in_memory().unwrap();
    connection.execute_batch(MIGRATIONS[0]).unwrap();
    connection
        .execute_batch("PRAGMA user_version = 1; INSERT INTO app_settings VALUES (1, 0, 0);")
        .unwrap();
    let db = Database::initialize(connection).unwrap();
    let data = db.read().unwrap();
    assert!(!data.settings.telemetry_enabled);
    assert!(!data.settings.overlay_preview_enabled);
    assert_eq!(data.widgets.len(), 4);
    assert_eq!(data.scenarios.len(), 3);
}

#[test]
fn rejects_future_database_versions() {
    let mut connection = Connection::open_in_memory().unwrap();
    connection.pragma_update(None, "user_version", 999).unwrap();
    assert!(migrate(&mut connection)
        .unwrap_err()
        .to_string()
        .contains("newer release"));
}

#[test]
fn migrations_roll_back_a_partially_applied_schema() {
    let mut connection = Connection::open_in_memory().unwrap();
    connection
        .execute_batch("CREATE TABLE test_scenarios (id INTEGER);")
        .unwrap();
    assert!(migrate(&mut connection).is_err());

    let version: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    let tables: i64 = connection.query_row(
        "SELECT count(*) FROM sqlite_schema WHERE name IN ('app_settings', 'overlay_widgets', 'champion_pool')",
        [],
        |row| row.get(0),
    ).unwrap();
    assert_eq!(version, 0);
    assert_eq!(tables, 0);
}

#[test]
fn persists_settings_and_widget_updates_and_enforces_layout_constraints() {
    let timestamp = SystemTime::UNIX_EPOCH.elapsed().unwrap().as_nanos();
    let path = std::env::temp_dir().join(format!(
        "riftsense-{}-{timestamp}.sqlite3",
        std::process::id()
    ));
    let db = Database::open(&path).unwrap();
    let settings = AppSettings {
        telemetry_enabled: false,
        overlay_preview_enabled: false,
        overlay_click_through: true,
    };
    db.save_settings(AppSettings { ..settings }).unwrap();

    let mut widget = db.read().unwrap().widgets.remove(0);
    widget.x = 88;
    widget.y = 144;
    widget.width = 400;
    widget.height = 120;
    widget.visible = false;
    widget.opacity = 0.4;
    widget.locked = true;
    db.save_widget(OverlayWidget {
        id: widget.id.clone(),
        label: widget.label.clone(),
        ..widget
    })
    .unwrap();
    drop(db);

    let db = Database::open(&path).unwrap();
    let snapshot = db.read().unwrap();
    assert_eq!(snapshot.settings, settings);
    assert_eq!(snapshot.widgets[0], widget);
    let mut saved = snapshot.widgets.into_iter().next().unwrap();
    saved.x = 100;
    assert!(db.save_widget(saved).is_err());
    let mut saved = db.read().unwrap().widgets.remove(1);
    saved.width = 1280;
    assert!(db.save_widget(saved).is_err());
    drop(db);
    fs::remove_file(path).unwrap();
}

#[test]
fn champion_create_read_update_delete() {
    let db = database();
    let champion = || Champion {
        role: "Mid".into(),
        champion: "  Viktor  ".into(),
        tier: "A".into(),
        preference: "Pick".into(),
        style: "Counter Pick".into(),
        notes: "Control mage".into(),
        matchup_notes: "Keep range into melee lanes.".into(),
    };
    let id = db.save_champion(None, champion()).unwrap();
    assert!(db.save_champion(None, champion()).is_err());
    let entry = db
        .read()
        .unwrap()
        .champions
        .into_iter()
        .find(|entry| entry.id == id)
        .unwrap();
    assert_eq!(entry.champion.champion, "Viktor");

    db.save_champion(
        Some(id),
        Champion {
            preference: "Ban".into(),
            ..champion()
        },
    )
    .unwrap();
    let entry = db
        .read()
        .unwrap()
        .champions
        .into_iter()
        .find(|entry| entry.id == id)
        .unwrap();
    assert_eq!(entry.champion.preference, "Ban");
    db.delete_champion(id).unwrap();
    assert!(!db
        .read()
        .unwrap()
        .champions
        .iter()
        .any(|entry| entry.id == id));
}

#[test]
fn scenario_create_read_update_delete_and_session_recording() {
    let db = database();
    let scenario = || Scenario {
        name: "First objective".into(),
        kind: "Live".into(),
        description: "Synthetic session".into(),
        data: ScenarioData {
            focus: "Review the phase".into(),
            elapsed_seconds: 360,
            controls: None,
        },
    };
    let id = db.save_scenario(None, scenario()).unwrap();
    let saved = db
        .read()
        .unwrap()
        .scenarios
        .into_iter()
        .find(|item| item.id == id)
        .unwrap();
    assert_eq!(saved.scenario, scenario());
    db.save_scenario(
        Some(id),
        Scenario {
            kind: "Draft".into(),
            ..scenario()
        },
    )
    .unwrap();
    let saved = db
        .read()
        .unwrap()
        .scenarios
        .into_iter()
        .find(|item| item.id == id)
        .unwrap();
    assert_eq!(saved.scenario.kind, "Draft");

    let started_at = "2026-01-01T00:00:00Z".parse::<DateTime<Utc>>().unwrap();
    db.record_simulation(started_at, saved.scenario.name.clone(), 42)
        .unwrap();
    db.record_simulation(started_at, saved.scenario.name, 99)
        .unwrap();
    db.delete_scenario(id).unwrap();
    let data = db.read().unwrap();
    assert!(!data.scenarios.iter().any(|item| item.id == id));
    assert_eq!(data.sessions.len(), 2);
    assert_eq!(data.sessions[0].kind, "Simulation");
    assert_eq!(data.sessions[0].started_at, started_at);
    assert_eq!(data.sessions[0].duration_seconds, 42);
}

#[test]
fn upgrades_bot_roles_without_losing_legacy_records_or_reusing_ids() {
    let connection = Connection::open_in_memory().unwrap();
    connection.execute_batch(MIGRATIONS[0]).unwrap();
    connection.execute_batch(MIGRATIONS[1]).unwrap();
    connection
        .execute_batch(
            "PRAGMA user_version = 2;
         UPDATE champion_pool SET notes = 'My lane notes', tier = 'C' WHERE champion = 'Jinx';
         INSERT INTO champion_pool VALUES (100, 'Bot', 'Ashe', 'S', 'Pick', '');
         DELETE FROM champion_pool WHERE id = 100;",
        )
        .unwrap();

    let db = Database::initialize(connection).unwrap();
    let data = db.read().unwrap();
    let entry = data
        .champions
        .iter()
        .find(|entry| entry.champion.champion == "Jinx")
        .unwrap();
    assert_eq!(entry.champion.role, "ADC");
    assert_eq!(entry.champion.tier, "C");
    assert_eq!(entry.champion.notes, "My lane notes");
    assert_eq!(entry.champion.style, "Comfort");

    let champion = Champion {
        role: "ADC".into(),
        champion: "Ashe".into(),
        tier: "S".into(),
        preference: "Pick".into(),
        style: "Blind Pick".into(),
        notes: String::new(),
        matchup_notes: "Save ult for engage.".into(),
    };
    let id = db.save_champion(None, champion).unwrap();
    assert!(id > 100);
    let data = db.read().unwrap();
    let entry = data.champions.iter().find(|entry| entry.id == id).unwrap();
    assert_eq!(entry.champion.style, "Blind Pick");
    assert_eq!(entry.champion.matchup_notes, "Save ult for engage.");
}

#[test]
fn overlay_migration_preserves_saved_widgets_and_persists_click_through() {
    let connection = Connection::open_in_memory().unwrap();
    for migration in &MIGRATIONS[..3] {
        connection.execute_batch(migration).unwrap();
    }
    connection.execute_batch(
        "PRAGMA user_version = 3;
        UPDATE overlay_widgets SET x = 70, y = 80, visible = 0, opacity = 0.45, locked = 1 WHERE id = 'live-status';",
    ).unwrap();

    let db = Database::initialize(connection).unwrap();
    let (click_through, widgets) = db.overlay_configuration().unwrap();
    assert!(click_through);
    assert_eq!(widgets.len(), 4);
    assert_eq!(
        (widgets[0].x, widgets[0].y, widgets[0].opacity),
        (70, 80, 0.45)
    );
    assert!(!widgets[0].visible);
    assert!(widgets[0].locked);

    db.set_overlay_click_through(false).unwrap();
    assert!(!db.read().unwrap().settings.overlay_click_through);
    assert_eq!(db.overlay_configuration().unwrap().1, widgets);
}

#[test]
fn scenario_controls_round_trip_and_old_presets_still_load() {
    let db = database();
    assert!(db.read().unwrap().scenarios[0]
        .scenario
        .data
        .controls
        .is_none());
    let data = serde_json::from_str::<ScenarioData>(
        r#"{
        "focus":"Review the remaining objectives",
        "elapsedSeconds":1200,
        "controls":{
            "role":"ADC", "champion":"Jinx",
            "allies":["Ornn","Vi","Orianna","Jinx","Rell"],
            "opponents":["Garen",null,"Syndra","Caitlyn",null],
            "phase":"Late", "goldDiff":-2000,
            "objectives":{"Baron":{"status":"Countdown","seconds":1600}},
            "threats":["Backline dive"]
        }
    }"#,
    )
    .unwrap();
    let scenario = Scenario {
        name: "Late setup".into(),
        kind: "Live".into(),
        description: String::new(),
        data: data.clone(),
    };
    let id = db.save_scenario(None, scenario).unwrap();
    let saved = db
        .read()
        .unwrap()
        .scenarios
        .into_iter()
        .find(|item| item.id == id)
        .unwrap();
    assert_eq!(saved.scenario.data, data);

    let mut invalid = saved.scenario;
    invalid.data.controls.as_mut().unwrap().gold_diff = Some(100_001);
    assert!(db.save_scenario(Some(id), invalid).is_err());
}

#[test]
fn completed_riot_game_is_logged_once_without_affecting_other_history() {
    let db = database();
    let started_at = "2026-04-01T01:00:00Z".parse::<DateTime<Utc>>().unwrap();
    assert!(db.record_match("riot-match-42", started_at, 1440).unwrap());
    assert!(!db.record_match("riot-match-42", started_at, 1450).unwrap());
    let history = db.read().unwrap().sessions;
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].kind, "Match");
    assert_eq!(history[0].duration_seconds, 1440);
    assert_eq!(history[1].kind, "Demo");
}

fn preset(champion: &str, role: &str, name: &str) -> crate::builds::PresetInput {
    serde_json::from_value(serde_json::json!({
        "championId":champion, "role":role, "name":name, "category":"OTP", "matchupId":"Syndra",
        "kit":{
            "primaryTree":8100, "primary":[8112,8139,8137,8106],
            "secondaryTree":8200, "secondary":[8226,8210,null], "shards":[5008,5008,5001],
            "priority":["Q","W","E"],
            "levels":["Q","W","E","Q","Q","R","Q","W","Q","W","R","W","W","E","E","R","E","E"],
            "spells":["SummonerFlash","SummonerTeleport"], "starting":["1056","3340"],
            "path":["3020","6655","4645"], "completed":["6655","4645","3089"], "situational":["3157"]
        }
    })).unwrap()
}

#[test]
fn build_presets_round_trip_and_remain_scoped_to_champion_and_role() {
    let db = database();
    let id = db
        .save_build_preset(None, preset("Ahri", "Mid", "My burst page"))
        .unwrap();
    db.save_build_preset(None, preset("Ahri", "Support", "My burst page"))
        .unwrap();
    db.save_build_preset(None, preset("Viktor", "Mid", "My burst page"))
        .unwrap();
    let members = db.build_presets("Ahri", "Mid").unwrap();
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].id, id);
    assert_eq!(members[0].value.category, "OTP");
    assert_eq!(members[0].value.kit.primary, [8112, 8139, 8137, 8106]);
    assert_eq!(members[0].value.kit.levels.len(), 18);
    assert!(db
        .save_build_preset(None, preset("Ahri", "Mid", "my burst page"))
        .is_err());
    assert!(db
        .save_build_preset(Some(id), preset("Viktor", "Mid", "Wrong"))
        .is_err());
    assert_eq!(
        db.save_build_preset(Some(id), preset("Ahri", "Mid", "Revised"))
            .unwrap(),
        id
    );
    assert_eq!(
        db.build_presets("Ahri", "Mid").unwrap()[0].value.name,
        "Revised"
    );
    db.delete_build_preset(id).unwrap();
    assert!(db.build_presets("Ahri", "Mid").unwrap().is_empty());
    assert_eq!(db.build_presets("Ahri", "Support").unwrap().len(), 1);
}

#[test]
fn build_presets_reject_invalid_rune_structure_and_preserve_older_layouts() {
    let connection = Connection::open_in_memory().unwrap();
    for migration in &MIGRATIONS[..4] {
        connection.execute_batch(migration).unwrap();
    }
    connection
        .execute_batch(
            "PRAGMA user_version = 4; UPDATE overlay_widgets SET x = 80 WHERE id = 'live-status';",
        )
        .unwrap();
    let db = Database::initialize(connection).unwrap();
    assert_eq!(db.read().unwrap().widgets[0].x, 80);
    assert_eq!(db.read().unwrap().widgets[3].id, "build-plan");
    let mut invalid = preset("Ahri", "Mid", "Invalid");
    invalid.kit.secondary = [None, Some(8210), None];
    assert!(db.save_build_preset(None, invalid).is_err());
    assert!(db.build_presets("Ahri", "Mid").unwrap().is_empty());
}

#[test]
fn riot_id_is_normalized_validated_and_clearable() {
    let db = database();
    assert_eq!(db.read().unwrap().riot_id, None);

    let saved = db
        .save_riot_id(Some(RiotId {
            game_name: "  Hide  on   bush ".into(),
            tag_line: " #KR1 ".into(),
        }))
        .unwrap()
        .unwrap();
    assert_eq!(saved.display(), "Hide on bush#KR1");
    assert_eq!(db.read().unwrap().riot_id, Some(saved));

    let unicode = RiotId {
        game_name: "Dušan Ć".into(),
        tag_line: "ŠĐ1".into(),
    };
    assert!(db.save_riot_id(Some(unicode)).is_ok());

    for (game_name, tag_line) in [
        ("ab", "EUW"),
        ("a".repeat(17).as_str(), "EUW"),
        ("Na#me", "EUW"),
        ("Name", "EU"),
        ("Name", "EU W"),
        ("Name", "EUNE12"),
    ] {
        let invalid = RiotId {
            game_name: game_name.into(),
            tag_line: tag_line.into(),
        };
        assert!(
            db.save_riot_id(Some(invalid)).is_err(),
            "{game_name}#{tag_line}"
        );
    }
    assert!(
        db.read().unwrap().riot_id.is_some(),
        "a rejected value keeps the saved Riot ID"
    );

    assert_eq!(db.save_riot_id(None).unwrap(), None);
    assert_eq!(db.read().unwrap().riot_id, None);
}

#[test]
fn riot_id_migration_keeps_existing_settings() {
    let mut connection = Connection::open_in_memory().unwrap();
    connection
        .execute_batch(&MIGRATIONS[..5].join(";\n"))
        .unwrap();
    connection
        .execute_batch("PRAGMA user_version = 5; UPDATE app_settings SET telemetry_enabled = 0;")
        .unwrap();
    migrate(&mut connection).unwrap();
    let db = Database { connection };
    let data = db.read().unwrap();
    assert!(!data.settings.telemetry_enabled);
    assert_eq!(data.riot_id, None);
}
