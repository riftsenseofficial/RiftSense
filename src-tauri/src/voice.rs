//! Voice coach: the push-to-talk shortcut, the microphone permission of the main window, and an optional
//! speech program on this computer.
//!
//! The shortcut only tells the main window "down" and "up". Nothing is recorded here, and no key is ever
//! sent to a game. The local speech calls accept loopback addresses only, so a recording cannot leave the
//! computer this way: no proxy, no redirects.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, OnceLock,
};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::overlay::{OverlayState, RESERVED_HOTKEYS};

/// Shared with the in-game overlay, which listens to it on its own (lib.rs keeps it registered).
const SHARED: &str = "Alt+V";
const MAX_CLIP: usize = 4 * 1024 * 1024;
const MAX_SOUND: usize = 8 * 1024 * 1024;

#[derive(Default)]
pub struct VoiceState {
    hotkey: Mutex<Option<Shortcut>>,
}

fn is_shared(s: &Shortcut) -> bool {
    SHARED.parse::<Shortcut>().is_ok_and(|x| x.id() == s.id())
}

/// Tells the main window about the voice shortcut. Returns true when `shortcut` is ours.
pub fn handle_hotkey(app: &AppHandle, shortcut: &Shortcut, down: bool) -> bool {
    let ours = app.state::<VoiceState>().hotkey.lock().is_ok_and(|h| h.as_ref().is_some_and(|x| x.id() == shortcut.id()));
    if ours {
        let _ = app.emit_to("main", "voice-ptt", serde_json::json!({ "down": down }));
    }
    ours
}

/// `accelerator: null` switches the shortcut off. Errors: "invalid", "reserved", "taken".
#[tauri::command]
pub async fn voice_set_hotkey(app: AppHandle, state: State<'_, VoiceState>, accelerator: Option<String>) -> Result<(), String> {
    let next = match accelerator.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        Some(a) => Some(a.parse::<Shortcut>().map_err(|_| "invalid".to_string())?),
        None => None,
    };
    let mut now = state.hotkey.lock().map_err(|e| e.to_string())?;
    if now.as_ref().map(Shortcut::id) == next.as_ref().map(Shortcut::id) {
        return Ok(());
    }
    let gs = app.global_shortcut();
    if let Some(n) = &next {
        if !is_shared(n) {
            let module = app.state::<OverlayState>().has_hotkey(n.id());
            if module || RESERVED_HOTKEYS.iter().filter_map(|r| r.parse::<Shortcut>().ok()).any(|r| r.id() == n.id()) {
                return Err("reserved".into());
            }
            gs.register(*n).map_err(|_| "taken".to_string())?;
        }
    }
    if let Some(old) = now.take().filter(|o| !is_shared(o)) {
        let _ = gs.unregister(old);
    }
    *now = next;
    Ok(())
}

/// Whether the player agreed to the microphone in the voice settings.
static CONSENT: AtomicBool = AtomicBool::new(false);
pub fn consent() -> bool {
    CONSENT.load(Ordering::Relaxed)
}

/// After the player agreed in the app, WebView2 does not ask a second time. Without the agreement its own
/// question stays.
#[tauri::command]
pub async fn voice_set_consent(app: AppHandle, on: bool) -> Result<(), String> {
    static HOOKED: AtomicBool = AtomicBool::new(false);
    CONSENT.store(on, Ordering::Relaxed);
    if on && !HOOKED.swap(true, Ordering::Relaxed) {
        let main = app.get_webview_window("main").ok_or("no window")?;
        crate::mic::allow_microphone_if(&main, consent);
    }
    Ok(())
}

// ------------------------------------------------------------------ local speech program

/// Only this computer: http(s) to 127.0.0.1, ::1 or localhost, without a name and password in the address.
fn local_url(raw: &str) -> Result<reqwest::Url, String> {
    let u = reqwest::Url::parse(raw.trim()).map_err(|_| "local_url")?;
    let host = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if host && matches!(u.scheme(), "http" | "https") && u.username().is_empty() && u.password().is_none() {
        Ok(u)
    } else {
        Err("local_url".into())
    }
}

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let c = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        // "localhost" must not be looked up anywhere: a changed hosts file cannot send a recording away.
        .resolve("localhost", std::net::SocketAddr::from(([127, 0, 0, 1], 0)))
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| "local_failed".to_string())?;
    Ok(CLIENT.get_or_init(|| c))
}

/// Reads at most `max` bytes of an answer.
async fn body(mut r: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    if !r.status().is_success() {
        return Err("local_failed".into());
    }
    let mut out = Vec::new();
    while let Some(part) = r.chunk().await.map_err(|_| "local_failed")? {
        if out.len() + part.len() > max {
            return Err("local_failed".into());
        }
        out.extend_from_slice(&part);
    }
    Ok(out)
}

/// A form value from the settings: no line breaks or quotes that could start another field.
fn plain(v: &str) -> String {
    v.chars().filter(|c| !c.is_control() && *c != '"').take(120).collect()
}

/// The form of OpenAI-compatible servers (whisper.cpp, faster-whisper, LocalAI): file, model, language.
fn form(boundary: &str, wav: &[u8], model: &str, lang: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(wav.len() + 600);
    for (name, value) in [("model", plain(model)), ("language", plain(lang)), ("response_format", "json".into())] {
        if !value.is_empty() {
            out.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
        }
    }
    out.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"question.wav\"\r\nContent-Type: audio/wav\r\n\r\n").as_bytes());
    out.extend_from_slice(wav);
    out.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    out
}

/// The recording is the raw body of the call; address, model and language come as headers.
#[tauri::command]
pub async fn voice_local_transcribe(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let (url, model, lang) = (local_url(&head("x-url"))?, head("x-model"), if head("x-lang") == "en" { "en" } else { "sr" });
    let tauri::ipc::InvokeBody::Raw(wav) = request.body() else { return Err("failed".into()) };
    if wav.len() > MAX_CLIP || !wav.starts_with(b"RIFF") {
        return Err("too_long".into());
    }
    // The boundary must not be a part of the sound.
    let mut boundary = String::from("riftsense-voice-0");
    while wav.windows(boundary.len()).any(|w| w == boundary.as_bytes()) {
        boundary.push('x');
    }
    let sent = client()?
        .post(url)
        .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
        .body(form(&boundary, wav, &model, lang));
    let out = body(sent.send().await.map_err(|_| "local_failed")?, 256 * 1024).await?;
    let text = serde_json::from_slice::<serde_json::Value>(&out).ok().and_then(|v| v.get("text")?.as_str().map(str::to_string));
    Ok(text.ok_or("local_failed")?.chars().take(600).collect())
}

#[tauri::command]
pub async fn voice_local_speak(url: String, model: String, voice: String, text: String) -> Result<tauri::ipc::Response, String> {
    let url = local_url(&url)?;
    let text: String = text.chars().take(600).collect();
    let sent = client()?.post(url).json(&serde_json::json!({ "model": model, "voice": voice, "input": text, "response_format": "wav" }));
    let out = body(sent.send().await.map_err(|_| "local_failed")?, MAX_SOUND).await?;
    if out.is_empty() {
        return Err("local_failed".into());
    }
    Ok(tauri::ipc::Response::new(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_speech_stays_on_this_computer() {
        for ok in ["http://127.0.0.1:8080/v1/audio/transcriptions", "http://localhost:8000/", "http://[::1]:9/x", " https://localhost/ "] {
            assert!(local_url(ok).is_ok(), "{ok}");
        }
        for bad in ["http://192.168.1.4:8080/", "https://example.com/", "http://127.0.0.1.example.com/", "http://127.0.0.1@example.com/", "http://user:pw@127.0.0.1/", "file:///etc/passwd", "ftp://localhost/", "", "localhost:8080"] {
            assert_eq!(local_url(bad).err().as_deref(), Some("local_url"), "{bad}");
        }
    }

    #[test]
    fn a_setting_cannot_add_a_form_field() {
        let f = String::from_utf8(form("B", b"RIFFx", "m\r\n--B\r\nevil\"", "sr")).unwrap();
        assert_eq!(f.matches("\r\n--B").count(), 4, "{f}");
        assert!(f.contains("name=\"language\"\r\n\r\nsr\r\n") && f.ends_with("RIFFx\r\n--B--\r\n"));
    }

    #[test]
    fn the_default_shortcut_is_shared_with_the_overlay() {
        assert!(is_shared(&"Alt+V".parse().unwrap()));
        assert!(!is_shared(&"Alt+Shift+V".parse().unwrap()));
        assert!(RESERVED_HOTKEYS.contains(&SHARED));
    }

    #[test]
    fn a_recording_goes_only_as_a_form_and_the_text_comes_back() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://localhost:{}/v1/audio/transcriptions", server.local_addr().unwrap().port());
        let seen = std::thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let mut got = Vec::new();
            let mut buf = [0u8; 4096];
            while !got.windows(7).any(|w| w == b"--B--\r\n") {
                let n = s.read(&mut buf).unwrap();
                got.extend_from_slice(&buf[..n]);
            }
            s.write_all(b"HTTP/1.1 302 Found\r\nLocation: http://example.com/\r\nContent-Length: 0\r\n\r\n").unwrap();
            got
        });
        let out = tauri::async_runtime::block_on(async {
            let r = client().unwrap().post(local_url(&url).unwrap()).body(form("B", b"RIFF", "", "en")).send().await.unwrap();
            body(r, 100).await
        });
        assert_eq!(out.unwrap_err(), "local_failed", "a redirect is not followed");
        assert!(String::from_utf8_lossy(&seen.join().unwrap()).contains("question.wav"));
    }
}
