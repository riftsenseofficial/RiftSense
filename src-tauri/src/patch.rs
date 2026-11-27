//! Official League of Legends patch notes (leagueoflegends.com) for the Home "Live Meta & Patch
//! Highlights" card and the full Patch Notes view.
//!
//! The web page does not allow cross-origin requests, so the webview can't fetch it itself: the
//! backend downloads the HTML and hands it to the UI, which parses it with DOMParser
//! (`src/services/patchNotes.ts`). No API key is involved.

use std::time::Duration;

use serde::Serialize;

const BASE: &str = "https://www.leagueoflegends.com";
const LISTING: &str = "/en-us/news/tags/patch-notes/";
const ARTICLE_DIR: &str = "/en-us/news/game-updates/";
const SLUG_PREFIX: &str = "league-of-legends-patch-";
const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchNotesPage {
    /// e.g. "26.23"
    patch: String,
    url: String,
    html: String,
}

/// Every "league-of-legends-patch-<major>-<minor>-notes" slug on the listing page, newest first.
fn find_slugs(html: &str) -> Vec<(u32, u32, String)> {
    let mut found: Vec<(u32, u32, String)> = Vec::new();
    let mut from = 0;
    while let Some(pos) = html[from..].find(SLUG_PREFIX) {
        let start = from + pos + SLUG_PREFIX.len();
        from = start;
        let rest = &html[start..];
        let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '-')).unwrap_or(rest.len());
        if !rest[end..].starts_with("notes") {
            continue;
        }
        let nums: Vec<u32> = rest[..end].split('-').filter(|s| !s.is_empty()).filter_map(|s| s.parse().ok()).collect();
        if nums.len() != 2 {
            continue;
        }
        let slug = format!("{SLUG_PREFIX}{}-{}-notes", nums[0], nums[1]);
        if !found.iter().any(|f| f.2 == slug) {
            found.push((nums[0], nums[1], slug));
        }
    }
    found.sort_by(|a, b| (b.0, b.1).cmp(&(a.0, a.1)));
    found
}

async fn get_text(http: &reqwest::Client, url: &str) -> Result<String, String> {
    let res = http.get(url).send().await.map_err(|e| format!("network: {e}"))?;
    match res.status().as_u16() {
        200 => res.text().await.map_err(|e| format!("network: {e}")),
        404 => Err("not_found".into()),
        s => Err(format!("network: leagueoflegends.com answered {s}")),
    }
}

/// Download the patch notes. `patch` = "26.23" for a specific patch; empty / None = the newest one.
#[tauri::command]
pub async fn patch_notes(patch: Option<String>) -> Result<PatchNotesPage, String> {
    let http = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) RiftSense/0.1")
        .build()
        .map_err(|e| format!("network: {e}"))?;

    let wanted = patch.unwrap_or_default();
    let (patch, slug) = match wanted.split_once('.') {
        Some((a, b)) if !a.is_empty() && !b.is_empty() => (wanted.clone(), format!("{SLUG_PREFIX}{a}-{b}-notes")),
        _ => {
            let listing = get_text(&http, &format!("{BASE}{LISTING}")).await?;
            let (major, minor, slug) = find_slugs(&listing).into_iter().next().ok_or_else(|| "not_found".to_string())?;
            (format!("{major}.{minor}"), slug)
        }
    };

    let url = format!("{BASE}{ARTICLE_DIR}{slug}/");
    let html = get_text(&http, &url).await?;
    Ok(PatchNotesPage { patch, url, html })
}

#[cfg(test)]
mod tests {
    use super::find_slugs;

    #[test]
    fn newest_slug_first() {
        let html = r#"<a href="/en-us/news/game-updates/league-of-legends-patch-26-9-notes">
            <a href="/en-us/news/game-updates/league-of-legends-patch-26-23-notes/">
            <a href="/en-us/news/game-updates/league-of-legends-patch-26-22-notes">
            <a href="/en-us/news/game-updates/teamfight-tactics-patch-16-1-notes">"#;
        let s = find_slugs(html);
        assert_eq!(s[0].2, "league-of-legends-patch-26-23-notes");
        assert_eq!(s.len(), 3);
    }
}
