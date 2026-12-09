//! Voice Alerts / Voice Coach speech (v2.3.3): the MP3 of one line from the RiftSense server
//! (POST /api/v1/tts, Microsoft neural voices: hr-HR-SreckoNeural for SR, en-US-AndrewNeural for EN).
//!
//! The request is made here, in Rust, so the WebView's CORS / CSP rules never get in the way. The
//! bytes go back to the frontend as a raw IPC response (an ArrayBuffer), where they become a Blob URL.
//! Errors come back as short codes the settings screen turns into a clear message:
//!   "timeout"        no answer in 25 s (the free Render server sleeps and needs ~30 s to wake up)
//!   "offline"        the server can't be reached (no internet, DNS, TLS)
//!   "http_<status>"  the server answered with an error (404 = old server, 429 = too many, 503 = Microsoft)
//!   "empty"          the server sent no audio

use std::sync::OnceLock;
use std::time::Duration;

/// The production RiftSense API (the same default the frontend uses for release builds).
const PRODUCTION_API: &str = "https://riftsense-api.onrender.com";
const TIMEOUT: Duration = Duration::from_secs(25);
const MAX_TEXT_CHARS: usize = 300;

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let c = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .connect_timeout(TIMEOUT)
        .user_agent(concat!("RiftSense/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("offline: {e}"))?;
    Ok(CLIENT.get_or_init(|| c))
}

/// Only the production server, or a local backend (dev builds), may be asked: never any other host.
fn api_base(api: Option<String>) -> String {
    let api = api.unwrap_or_default();
    let api = api.trim().trim_end_matches('/');
    let local = api.starts_with("http://127.0.0.1:") || api.starts_with("http://localhost:");
    if api == PRODUCTION_API || (cfg!(debug_assertions) && local) {
        api.to_string()
    } else {
        PRODUCTION_API.to_string()
    }
}

#[tauri::command]
pub async fn fetch_tts_audio(
    text: String,
    lang: String,
    rate: Option<i32>,
    api: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let text: String = text.trim().chars().take(MAX_TEXT_CHARS).collect();
    if text.is_empty() {
        return Err("empty".into());
    }
    let lang = if lang == "en" { "en" } else { "sr" };
    let rate = rate.unwrap_or(0).clamp(-50, 50);
    let url = format!("{}/api/v1/tts", api_base(api));

    let res = client()?
        .post(&url)
        .json(&serde_json::json!({ "text": text, "lang": lang, "rate": rate }))
        .send()
        .await
        .map_err(|e| if e.is_timeout() { "timeout".to_string() } else { "offline".to_string() })?;
    let status = res.status();
    if !status.is_success() {
        return Err(format!("http_{}", status.as_u16()));
    }
    let bytes = res
        .bytes()
        .await
        .map_err(|e| if e.is_timeout() { "timeout".to_string() } else { "offline".to_string() })?;
    if bytes.is_empty() {
        return Err("empty".into());
    }
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_hosts_are_used() {
        assert_eq!(api_base(None), PRODUCTION_API);
        assert_eq!(api_base(Some("https://evil.example".into())), PRODUCTION_API);
        assert_eq!(api_base(Some(format!("{PRODUCTION_API}/"))), PRODUCTION_API);
        let local = api_base(Some("http://127.0.0.1:8000".into()));
        assert_eq!(local, if cfg!(debug_assertions) { "http://127.0.0.1:8000" } else { PRODUCTION_API });
    }
}
