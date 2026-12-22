//! Microphone for the AI Voice Coach push-to-talk (Alt+V) in the overlay window.
//!
//! WebView2 asks the user before `getUserMedia`, but the overlay is transparent, click-through and
//! never focused, so that prompt could never be answered. We answer it here instead: microphone
//! only, and only for our own pages (Vite dev server or the bundled app). Everything else keeps
//! WebView2's default behaviour.

/// Our own origins: dev server (tauri dev) and the bundled app on Windows.
#[cfg(windows)]
fn is_own_origin(uri: &str) -> bool {
    let u = uri.to_ascii_lowercase();
    [
        "http://localhost:1420/",
        "http://127.0.0.1:1420/",
        "http://tauri.localhost/",
        "https://tauri.localhost/",
        "tauri://localhost/",
    ]
    .iter()
    .any(|o| u.starts_with(o) || u == o.trim_end_matches('/'))
}

#[cfg(windows)]
pub fn allow_microphone_if(window: &tauri::WebviewWindow, allowed: fn() -> bool) {
    let result = window.with_webview(move |wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
        };
        use webview2_com::{take_pwstr, PermissionRequestedEventHandler};

        let core = match wv.controller().CoreWebView2() {
            Ok(c) => c,
            Err(e) => {
                eprintln!("[mic] no CoreWebView2: {e}");
                return;
            }
        };
        let handler = PermissionRequestedEventHandler::create(Box::new(move |_sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                return Ok(()); // not ours to decide: default WebView2 behaviour
            }
            if !allowed() {
                return Ok(());
            }
            let mut uri = windows_core::PWSTR::null();
            args.Uri(&mut uri)?;
            if is_own_origin(&take_pwstr(uri)) {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = core.add_PermissionRequested(&handler, &mut token) {
            eprintln!("[mic] could not add PermissionRequested handler: {e}");
        }
    });
    if let Err(e) = result {
        eprintln!("[mic] with_webview failed: {e}");
    }
}

#[cfg(not(windows))]
pub fn allow_microphone_if(_window: &tauri::WebviewWindow, _allowed: fn() -> bool) {}

/// The overlay window: it has no way to show the question, and records only while Alt+V is held.
pub fn allow_microphone(window: &tauri::WebviewWindow) {
    allow_microphone_if(window, || true);
}
