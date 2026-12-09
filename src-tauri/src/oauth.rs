//! v2.3.2: "Continue with Google" for the desktop app.
//!
//! Supabase sends the browser back to a redirect URL after Google sign-in. A desktop app has no web
//! address of its own, so `oauth_listen` opens a tiny one-shot HTTP server on 127.0.0.1 (never on
//! the network), returns its port, and the paywall window uses
//! `http://127.0.0.1:<port>/auth/callback` as the redirect. When the browser lands there, the query
//! (`?code=...` or `?error=...`) is sent to the app as the `oauth-callback` event, the browser tab
//! gets a short "you can close this tab" page, and the RiftSense window comes to the front.
//!
//! Only std is used (no new crates). The server stops after one callback, after 5 minutes, or when
//! a newer `oauth_listen` call replaces it.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

/// Ports tried in order. Each one must be in Supabase > Authentication > URL Configuration >
/// Redirect URLs as `http://127.0.0.1:<port>/auth/callback` (or `http://127.0.0.1:*/**`).
pub const PORTS: [u16; 3] = [47821, 47822, 47823];
const LIFETIME: Duration = Duration::from_secs(5 * 60);

/// Bumped by every `oauth_listen`: an older listener sees the change and frees its port.
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn bind() -> Option<TcpListener> {
    // The previous listener notices GENERATION changed within ~100 ms; give it a moment to free
    // the first port, so the redirect URL stays the same one in the normal case.
    for attempt in 0..6 {
        for port in PORTS {
            if let Ok(l) = TcpListener::bind(("127.0.0.1", port)) {
                return Some(l);
            }
        }
        if attempt < 5 {
            std::thread::sleep(Duration::from_millis(120));
        }
    }
    None
}

/// Starts the one-shot callback server and returns its port.
#[tauri::command]
pub fn oauth_listen(app: AppHandle) -> Result<u16, String> {
    let my_gen = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let listener = bind().ok_or_else(|| "oauth_ports_busy".to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;

    std::thread::spawn(move || {
        let started = Instant::now();
        while started.elapsed() < LIFETIME && GENERATION.load(Ordering::SeqCst) == my_gen {
            match listener.accept() {
                Ok((stream, _)) => {
                    if handle(&app, stream) {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(100)),
                Err(_) => std::thread::sleep(Duration::from_millis(100)),
            }
        }
    });
    Ok(port)
}

/// Stops a waiting listener (the player pressed "Cancel").
#[tauri::command]
pub fn oauth_cancel() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
}

/// One HTTP request. True when it was the callback (the server can stop).
fn handle(app: &AppHandle, mut stream: TcpStream) -> bool {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).unwrap_or(0);
    let head = String::from_utf8_lossy(&buf[..n]);
    let target = head
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .unwrap_or("/")
        .to_string();
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (target.clone(), String::new()),
    };

    if path != "/auth/callback" {
        respond(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "Not found");
        return false;
    }

    let has = |k: &str| query.split('&').any(|kv| kv.split('=').next() == Some(k));
    if !has("code") && !has("error") && !has("access_token") {
        // Some answers come in the #fragment, which browsers never send: a small page moves it
        // into the query and loads this address again.
        respond(&mut stream, "200 OK", "text/html; charset=utf-8", &page(None));
        return false;
    }

    let failed = has("error");
    respond(&mut stream, "200 OK", "text/html; charset=utf-8", &page(Some(!failed)));
    let _ = app.emit("oauth-callback", query);

    // Bring RiftSense back in front of the browser.
    for label in ["paywall", "main"] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
            break;
        }
    }
    true
}

fn respond(stream: &mut TcpStream, status: &str, ctype: &str, body: &str) {
    let msg = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(msg.as_bytes());
    let _ = stream.flush();
}

/// The page the browser shows. `None` = fragment relay, `Some(true)` = signed in, `Some(false)` = error.
fn page(ok: Option<bool>) -> String {
    let (title, sr, en, color) = match ok {
        None => ("RiftSense", "Završavam prijavu…", "Finishing sign-in…", "#9CA3AF"),
        Some(true) => (
            "RiftSense: prijava uspjela",
            "Prijava je uspjela. Vrati se u RiftSense, ovaj tab možeš zatvoriti.",
            "Signed in. Go back to RiftSense, you can close this tab.",
            "#10B981",
        ),
        Some(false) => (
            "RiftSense: prijava nije uspjela",
            "Prijava nije uspjela. Vrati se u RiftSense da vidiš zašto.",
            "Sign-in failed. Go back to RiftSense to see why.",
            "#F87171",
        ),
    };
    let relay = if ok.is_none() {
        "<script>var h=location.hash.slice(1);if(h){location.replace('/auth/callback?'+h);}else{document.getElementById('sr').textContent='Nema podataka o prijavi. Pokušaj ponovo iz aplikacije.';document.getElementById('en').textContent='No sign-in data. Try again from the app.';}</script>"
    } else {
        ""
    };
    format!(
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>{title}</title></head>\
<body style=\"margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0F14;color:#E5E7EB;font-family:Segoe UI,system-ui,sans-serif\">\
<div style=\"max-width:440px;padding:28px 32px;border:1px solid #1F2937;border-radius:14px;background:#111827;text-align:center\">\
<div style=\"font-weight:700;font-size:18px;margin-bottom:12px\">RiftSense</div>\
<p id=\"sr\" style=\"margin:0 0 8px;font-size:15px;color:{color}\">{sr}</p>\
<p id=\"en\" style=\"margin:0;font-size:13px;color:#9CA3AF\">{en}</p></div>{relay}</body></html>"
    )
}
