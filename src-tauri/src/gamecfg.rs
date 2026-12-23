//! Per-game window mode: detect it, and switch the game to Borderless (Blitz / Porofessor style).
//!
//! Overlays (a transparent topmost window) can't draw over EXCLUSIVE fullscreen. Borderless looks
//! the same (full screen, no frame) but lets them draw. Each supported game describes where its
//! config lives and how its window mode is stored; adding a game = one more `GameDef`.
//!
//! League of Legends (and TFT, same client and config):
//! * `<install>\Config\game.cfg`, `[General] WindowMode=` 0 fullscreen, 1 windowed, 2 borderless
//! * `<install>\Config\PersistedSettings.json` holds the same value; the client re-writes game.cfg
//!   from it, so both are updated.
//! Both files are backed up next to themselves before every change: `*.riftsense-backup` keeps the
//! very first original (never overwritten), `*.riftsense-last` the version just before this change.
//! A read-only config (players lock it on purpose) is written and then set read-only again.
//!
//! v2.1.1: the config is only changed while neither the League client nor the game runs (the
//! client re-writes game.cfg from its own copy, and a running game ignores the file). Otherwise
//! the change is refused with `LEAGUE_RUNNING`, so the app can say "close League first".
//!
//! Install folder, most reliable first: running client / game (`--install-directory=`, exe path),
//! `LCU_LOCKFILE`, the Riot Client's product settings (ProgramData), the Windows uninstall entry
//! (registry), then the default paths on drives C-F.

use std::{
    ffi::OsStr,
    path::{Path, PathBuf},
};

use serde::Serialize;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowModeInfo {
    pub game: String,
    /// "fullscreen" | "windowed" | "borderless" | "unknown"
    pub mode: String,
    /// The config file that was read (None when the game's install was not found).
    pub config_path: Option<String>,
    /// The game is running right now: a change only applies from the next start.
    pub game_running: bool,
    /// The League client or the game is running: the config can't be changed now.
    pub client_running: bool,
}

/// Error text of `game_set_borderless` while League (client or game) runs.
pub const LEAGUE_RUNNING: &str = "LEAGUE_RUNNING";

struct GameDef {
    ids: &'static [&'static str],
    /// Running processes that tell us the install folder / that the game is running.
    client_exes: &'static [&'static str],
    game_exe: &'static str,
    /// Config file relative to the install folder.
    cfg_rel: &'static str,
    default_dirs: &'static [&'static str],
    /// `ProgramData\Riot Games\Metadata\<id>\<id>.product_settings.yaml` (Riot Client).
    riot_product: &'static str,
}

const GAMES: &[GameDef] = &[GameDef {
    ids: &["lol", "tft"],
    client_exes: &["LeagueClientUx.exe", "LeagueClient.exe"],
    game_exe: "League of Legends.exe",
    cfg_rel: r"Config\game.cfg",
    default_dirs: &[
        r"Riot Games\League of Legends",
        r"Program Files\Riot Games\League of Legends",
        r"Program Files (x86)\Riot Games\League of Legends",
    ],
    riot_product: "league_of_legends.live",
}];

fn def(game: &str) -> Result<&'static GameDef, String> {
    GAMES
        .iter()
        .find(|g| g.ids.contains(&game))
        .ok_or_else(|| format!("Unsupported game: {game}"))
}

fn processes() -> System {
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::default()
            .with_cmd(UpdateKind::OnlyIfNotSet)
            .with_exe(UpdateKind::OnlyIfNotSet),
    );
    sys
}

/// Install folders, most reliable first: the running client's `--install-directory=`, the folder
/// above a running exe that has the config, then the default paths on drives C-F.
fn install_dirs(g: &GameDef, sys: &System) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for name in g.client_exes.iter().chain(std::iter::once(&g.game_exe)) {
        for p in sys.processes_by_exact_name(OsStr::new(name)) {
            for arg in p.cmd() {
                let arg = arg.to_string_lossy();
                if let Some(d) = arg.trim_matches('"').strip_prefix("--install-directory=") {
                    dirs.push(PathBuf::from(d.trim_matches('"')));
                }
            }
            let mut cur = p.exe().and_then(Path::parent);
            while let Some(d) = cur {
                if d.join(g.cfg_rel).exists() {
                    dirs.push(d.to_path_buf());
                    break;
                }
                cur = d.parent();
            }
        }
    }
    // Escape hatch shared with the LCU connector: the full lockfile path of a custom install.
    if let Ok(lock) = std::env::var("LCU_LOCKFILE") {
        if let Some(d) = Path::new(&lock).parent() {
            dirs.push(d.to_path_buf());
        }
    }
    dirs.extend(riot_product_dir(g.riot_product));
    dirs.extend(registry_install_dir(g.riot_product));
    for drive in ['C', 'D', 'E', 'F'] {
        for base in g.default_dirs {
            dirs.push(PathBuf::from(format!(r"{drive}:\{base}")));
        }
    }
    dirs
}

/// `product_install_full_path: "C:/Riot Games/League of Legends"` from the Riot Client's settings.
pub fn parse_product_install_path(yaml: &str) -> Option<PathBuf> {
    yaml.lines().find_map(|l| {
        let v = l.trim().strip_prefix("product_install_full_path:")?.trim().trim_matches(|c| c == '"' || c == '\'');
        (!v.is_empty()).then(|| PathBuf::from(v.replace('/', "\\")))
    })
}

fn riot_product_dir(product: &str) -> Option<PathBuf> {
    let base = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".into());
    let file = Path::new(&base).join(r"Riot Games\Metadata").join(product).join(format!("{product}.product_settings.yaml"));
    parse_product_install_path(&std::fs::read_to_string(file).ok()?)
}

/// `InstallLocation` of the uninstall entry the Riot Client writes (`Riot Game <product>`).
#[cfg(windows)]
fn registry_install_dir(product: &str) -> Option<PathBuf> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    for hive in ["HKCU", "HKLM"] {
        let key = format!(r"{hive}\Software\Microsoft\Windows\CurrentVersion\Uninstall\Riot Game {product}");
        let Ok(out) = std::process::Command::new("reg")
            .args(["query", &key, "/v", "InstallLocation"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            continue;
        };
        let text = String::from_utf8_lossy(&out.stdout);
        if let Some(p) = parse_reg_install_location(&text) {
            return Some(p);
        }
    }
    None
}

#[cfg(not(windows))]
fn registry_install_dir(_product: &str) -> Option<PathBuf> {
    None
}

/// Value of `InstallLocation    REG_SZ    C:\Riot Games\League of Legends` in `reg query` output.
#[cfg_attr(not(windows), allow(dead_code))] // only the Windows build reads the registry; the test runs everywhere
pub fn parse_reg_install_location(out: &str) -> Option<PathBuf> {
    out.lines().find_map(|l| {
        let (_, rest) = l.trim().split_once("InstallLocation")?;
        let v = rest.trim().strip_prefix("REG_SZ")?.trim();
        (!v.is_empty()).then(|| PathBuf::from(v))
    })
}

fn find_cfg(g: &GameDef, sys: &System) -> Option<PathBuf> {
    install_dirs(g, sys).into_iter().map(|d| d.join(g.cfg_rel)).find(|p| p.is_file())
}

fn running(g: &GameDef, sys: &System) -> bool {
    sys.processes_by_exact_name(OsStr::new(g.game_exe)).next().is_some()
}

/// League client or game running (either one may re-write or ignore the config).
fn client_running(g: &GameDef, sys: &System) -> bool {
    running(g, sys) || g.client_exes.iter().any(|n| sys.processes_by_exact_name(OsStr::new(n)).next().is_some())
}

pub fn parse_window_mode(cfg: &str) -> Option<u8> {
    let mut in_general = false;
    let mut mode = None;
    for line in cfg.lines() {
        let l = line.trim();
        if l.starts_with('[') {
            in_general = l.eq_ignore_ascii_case("[General]");
        } else if in_general {
            if let Some(v) = l.strip_prefix("WindowMode=") {
                mode = v.trim().parse::<u8>().ok();
            }
        }
    }
    mode
}

/// game.cfg text with `[General] WindowMode=2` (added when missing). Line endings are kept.
pub fn with_borderless(cfg: &str) -> String {
    let nl = if cfg.contains("\r\n") { "\r\n" } else { "\n" };
    let mut out: Vec<String> = Vec::new();
    let mut in_general = false;
    let mut saw_general = false;
    let mut done = false;
    for line in cfg.lines() {
        let l = line.trim();
        if l.starts_with('[') {
            if in_general && !done {
                out.push("WindowMode=2".into());
                done = true;
            }
            in_general = l.eq_ignore_ascii_case("[General]");
            saw_general |= in_general;
        } else if in_general && l.starts_with("WindowMode=") {
            if !done {
                out.push("WindowMode=2".into());
                done = true;
            }
            continue;
        }
        out.push(line.to_string());
    }
    if in_general && !done {
        out.push("WindowMode=2".into());
        done = true;
    }
    if !saw_general && !done {
        out.insert(0, "WindowMode=2".into());
        out.insert(0, "[General]".into());
    }
    let mut s = out.join(nl);
    s.push_str(nl);
    s
}

/// PersistedSettings.json with General/WindowMode = "2". None when the file has no such setting.
pub fn persisted_with_borderless(json: &str) -> Option<String> {
    let mut v: serde_json::Value = serde_json::from_str(json).ok()?;
    let mut changed = false;
    for file in v.get_mut("files")?.as_array_mut()? {
        let is_game_cfg = file.get("name").and_then(|n| n.as_str()).map(|n| n.eq_ignore_ascii_case("game.cfg")).unwrap_or(false);
        if !is_game_cfg {
            continue;
        }
        for sec in file.get_mut("sections").and_then(|s| s.as_array_mut()).into_iter().flatten() {
            if sec.get("name").and_then(|n| n.as_str()) != Some("General") {
                continue;
            }
            for set in sec.get_mut("settings").and_then(|s| s.as_array_mut()).into_iter().flatten() {
                if set.get("name").and_then(|n| n.as_str()) == Some("WindowMode") {
                    set["value"] = serde_json::Value::String("2".into());
                    changed = true;
                }
            }
        }
    }
    if changed {
        serde_json::to_string_pretty(&v).ok()
    } else {
        None
    }
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    path.with_file_name(name)
}

/// Backs `path` up before a change: the very first original once, and the current version always.
fn backup(path: &Path) -> Result<(), String> {
    let first = sibling(path, ".riftsense-backup");
    if !first.exists() {
        std::fs::copy(path, &first).map_err(|e| format!("Could not back up {}: {e}", path.display()))?;
    }
    let last = sibling(path, ".riftsense-last");
    if last.exists() {
        clear_readonly(&last);
    }
    std::fs::copy(path, &last).map_err(|e| format!("Could not back up {}: {e}", path.display()))?;
    Ok(())
}

fn clear_readonly(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else { return false };
    let mut perms = meta.permissions();
    if !perms.readonly() {
        return false;
    }
    #[allow(clippy::permissions_set_readonly_false)]
    perms.set_readonly(false);
    std::fs::set_permissions(path, perms).is_ok()
}

/// Writes `text`, also when the file is read-only (it is set read-only again afterwards).
pub fn write_config(path: &Path, text: &str) -> Result<(), String> {
    let was_readonly = clear_readonly(path);
    let res = std::fs::write(path, text).map_err(|e| format!("Could not write {}: {e}", path.display()));
    if was_readonly {
        if let Ok(meta) = std::fs::metadata(path) {
            let mut perms = meta.permissions();
            perms.set_readonly(true);
            let _ = std::fs::set_permissions(path, perms);
        }
    }
    res
}

fn mode_name(m: Option<u8>) -> &'static str {
    match m {
        Some(0) => "fullscreen",
        Some(1) => "windowed",
        Some(2) => "borderless",
        _ => "unknown",
    }
}

fn read_mode(game: &str) -> Result<WindowModeInfo, String> {
    let g = def(game)?;
    let sys = processes();
    let game_running = running(g, &sys);
    let client_running = client_running(g, &sys);
    Ok(match find_cfg(g, &sys) {
        Some(path) => {
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            WindowModeInfo {
                game: game.into(),
                mode: mode_name(parse_window_mode(&text)).into(),
                config_path: Some(path.display().to_string()),
                game_running,
                client_running,
            }
        }
        None => WindowModeInfo { game: game.into(), mode: "unknown".into(), config_path: None, game_running, client_running },
    })
}

fn set_borderless(game: &str) -> Result<WindowModeInfo, String> {
    let g = def(game)?;
    let sys = processes();
    if client_running(g, &sys) {
        return Err(LEAGUE_RUNNING.into());
    }
    let path = find_cfg(g, &sys).ok_or("League of Legends install folder not found (Config\\game.cfg).")?;
    set_borderless_at(&path)?;
    read_mode(game)
}

/// Sets `Config\game.cfg` (and PersistedSettings.json next to it) to Borderless, with backups.
pub fn set_borderless_at(path: &Path) -> Result<(), String> {
    let path = path.to_path_buf();
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Could not read {}: {e}", path.display()))?;
    if parse_window_mode(&text) != Some(2) {
        backup(&path)?;
        write_config(&path, &with_borderless(&text))?;
    }
    // The client re-creates game.cfg from PersistedSettings.json: keep both in sync.
    let persisted = path.with_file_name("PersistedSettings.json");
    if let Ok(json) = std::fs::read_to_string(&persisted) {
        if let Some(next) = persisted_with_borderless(&json) {
            if next.trim() != json.trim() {
                backup(&persisted)?;
                write_config(&persisted, &next)?;
            }
        }
    }
    Ok(())
}

// ------------------------------------------------------------------ HUD layout (read only)

/// What the in-game HUD looks like, from `game.cfg` (read only, never written).
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HudConfig {
    /// `[HUD] GlobalScale` as League's 0-100 "HUD Scale" slider value.
    pub hud_scale: Option<f64>,
    /// `[HUD] MinimapScale` as stored (League's 0-100 slider is saved as 0-3).
    pub minimap_scale: Option<f64>,
    /// `[General] Width / Height`: the game's resolution.
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub config_path: Option<String>,
}

fn section_value(cfg: &str, section: &str, key: &str) -> Option<String> {
    let mut inside = false;
    let mut out = None;
    for line in cfg.lines() {
        let l = line.trim();
        if l.starts_with('[') {
            inside = l.trim_matches(|c| c == '[' || c == ']').eq_ignore_ascii_case(section);
        } else if inside {
            if let Some((k, v)) = l.split_once('=') {
                if k.trim().eq_ignore_ascii_case(key) {
                    out = Some(v.trim().to_string());
                }
            }
        }
    }
    out
}

pub fn parse_hud(cfg: &str) -> HudConfig {
    let f = |sec: &str, k: &str| section_value(cfg, sec, k).and_then(|v| v.parse::<f64>().ok());
    HudConfig {
        hud_scale: f("HUD", "GlobalScale").map(|v| (v.clamp(0.0, 1.0) * 100.0).round()),
        minimap_scale: f("HUD", "MinimapScale"),
        width: f("General", "Width").filter(|v| *v > 0.0).map(|v| v as u32),
        height: f("General", "Height").filter(|v| *v > 0.0).map(|v| v as u32),
        config_path: None,
    }
}

fn read_hud(game: &str) -> Result<HudConfig, String> {
    let g = def(game)?;
    let sys = processes();
    let Some(path) = find_cfg(g, &sys) else { return Ok(HudConfig::default()) };
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    Ok(HudConfig { config_path: Some(path.display().to_string()), ..parse_hud(&text) })
}

// ------------------------------------------------------------------ commands

/// HUD Scale / Minimap Scale / resolution from `Config\game.cfg` (Skill Level-Up position).
#[tauri::command]
pub async fn game_hud_config(game: String) -> Result<HudConfig, String> {
    tauri::async_runtime::spawn_blocking(move || read_hud(&game)).await.map_err(|e| e.to_string())?
}

/// Current window mode of `game` ("lol", "tft").
#[tauri::command]
pub async fn game_window_mode(game: String) -> Result<WindowModeInfo, String> {
    tauri::async_runtime::spawn_blocking(move || read_mode(&game)).await.map_err(|e| e.to_string())?
}

/// Switch `game` to Borderless (backs the config up first). Applies from the next game start.
#[tauri::command]
pub async fn game_set_borderless(game: String) -> Result<WindowModeInfo, String> {
    tauri::async_runtime::spawn_blocking(move || set_borderless(&game)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_hud_scale() {
        let h = parse_hud("[General]\r\nWidth=2560\r\nHeight=1440\r\n[HUD]\r\nGlobalScale=0.4300\r\nMinimapScale=1.5000\r\n");
        assert_eq!(h.hud_scale, Some(43.0));
        assert_eq!(h.minimap_scale, Some(1.5));
        assert_eq!((h.width, h.height), (Some(2560), Some(1440)));
        assert_eq!(parse_hud("[General]\nWindowMode=2\n").hud_scale, None);
    }

    #[test]
    fn reads_window_mode_from_general_only() {
        assert_eq!(parse_window_mode("[General]\r\nGameMouseSpeed=9\r\nWindowMode=2\r\n[HUD]\r\nWindowMode=0\r\n"), Some(2));
        assert_eq!(parse_window_mode("[General]\nWindowMode=0\n"), Some(0));
        assert_eq!(parse_window_mode("[HUD]\nWindowMode=1\n"), None);
    }

    #[test]
    fn sets_borderless_in_place_and_keeps_crlf() {
        let out = with_borderless("[General]\r\nWindowMode=0\r\nHeight=1080\r\n[HUD]\r\nScale=1\r\n");
        assert_eq!(out, "[General]\r\nWindowMode=2\r\nHeight=1080\r\n[HUD]\r\nScale=1\r\n");
        assert_eq!(parse_window_mode(&with_borderless("[General]\nHeight=1080\n[HUD]\nX=1\n")), Some(2));
        assert_eq!(parse_window_mode(&with_borderless("[HUD]\nX=1\n")), Some(2));
    }

    #[test]
    fn finds_install_path_from_riot_settings_and_registry() {
        let y = "auto_patching_enabled_by_player: true\nproduct_install_full_path: \"C:/Riot Games/League of Legends\"\nproduct_install_root: \"C:/Riot Games\"\n";
        assert_eq!(parse_product_install_path(y), Some(PathBuf::from(r"C:\Riot Games\League of Legends")));
        assert_eq!(parse_product_install_path("x: 1\n"), None);
        let reg = "\r\nHKEY_CURRENT_USER\\Software\\...\\Riot Game league_of_legends.live\r\n    InstallLocation    REG_SZ    D:\\Games\\League of Legends\r\n";
        assert_eq!(parse_reg_install_location(reg), Some(PathBuf::from(r"D:\Games\League of Legends")));
        assert_eq!(parse_reg_install_location("ERROR: not found"), None);
    }

    #[test]
    fn writes_read_only_config_with_backups() {
        let dir = std::env::temp_dir().join(format!("riftsense-gamecfg-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let cfg = dir.join("game.cfg");
        std::fs::write(&cfg, "[General]\r\nWindowMode=0\r\n").unwrap();
        let mut p = std::fs::metadata(&cfg).unwrap().permissions();
        p.set_readonly(true);
        std::fs::set_permissions(&cfg, p).unwrap();

        set_borderless_at(&cfg).unwrap();
        assert_eq!(parse_window_mode(&std::fs::read_to_string(&cfg).unwrap()), Some(2));
        assert!(std::fs::metadata(&cfg).unwrap().permissions().readonly(), "read-only flag is restored");
        assert_eq!(std::fs::read_to_string(dir.join("game.cfg.riftsense-backup")).unwrap(), "[General]\r\nWindowMode=0\r\n");
        assert_eq!(std::fs::read_to_string(dir.join("game.cfg.riftsense-last")).unwrap(), "[General]\r\nWindowMode=0\r\n");

        clear_readonly(&cfg);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn updates_persisted_settings() {
        let j = r#"{"files":[{"name":"Game.cfg","sections":[{"name":"General","settings":[{"name":"WindowMode","value":"0"}]}]}]}"#;
        let out = persisted_with_borderless(j).unwrap();
        assert!(out.contains(r#""value": "2""#));
        assert!(persisted_with_borderless(r#"{"files":[]}"#).is_none());
    }
}
