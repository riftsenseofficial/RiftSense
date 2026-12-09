//! v2.5.0 local database: a small structured JSON store in the app data directory
//! (`%APPDATA%\com.dukz.gamingcompanion\localdb\<collection>.json`), so the app works at once
//! and offline, even when the RiftSense server sleeps or Supabase can't be reached.
//!
//! Fixed collections only (no paths from the UI):
//!   profiles          local accounts / "Personalizuj svoje okruženje" profiles, by Supabase user id
//!   preferences       preferred games, primary server, last signed-in user
//!   overlay_positions saved coordinates of the movable overlay panels
//!   match_history     finished matches (newest first, capped by the UI)
//!
//! Every write goes to `<name>.json.tmp` first and is then renamed over the old file, so a crash
//! or power cut mid-write never leaves a half-written collection. One mutex serialises writes.

use std::{fs, path::PathBuf, sync::Mutex};

use serde_json::Value;
use tauri::{AppHandle, Manager};

const COLLECTIONS: &[&str] = &["profiles", "preferences", "overlay_positions", "match_history"];
/// A collection bigger than this is refused (the UI keeps them far smaller).
const MAX_BYTES: usize = 2 * 1024 * 1024;

static WRITE_LOCK: Mutex<()> = Mutex::new(());

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("localdb");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn file(app: &AppHandle, collection: &str) -> Result<PathBuf, String> {
    if !COLLECTIONS.contains(&collection) {
        return Err(format!("unknown collection {collection}"));
    }
    Ok(dir(app)?.join(format!("{collection}.json")))
}

/// The whole collection, or `null` when it was never written (or the file is unreadable).
#[tauri::command]
pub fn local_db_read(app: AppHandle, collection: String) -> Result<Value, String> {
    let path = file(&app, &collection)?;
    match fs::read_to_string(&path) {
        Ok(text) => Ok(serde_json::from_str(&text).unwrap_or(Value::Null)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(e.to_string()),
    }
}

/// Replaces the whole collection (atomic: temp file + rename).
#[tauri::command]
pub fn local_db_write(app: AppHandle, collection: String, value: Value) -> Result<(), String> {
    let path = file(&app, &collection)?;
    let text = serde_json::to_string(&value).map_err(|e| e.to_string())?;
    if text.len() > MAX_BYTES {
        return Err(format!("{collection} is too large ({} bytes)", text.len()));
    }
    let _guard = WRITE_LOCK.lock().map_err(|_| "local db lock poisoned".to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// Folder of the local database (shown in Settings so the user can find / back it up).
#[tauri::command]
pub fn local_db_path(app: AppHandle) -> Result<String, String> {
    Ok(dir(&app)?.to_string_lossy().into_owned())
}
