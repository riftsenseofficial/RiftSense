//! Public champion statistics (tier lists, builds, runes, skill orders, matchups) for the
//! installed app, without the RiftSense backend and without a Riot API key in the binary.
//!
//! Source: OP.GG's public champion statistics API (lol-api-champion.op.gg), the same numbers its
//! website shows (millions of ranked / ARAM / URF / Arena games per patch). It is fetched here,
//! not in the WebView, so CORS never gets in the way; the UI caches the answers in localStorage.
//! Only `champions/...` paths can be requested (no arbitrary URLs).

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use serde_json::Value;

const BASE: &str = "https://lol-api-champion.op.gg/api";
const TTL: Duration = Duration::from_secs(20 * 60);
const TIMEOUT: Duration = Duration::from_secs(15);

static CACHE: Mutex<Option<HashMap<String, (Instant, Value)>>> = Mutex::new(None);

/// `champions/<mode>` or `champions/<mode>/<id>/<position>`, region "global", optional `?tier=x`.
pub(crate) fn path_allowed(path: &str) -> bool {
    let (route, query) = path.split_once('?').unwrap_or((path, ""));
    let parts: Vec<&str> = route.split('/').collect();
    let word = |s: &str| !s.is_empty() && s.len() <= 24 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    let route_ok = parts.len() >= 3
        && parts.len() <= 5
        && parts[0] == "global"
        && parts[1] == "champions"
        && parts[2..].iter().all(|p| word(p));
    let query_ok = query.is_empty()
        || query.split('&').all(|kv| match kv.split_once('=') {
            Some((k, v)) => matches!(k, "tier" | "target_champion") && word(v),
            None => false,
        });
    route_ok && query_ok
}

fn cached(path: &str) -> Option<Value> {
    let guard = CACHE.lock().ok()?;
    let (at, v) = guard.as_ref()?.get(path)?;
    (at.elapsed() < TTL).then(|| v.clone())
}

fn store(path: &str, v: &Value) {
    if let Ok(mut guard) = CACHE.lock() {
        let map = guard.get_or_insert_with(HashMap::new);
        if map.len() > 400 {
            map.retain(|_, (at, _)| at.elapsed() < TTL);
        }
        map.insert(path.to_string(), (Instant::now(), v.clone()));
    }
}

/// GET `<BASE>/<path>` and return its JSON (`{ data, meta }`). Errors are readable strings.
#[tauri::command]
pub async fn meta_fetch(path: String) -> Result<Value, String> {
    let path = path.trim_start_matches('/').to_string();
    if !path_allowed(&path) {
        return Err("Path not allowed".into());
    }
    if let Some(v) = cached(&path) {
        return Ok(v);
    }
    let http = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .user_agent("RiftSense desktop")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = http
        .get(format!("{BASE}/{path}"))
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Meta source unreachable: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("Meta source answered {}", status.as_u16()));
    }
    let v: Value = resp.json().await.map_err(|e| format!("Meta source sent bad data: {e}"))?;
    store(&path, &v);
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::path_allowed;
    #[test]
    fn only_champion_paths() {
        assert!(path_allowed("global/champions/ranked?tier=emerald_plus"));
        assert!(path_allowed("global/champions/ranked/32/jungle?tier=emerald_plus"));
        assert!(path_allowed("global/champions/arena"));
        assert!(!path_allowed("global/summoners/abc"));
        assert!(!path_allowed("global/champions/../x"));
        assert!(!path_allowed("global/champions/ranked?url=http://x"));
        assert!(!path_allowed("https://evil/champions/ranked"));
    }
}
