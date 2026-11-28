//! Crash protection, crash log and sleep/wake handling.
//!
//! * `install()`            : panic hook that writes every panic (thread, file:line, message, backtrace)
//!                            to `%APPDATA%\RiftSense\crash.log` before anything else happens.
//! * `supervise()`          : runs a background task and restarts it if it panics or returns, so a
//!                            bad payload from the League client can never stop the pollers for good.
//! * `spawn_resume_watch()` : notices that the PC slept (wall clock jumped) and bumps `resume_epoch()`
//!                            + emits `system:resumed`, so pollers drop stale connections and the UI
//!                            reconnects instead of piling up requests on dead sockets.
//! * `watch_webview()`      : if WebView2's renderer dies or hangs (common after sleep/GPU reset),
//!                            reload the page instead of leaving a white window.
//! * `log_frontend_error`   : command the React side uses to write its errors to the same file.
//!
//! Release builds use `panic = "unwind"` (Cargo.toml) so a panic in a background task only ends that
//! task (and the supervisor restarts it) instead of killing the whole app.

use std::{
    fs::{self, OpenOptions},
    future::Future,
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Emitter};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
/// A gap this large between two 5 s ticks means the machine was asleep / hibernated.
const RESUME_GAP: Duration = Duration::from_secs(30);
const RESUME_TICK: Duration = Duration::from_secs(5);

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
static LOG_LOCK: Mutex<()> = Mutex::new(());
static RESUME_EPOCH: AtomicU64 = AtomicU64::new(0);

// ------------------------------------------------------------------ log file

/// `%APPDATA%\RiftSense\crash.log` (temp dir as a fallback if APPDATA is missing).
pub fn log_path() -> PathBuf {
    LOG_PATH
        .get_or_init(|| {
            let base = std::env::var_os("APPDATA")
                .map(PathBuf::from)
                .unwrap_or_else(std::env::temp_dir);
            base.join("RiftSense").join("crash.log")
        })
        .clone()
}

/// UTC timestamp `YYYY-MM-DD HH:MM:SS` without extra crates.
fn timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // civil-from-days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!(
        "{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02} UTC",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Append one entry. Never panics and never fails loudly: logging must not become a crash itself.
pub fn log(kind: &str, message: &str) {
    let path = log_path();
    // A poisoned lock only means another thread panicked while logging; keep logging anyway.
    let _guard = LOG_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if fs::metadata(&path).map(|m| m.len() > MAX_LOG_BYTES).unwrap_or(false) {
        let _ = fs::rename(&path, path.with_file_name("crash.old.log"));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "[{}] [{kind}] {}", timestamp(), message.trim_end());
    }
    #[cfg(debug_assertions)]
    eprintln!("[{kind}] {message}");
}

// ------------------------------------------------------------------ panic hook

pub fn install() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("unnamed").to_string();
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown location".into());
        let payload = info.payload();
        let msg = payload
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| payload.downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "non-string panic payload".into());
        let bt = std::backtrace::Backtrace::force_capture();
        log(
            "rust-panic",
            &format!("thread '{name}' panicked at {location}: {msg}\nbacktrace:\n{bt}"),
        );
        previous(info);
    }));
    log("start", &format!("RiftSense {} started", env!("CARGO_PKG_VERSION")));
}

// ------------------------------------------------------------------ supervisor

/// Run `make()` as a background task forever: if it panics or returns, log it and start a fresh one
/// (2 s, then up to 60 s between restarts so a task that keeps failing cannot spin the CPU).
pub fn supervise<F, Fut>(name: &'static str, mut make: F)
where
    F: FnMut() -> Fut + Send + 'static,
    Fut: Future<Output = ()> + Send + 'static,
{
    tauri::async_runtime::spawn(async move {
        let mut delay = Duration::from_secs(2);
        loop {
            let started = SystemTime::now();
            match tauri::async_runtime::spawn(make()).await {
                Ok(()) => log("task", &format!("{name} stopped, restarting")),
                Err(e) => log("task-panic", &format!("{name} crashed ({e}), restarting")),
            }
            // A task that ran fine for a while gets the short delay again.
            if started.elapsed().map(|d| d > Duration::from_secs(120)).unwrap_or(false) {
                delay = Duration::from_secs(2);
            }
            tokio::time::sleep(delay).await;
            delay = (delay * 2).min(Duration::from_secs(60));
        }
    });
}

// ------------------------------------------------------------------ sleep / wake

/// Bumped every time the machine wakes up. Pollers compare it with the value they saw last.
pub fn resume_epoch() -> u64 {
    RESUME_EPOCH.load(Ordering::Relaxed)
}

pub fn spawn_resume_watch(app: AppHandle) {
    supervise("resume-watch", move || {
        let app = app.clone();
        async move {
            let mut last = SystemTime::now();
            loop {
                tokio::time::sleep(RESUME_TICK).await;
                let now = SystemTime::now();
                // Wall clock keeps running while the PC sleeps; the sleep above does not.
                let gap = now.duration_since(last).unwrap_or(Duration::ZERO);
                last = now;
                if gap >= RESUME_GAP {
                    RESUME_EPOCH.fetch_add(1, Ordering::Relaxed);
                    let slept = gap.as_secs();
                    log("resume", &format!("system woke up after ~{slept} s, resetting connections"));
                    let _ = app.emit("system:resumed", serde_json::json!({ "sleptSec": slept }));
                }
            }
        }
    });
}

// ------------------------------------------------------------------ frontend errors

static FRONT_BUDGET: Mutex<(u64, u32)> = Mutex::new((0, 0));

fn clip(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &s[..end])
}

/// Written by `src/lib/crashLog.ts`. At most 30 entries per minute, so a render loop can't flood the disk.
#[tauri::command]
pub fn log_frontend_error(window: tauri::Window, kind: String, message: String, stack: Option<String>) {
    let minute = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() / 60)
        .unwrap_or(0);
    {
        let mut b = FRONT_BUDGET.lock().unwrap_or_else(|p| p.into_inner());
        if b.0 != minute {
            *b = (minute, 0);
        }
        b.1 += 1;
        if b.1 > 30 {
            return;
        }
    }
    let mut text = format!("window '{}': {}", window.label(), clip(&message, 2_000));
    if let Some(st) = stack.filter(|s| !s.trim().is_empty()) {
        text.push('\n');
        text.push_str(&clip(&st, 6_000));
    }
    log(&format!("js-{}", clip(&kind, 40)), &text);
}

/// Where the log lives (shown in a hint / for support).
#[tauri::command]
pub fn crash_log_path() -> String {
    log_path().display().to_string()
}

// ------------------------------------------------------------------ WebView2 renderer watchdog

#[cfg(windows)]
pub fn watch_webview(window: &tauri::WebviewWindow) {
    let label = window.label().to_string();
    let result = window.with_webview(move |wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
        };
        use webview2_com::ProcessFailedEventHandler;

        let core = match wv.controller().CoreWebView2() {
            Ok(c) => c,
            Err(e) => {
                log("webview", &format!("'{label}': no CoreWebView2 ({e})"));
                return;
            }
        };
        let lbl = label.clone();
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(args) = args {
                let _ = args.ProcessFailedKind(&mut kind);
            }
            log("webview-crash", &format!("'{lbl}': WebView2 process failed (kind {})", kind.0));
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE
            {
                if let Some(s) = sender {
                    let _ = s.Reload();
                }
            } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                log("webview-crash", &format!("'{lbl}': browser process exited, page cannot be reloaded"));
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = core.add_ProcessFailed(&handler, &mut token) {
            log("webview", &format!("'{label}': could not watch the renderer ({e})"));
        }
    });
    if let Err(e) = result {
        log("webview", &format!("with_webview failed: {e}"));
    }
}

#[cfg(not(windows))]
pub fn watch_webview(_window: &tauri::WebviewWindow) {}

#[cfg(test)]
mod tests {
    #[test]
    fn timestamp_shape() {
        let t = super::timestamp();
        assert_eq!(t.len(), 23, "{t}");
        assert!(t.starts_with("20"));
    }

    #[test]
    fn clip_is_char_safe() {
        let s = "ččččč";
        let c = super::clip(s, 3);
        assert!(c.ends_with('…'));
    }
}
