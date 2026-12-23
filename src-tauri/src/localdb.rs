//! v2.5.0 local database: a small structured JSON store in the app data directory
//! (`%APPDATA%\com.dukz.gamingcompanion\localdb\<collection>.json`), so the app works at once
//! and offline, even when the RiftSense server sleeps or Supabase can't be reached.
//!
//! Fixed collections only (no paths from the UI):
//!   profiles          local accounts / "Personalizuj svoje okruženje" profiles, by Supabase user id
//!   preferences       preferred games, primary server, last signed-in user
//!   overlay_positions saved coordinates of the movable overlay panels
//!   match_history     finished matches (newest first, capped by the UI)
//!   gamedata_*        published game data (src/intelligence/gamedata): the index, and one file per release
//!   intelligence_*    RiftSense Intelligence (src/intelligence): matches, timelines, memory, library, lol_*, simulations, tft, vision
//!
//! Every write goes to `<name>.json.tmp` first and is then renamed over the old file, so a crash
//! or power cut mid-write never leaves a half-written collection. One mutex serialises writes.
//! The commands run off the main thread (`async`), so a large file never freezes the window. The UI
//! waits for one write of a collection before it starts the next (updateLocal, Doc), which keeps their order.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde_json::Value;
use tauri::{AppHandle, Manager};

const COLLECTIONS: &[&str] = &[
    "profiles",
    "preferences",
    "overlay_positions",
    "match_history",
    "intelligence_matches",
    "intelligence_timelines",
    "intelligence_memory",
    "intelligence_library",
    "intelligence_lol_values",
    "intelligence_lol_records",
    "intelligence_simulations",
    "intelligence_tft",
    "intelligence_vision",
    "intelligence_coach",
    "gamedata_index",
];
/// `gamedata_<sha256>`: one published release. The name is the checksum of what is inside.
fn is_release(collection: &str) -> bool {
    collection
        .strip_prefix("gamedata_")
        .is_some_and(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}
/// A collection bigger than this is refused (the UI keeps them far smaller).
const MAX_BYTES: usize = 2 * 1024 * 1024;

static WRITE_LOCK: Mutex<()> = Mutex::new(());

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("localdb");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn file(app: &AppHandle, collection: &str) -> Result<PathBuf, String> {
    if !COLLECTIONS.contains(&collection) && !is_release(collection) {
        return Err(format!("unknown collection {collection}"));
    }
    Ok(dir(app)?.join(format!("{collection}.json")))
}

/// The file's JSON, or `null` when it is damaged. A damaged file is copied to `<name>.corrupt.json`
/// first, because the next write replaces the original.
fn parse_or_keep(path: &Path, text: &str) -> Result<Value, String> {
    if let Ok(v) = serde_json::from_str(text) {
        return Ok(v);
    }
    fs::copy(path, path.with_extension("corrupt.json")).map_err(|e| e.to_string())?;
    Ok(Value::Null)
}

/// The whole collection, or `null` when it was never written (or the file is damaged).
#[tauri::command(async)]
pub fn local_db_read(app: AppHandle, collection: String) -> Result<Value, String> {
    let path = file(&app, &collection)?;
    match fs::read_to_string(&path) {
        Ok(text) => parse_or_keep(&path, &text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(e.to_string()),
    }
}

/// The new file is on the disk before it takes the old one's name, so a power cut leaves one of the two.
fn save(tmp: &Path, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut f = fs::File::create(tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    drop(f);
    fs::rename(tmp, path)
}

/// Replaces the whole collection (atomic: temp file + rename).
#[tauri::command(async)]
pub fn local_db_write(app: AppHandle, collection: String, value: Value) -> Result<(), String> {
    let path = file(&app, &collection)?;
    let text = serde_json::to_string(&value).map_err(|e| e.to_string())?;
    if text.len() > MAX_BYTES {
        return Err(format!("{collection} is too large ({} bytes)", text.len()));
    }
    let _guard = WRITE_LOCK.lock().map_err(|_| "local db lock poisoned".to_string())?;
    let tmp = path.with_extension("json.tmp");
    save(&tmp, &path, text.as_bytes()).map_err(|e| e.to_string())
}

/// Folder of the local database (shown in Settings so the user can find / back it up).
#[tauri::command(async)]
pub fn local_db_path(app: AppHandle) -> Result<String, String> {
    Ok(dir(&app)?.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_checksums_name_a_release() {
        assert!(is_release(&format!("gamedata_{}", "0a".repeat(32))));
        for bad in ["gamedata_", "gamedata_index", "gamedata_../../x"] {
            assert!(!is_release(bad));
        }
        assert!(!is_release(&format!("gamedata_{}", "0A".repeat(32))));
        assert!(!is_release(&format!("gamedata_{}/", "0a".repeat(32))));
    }

    #[test]
    fn a_write_replaces_the_file_and_leaves_no_temp_file() {
        let d = std::env::temp_dir().join(format!("riftsense-localdb-save-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let (tmp, p) = (d.join("profiles.json.tmp"), d.join("profiles.json"));
        for text in ["[1]", "[1,2]"] {
            save(&tmp, &p, text.as_bytes()).unwrap();
            assert_eq!(fs::read_to_string(&p).unwrap(), text);
            assert!(!tmp.exists());
        }
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn damaged_collection_is_kept_aside() {
        let d = std::env::temp_dir().join(format!("riftsense-localdb-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let p = d.join("match_history.json");
        fs::write(&p, "[1, 2").unwrap();
        assert_eq!(parse_or_keep(&p, "[1, 2").unwrap(), Value::Null);
        assert_eq!(fs::read_to_string(d.join("match_history.corrupt.json")).unwrap(), "[1, 2");
        assert_eq!(parse_or_keep(&p, "[1]").unwrap(), serde_json::json!([1]));
        fs::remove_dir_all(&d).unwrap();
    }
}
