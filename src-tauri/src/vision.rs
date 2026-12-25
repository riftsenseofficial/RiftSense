//! RiftSense Vision: starts the local module that reads COMPLETED recordings (`/vision`, Python).
//!
//! The module is a separate program. It gets one line of JSON on stdin and answers with lines of
//! JSON on stdout. This file decides what it may touch:
//! * the UI never sends a path. A person picks a file in the system dialog, the file gets an id
//!   here, and every later call uses that id;
//! * everything it writes goes to `<app data>/vision`;
//! * no analysis while a game is running. A job that is under way is stopped when one starts and
//!   goes on from the same place the next time.

use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::{lcu::LcuState, vision_install};

const EXTENSIONS: &[&str] = &["mp4", "mkv", "mov", "avi"];
/// What the UI may ask for. `true` = long work: one at a time and never during a game.
const COMMANDS: &[(&str, bool)] = &[
    ("info", false),
    ("probe", false),
    ("frame", false),
    ("thumbs", false),
    ("calibrate", true),
    ("diagnose", true),
    ("evaluate", true),
    ("analyze", true),
    ("clip", true),
    ("playable", true),
    ("assets", true),
    ("dataset", true),
];
pub const GAME_RUNNING: &str = "GAME_RUNNING";
pub const BUSY: &str = "BUSY";
/// Name of the program inside the module's folder.
pub const PROGRAM: &str = if cfg!(windows) { "riftsense-vision.exe" } else { "riftsense-vision" };
const NOT_INSTALLED: &str = "NOT_INSTALLED";
const MAX_REPORT: u64 = 64 * 1024 * 1024;

#[derive(Default)]
pub struct VisionState {
    pub busy: AtomicBool,
    /// Asks a download of the module to stop.
    pub stop: AtomicBool,
    job: Mutex<Option<ChildStdin>>,
    files: Mutex<()>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picked {
    pub id: String,
    pub file_name: String,
    pub size_bytes: u64,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("vision");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// The program to start and its first arguments.
fn module(app: &AppHandle) -> Option<(PathBuf, Vec<String>)> {
    // development only: a Python with the packages of /vision installed
    #[cfg(debug_assertions)]
    if let Ok(py) = std::env::var("RIFTSENSE_VISION_PYTHON") {
        return Some((PathBuf::from(py), vec!["-m".into(), "riftsense_vision".into()]));
    }
    let bundled = app.path().resource_dir().ok().map(|d| d.join("vision").join(PROGRAM));
    let added = vision_install::folder(app).map(|d| d.join(PROGRAM));
    [bundled, added].into_iter().flatten().find(|p| p.is_file()).map(|p| (p, vec![]))
}

pub fn game_running(lcu: &LcuState) -> bool {
    is_game(&lcu.snapshot().gameflow)
}

fn is_game(phase: &str) -> bool {
    matches!(phase, "GameStart" | "InProgress" | "Reconnect")
}

/// Ids are made here (16 hex digits), so anything else is not one of ours.
fn valid_id(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn id_of(path: &Path) -> String {
    use std::hash::{Hash, Hasher};
    // only a stable name for a file, not a secret
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.to_string_lossy().to_lowercase().hash(&mut h);
    format!("{:016x}", h.finish())
}

fn registry(app: &AppHandle) -> Result<HashMap<String, String>, String> {
    let f = data_dir(app)?.join("recordings.json");
    Ok(fs::read_to_string(f).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default())
}

fn save_registry(app: &AppHandle, r: &HashMap<String, String>) -> Result<(), String> {
    let f = data_dir(app)?.join("recordings.json");
    let tmp = f.with_extension("tmp");
    fs::write(&tmp, serde_json::to_string(r).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

fn recording(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("unknown recording".into());
    }
    registry(app)?.get(id).map(PathBuf::from).ok_or_else(|| "unknown recording".into())
}

#[tauri::command]
pub fn vision_status(app: AppHandle, state: State<'_, Arc<VisionState>>, lcu: State<'_, Arc<LcuState>>) -> Value {
    let added = vision_install::folder(&app).filter(|d| d.join(PROGRAM).is_file());
    let version = added.as_deref().and_then(vision_install::version_in);
    json!({
        "installed": module(&app).is_some(),
        // downloaded by the app, so the app may also remove it
        "removable": added.is_some(),
        "outdated": version.is_some_and(|v| v != vision_install::VERSION),
        "busy": state.busy.load(Ordering::SeqCst),
        "gameRunning": game_running(&lcu),
    })
}

/// System dialog for one recording. `None` when the person closes it.
#[tauri::command]
pub async fn vision_pick(app: AppHandle, state: State<'_, Arc<VisionState>>) -> Result<Option<Picked>, String> {
    let dialog = app.dialog().file().add_filter("Video", EXTENSIONS);
    let picked = tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_file()).await.map_err(|e| e.to_string())?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
    if !EXTENSIONS.contains(&ext.as_str()) {
        return Err("unsupported".into());
    }
    let size_bytes = fs::metadata(&path).map_err(|e| e.to_string())?.len();
    let id = id_of(&path);
    let _guard = state.files.lock().map_err(|_| "lock")?;
    let mut r = registry(&app)?;
    r.insert(id.clone(), path.to_string_lossy().into_owned());
    save_registry(&app, &r)?;
    Ok(Some(Picked { id, file_name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(), size_bytes }))
}

/// Path of a file the window may show through the asset protocol. Only this one file is opened up.
#[tauri::command(async)]
pub fn vision_open(app: AppHandle, id: String) -> Result<Value, String> {
    let path = recording(&app, &id)?;
    let direct = matches!(path.extension().and_then(|e| e.to_str()).map(str::to_lowercase).as_deref(), Some("mp4" | "mov"));
    let copy = data_dir(&app)?.join("playable").join(format!("{id}.mp4"));
    let show = if direct { path.clone() } else { copy };
    if !show.is_file() {
        return Ok(json!({ "path": null, "exists": path.is_file() }));
    }
    app.asset_protocol_scope().allow_file(&show).map_err(|e| e.to_string())?;
    Ok(json!({ "path": show.to_string_lossy(), "exists": path.is_file() }))
}

#[tauri::command(async)]
pub fn vision_report(app: AppHandle, id: String, game_index: u32) -> Result<Value, String> {
    recording(&app, &id)?;
    let f = data_dir(&app)?.join("reports").join(format!("{id}-{game_index}.json"));
    match fs::metadata(&f) {
        Ok(m) if m.len() <= MAX_REPORT => serde_json::from_str(&fs::read_to_string(&f).map_err(|e| e.to_string())?).map_err(|e| e.to_string()),
        Ok(_) => Err("the report is too large".into()),
        Err(_) => Ok(Value::Null),
    }
}

/// Removes what RiftSense made for a recording. The recording itself is never touched.
#[tauri::command(async)]
pub fn vision_forget(app: AppHandle, state: State<'_, Arc<VisionState>>, id: String) -> Result<(), String> {
    recording(&app, &id)?;
    let d = data_dir(&app)?;
    let _guard = state.files.lock().map_err(|_| "lock")?;
    // reports, and what was read from the recording ("<id>-<game>...")
    for folder in ["reports", "jobs"] {
        if let Ok(files) = fs::read_dir(d.join(folder)) {
            for f in files.flatten() {
                if f.file_name().to_string_lossy().starts_with(&format!("{id}-")) {
                    let _ = fs::remove_file(f.path());
                }
            }
        }
    }
    let _ = fs::remove_file(d.join("playable").join(format!("{id}.mp4")));
    let _ = fs::remove_dir_all(d.join("thumbs").join(&id));
    let mut r = registry(&app)?;
    r.remove(&id);
    save_registry(&app, &r)
}

#[tauri::command]
pub fn vision_cancel(state: State<'_, Arc<VisionState>>) {
    cancel(&state);
}

fn cancel(state: &VisionState) {
    state.stop.store(true, Ordering::SeqCst);
    if let Ok(mut job) = state.job.lock() {
        // dropping the pipe also stops the job, even if this line does not arrive
        if let Some(mut stdin) = job.take() {
            let _ = stdin.write_all(b"cancel\n");
        }
    }
}

/// The request as the module gets it: the UI's options, without anything that names a file.
fn request(id: Option<&str>, path: Option<&Path>, data: &Path, command: &str, options: &Value) -> Value {
    let mut q: Map<String, Value> = options.as_object().cloned().unwrap_or_default();
    for k in ["path", "out", "data_dir", "id", "profile"] {
        q.remove(k);
    }
    q.insert("data_dir".into(), json!(data.to_string_lossy()));
    if let (Some(id), Some(path)) = (id, path) {
        q.insert("id".into(), json!(id));
        q.insert("path".into(), json!(path.to_string_lossy()));
        if matches!(command, "calibrate" | "analyze" | "diagnose") {
            q.insert("profile".into(), json!(format!("{id}-{}", q.get("game").and_then(Value::as_str).unwrap_or("game"))));
        }
        if command == "clip" {
            let start = q.get("start").and_then(Value::as_f64).unwrap_or(0.0).max(0.0) as u64;
            let name = path.file_stem().unwrap_or_default().to_string_lossy().chars().map(|c| if c.is_alphanumeric() || c == '-' { c } else { '_' }).take(60).collect::<String>();
            q.insert("out".into(), json!(data.join("clips").join(format!("{name}-{start:05}")).to_string_lossy()));
        }
    }
    Value::Object(q)
}

fn dataset_paths(app: &AppHandle, q: &mut Value) -> Result<(), String> {
    // recordings are named by id here too; export always goes to the module's own folder
    let Some(args) = q.get_mut("args").and_then(Value::as_object_mut) else { return Ok(()) };
    if let Some(id) = args.remove("recording").and_then(|v| v.as_str().map(str::to_owned)) {
        args.insert("video".into(), json!(recording(app, &id)?.to_string_lossy()));
    } else {
        args.remove("video");
    }
    if args.remove("out").is_some() || q.get("action").and_then(Value::as_str) == Some("export_yolo") {
        let out = data_dir(app)?.join("exports");
        if let Some(args) = q.get_mut("args").and_then(Value::as_object_mut) {
            args.insert("out".into(), json!(out.to_string_lossy()));
        }
    }
    Ok(())
}

fn start(program: &Path, first: &[String], command: &str, log: &Path) -> std::io::Result<Child> {
    let mut c = Command::new(program);
    c.args(first).arg(command).stdin(Stdio::piped()).stdout(Stdio::piped());
    c.stderr(fs::File::create(log).map(Stdio::from).unwrap_or_else(|_| Stdio::null()));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // no console window, and below everything else the person is doing
        c.creation_flags(0x0800_0000 | 0x0000_4000);
    }
    c.spawn()
}

pub struct Free(pub Arc<VisionState>);
impl Drop for Free {
    fn drop(&mut self) {
        if let Ok(mut j) = self.0.job.lock() {
            *j = None;
        }
        self.0.busy.store(false, Ordering::SeqCst);
    }
}

/// Runs one command and returns its result. Progress goes out as `vision-progress`.
#[tauri::command]
pub async fn vision_run(
    app: AppHandle,
    state: State<'_, Arc<VisionState>>,
    lcu: State<'_, Arc<LcuState>>,
    command: String,
    id: Option<String>,
    options: Value,
) -> Result<Value, String> {
    let long = COMMANDS.iter().find(|(c, _)| *c == command).map(|(_, l)| *l).ok_or("unknown command")?;
    let (program, first) = module(&app).ok_or(NOT_INSTALLED)?;
    let state = state.inner().clone();
    let lcu = lcu.inner().clone();
    if game_running(&lcu) {
        return Err(GAME_RUNNING.into());
    }
    let free = if long {
        if state.busy.swap(true, Ordering::SeqCst) {
            return Err(BUSY.into());
        }
        Some(Free(state.clone()))
    } else {
        None
    };
    let data = data_dir(&app)?;
    let path = id.as_deref().map(|i| recording(&app, i)).transpose()?;
    let mut q = request(id.as_deref(), path.as_deref(), &data, &command, &options);
    if command == "dataset" {
        dataset_paths(&app, &mut q)?;
    }
    if matches!(command.as_str(), "calibrate" | "diagnose" | "frame" | "thumbs") {
        for d in ["previews", "thumbs"] {
            app.asset_protocol_scope().allow_directory(data.join(d), true).map_err(|e| e.to_string())?;
        }
    }

    tauri::async_runtime::spawn_blocking(move || {
        let _free = free;
        let mut child = start(&program, &first, &command, &data.join("module.log")).map_err(|e| format!("start: {e}"))?;
        let mut stdin = child.stdin.take().ok_or("no stdin")?;
        let out = child.stdout.take().ok_or("no stdout")?;
        writeln!(stdin, "{q}").map_err(|e| e.to_string())?;
        // the pipe stays open while the job runs; closing it means "stop"
        let mut own = None;
        if long {
            *state.job.lock().map_err(|_| "lock")? = Some(stdin);
        } else {
            own = Some(stdin);
        }

        let done = Arc::new(AtomicBool::new(false));
        let by_game = Arc::new(AtomicBool::new(false));
        if long {
            let (done, by_game, state) = (done.clone(), by_game.clone(), state.clone());
            std::thread::spawn(move || {
                while !done.load(Ordering::SeqCst) {
                    if game_running(&lcu) {
                        by_game.store(true, Ordering::SeqCst);
                        cancel(&state);
                        return;
                    }
                    std::thread::sleep(Duration::from_secs(2));
                }
            });
        }

        let mut answer: Result<Value, String> = Err("internal: no answer".into());
        for line in BufReader::new(out).lines() {
            let Ok(line) = line else { break };
            let Ok(mut m) = serde_json::from_str::<Value>(&line) else { continue };
            match m.get("type").and_then(Value::as_str) {
                Some("progress") => {
                    let _ = app.emit_to("main", "vision-progress", json!({ "id": id, "command": command, "stage": m["stage"], "value": m["value"] }));
                }
                Some("result") => answer = Ok(m["data"].take()),
                Some("error") => answer = Err(format!("{}: {}", m["code"].as_str().unwrap_or("internal"), m["message"].as_str().unwrap_or_default())),
                _ => {}
            }
        }
        done.store(true, Ordering::SeqCst);
        drop(own);
        let _ = child.wait();
        if answer.is_err() && by_game.load(Ordering::SeqCst) {
            return Err(GAME_RUNNING.into());
        }
        answer
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Shows the saved clips in Explorer.
#[tauri::command(async)]
pub fn vision_show_clips(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let d = data_dir(&app)?.join("clips");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    app.opener().open_path(d.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ui_cannot_name_files() {
        let q = request(
            Some("0123456789abcdef"),
            Some(Path::new("/videos/Moj snimak.mkv")),
            Path::new("/data"),
            "clip",
            &json!({ "path": "/etc/passwd", "out": "/etc/x", "data_dir": "/", "id": "../x", "start": 65.5, "end": 70 }),
        );
        assert_eq!(q["path"], "/videos/Moj snimak.mkv");
        assert_eq!(q["data_dir"], "/data");
        assert_eq!(q["id"], "0123456789abcdef");
        assert_eq!(q["end"], 70);
        assert!(q["out"].as_str().unwrap().replace('\\', "/").ends_with("/data/clips/Moj_snimak-00065"));
        let none = request(None, None, Path::new("/data"), "info", &json!({ "path": "/x", "profile": "y" }));
        assert_eq!(none, json!({ "data_dir": "/data" }));
    }

    #[test]
    fn ids_are_ours() {
        let a = id_of(Path::new("C:\\Videos\\A.mp4"));
        assert!(valid_id(&a));
        assert_eq!(a, id_of(Path::new("c:\\videos\\a.mp4")));
        for bad in ["", "../../x", "0123456789abcdeg", "0123456789abcdef0"] {
            assert!(!valid_id(bad));
        }
    }

    #[test]
    fn no_work_during_a_game() {
        for p in ["GameStart", "InProgress", "Reconnect"] {
            assert!(is_game(p));
        }
        for p in ["None", "Lobby", "ChampSelect", "EndOfGame"] {
            assert!(!is_game(p));
        }
    }
}
