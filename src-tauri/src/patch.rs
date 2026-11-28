//! Official League of Legends patch notes (leagueoflegends.com) for the Home "Live Meta & Patch
//! Highlights" card, its change details and the View All overview (LoL and TFT).
//!
//! The web page does not allow cross-origin requests, so the webview can't fetch it itself: the
//! backend downloads the HTML and hands it to the UI, which parses it with DOMParser
//! (`src/services/patchNotes.ts`). No API key is involved.

use std::time::Duration;

use serde::Serialize;

/// (site, listing page, slug prefix, slug suffix) per game. Articles live under
/// <site>/en-us/news/game-updates/<slug>/. LoL slugs end in "-notes", TFT ones don't
/// ("teamfight-tactics-patch-18-7").
fn source(game: &str) -> (&'static str, &'static str, &'static str, &'static str) {
    match game {
        "tft" => ("https://teamfighttactics.leagueoflegends.com", "/en-us/news/game-updates/", "teamfight-tactics-patch-", ""),
        _ => ("https://www.leagueoflegends.com", "/en-us/news/tags/patch-notes/", "league-of-legends-patch-", "notes"),
    }
}
const ARTICLE_DIR: &str = "/en-us/news/game-updates/";
const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchNotesPage {
    /// e.g. "26.23"
    patch: String,
    url: String,
    html: String,
}

/// Every "<prefix><major>-<minor>[-<suffix>]" slug on the listing page, newest first.
fn find_slugs(html: &str, prefix: &str, suffix: &str) -> Vec<(u32, u32, String)> {
    let mut found: Vec<(u32, u32, String)> = Vec::new();
    let mut from = 0;
    while let Some(pos) = html[from..].find(prefix) {
        let start = from + pos + prefix.len();
        from = start;
        let rest = &html[start..];
        let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '-')).unwrap_or(rest.len());
        let tail = &rest[end..];
        let ok = if suffix.is_empty() {
            // The slug must end here: "18-7" then a quote, slash, '?' or '#', not "18-7-recap".
            !rest[..end].ends_with('-') && tail.starts_with(|c: char| matches!(c, '"' | '\'' | '/' | '?' | '#' | '<' | ' '))
        } else {
            tail.starts_with(suffix)
        };
        if !ok {
            continue;
        }
        let nums: Vec<u32> = rest[..end].split('-').filter(|s| !s.is_empty()).filter_map(|s| s.parse().ok()).collect();
        if nums.len() != 2 {
            continue;
        }
        let slug = if suffix.is_empty() {
            format!("{prefix}{}-{}", nums[0], nums[1])
        } else {
            format!("{prefix}{}-{}-{suffix}", nums[0], nums[1])
        };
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

/// Download the newest patch notes of `game` ("lol" | "tft").
#[tauri::command]
pub async fn patch_notes(game: Option<String>) -> Result<PatchNotesPage, String> {
    let (base, listing_path, prefix, suffix) = source(game.as_deref().unwrap_or("lol"));
    let http = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) RiftSense/0.1")
        .build()
        .map_err(|e| format!("network: {e}"))?;

    let listing = get_text(&http, &format!("{base}{listing_path}")).await?;
    let (major, minor, slug) = find_slugs(&listing, prefix, suffix).into_iter().next().ok_or_else(|| "not_found".to_string())?;
    let patch = format!("{major}.{minor}");

    let url = format!("{base}{ARTICLE_DIR}{slug}/");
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
            <a href="/en-us/news/game-updates/teamfight-tactics-patch-18-6">
            <a href="/en-us/news/game-updates/teamfight-tactics-patch-18-7/">
            <a href="/en-us/news/game-updates/teamfight-tactics-patch-18-8-recap">"#;
        let s = find_slugs(html, "league-of-legends-patch-", "notes");
        assert_eq!(s[0].2, "league-of-legends-patch-26-23-notes");
        assert_eq!(s.len(), 3);
        let t = find_slugs(html, "teamfight-tactics-patch-", "");
        assert_eq!(t[0].2, "teamfight-tactics-patch-18-7");
        assert_eq!(t.len(), 2);
    }
}
