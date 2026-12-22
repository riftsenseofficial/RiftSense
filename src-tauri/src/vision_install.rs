//! Downloads the RiftSense Vision module when the person asks for it, and removes it again.
//!
//! The package is a zip on this repository's GitHub releases, made by the "Vision module" workflow.
//! It holds a program, so it is unpacked only when its signature was made with the key that signs
//! app updates (public part in `tauri.conf.json`) AND the signed file name is the one this app asks
//! for. That way neither another file of ours nor an older module can be handed out in its place.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc},
    time::Duration,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use reqwest::{header::RANGE, Client, StatusCode};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    lcu::LcuState,
    vision::{game_running, Free, VisionState, BUSY, GAME_RUNNING, PROGRAM},
};

/// The module this app works with: `__version__` in `/vision/riftsense_vision/__init__.py`.
pub const VERSION: &str = "0.1.0";
const RELEASES: &str = "https://github.com/riftsenseofficial/RiftSense/releases/download";
const MAX_PACKAGE: u64 = 400 * 1024 * 1024;
const MAX_UNPACKED: u64 = 1536 * 1024 * 1024;

const STOPPED: &str = "cancelled";
const OFFLINE: &str = "DOWNLOAD_FAILED";
const NOT_PUBLISHED: &str = "NOT_PUBLISHED";
const NOT_VERIFIED: &str = "NOT_VERIFIED";
const DISK_FULL: &str = "DISK_FULL";

fn package() -> String {
    format!("riftsense-vision-{VERSION}-windows-x64.zip")
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map_err(|e| e.to_string())
}

/// Where the module is put, and where `vision.rs` looks for it.
pub fn folder(app: &AppHandle) -> Option<PathBuf> {
    root(app).ok().map(|d| d.join("vision-module"))
}

/// Version written into the module when it was built. `None` for one without that file.
pub fn version_in(dir: &Path) -> Option<String> {
    fs::read_to_string(dir.join("VERSION")).ok().map(|v| v.trim().to_owned())
}

fn disk(e: io::Error) -> String {
    if e.kind() == io::ErrorKind::StorageFull { DISK_FULL.into() } else { format!("disk: {e}") }
}

/// Fetches `url` into `part`. A part left by an earlier try is continued, so a match that starts in
/// the middle costs nothing. `go` gets the progress and says when to stop.
async fn download(http: &Client, url: &str, part: &Path, go: &(dyn Fn(f64) -> Result<(), String> + Sync)) -> Result<(), String> {
    let mut have = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    let mut q = http.get(url);
    if have > 0 {
        q = q.header(RANGE, format!("bytes={have}-"));
    }
    let mut r = q.send().await.map_err(|e| format!("{OFFLINE}: {e}"))?;
    match r.status() {
        // the part is already whole (or too long, which the signature check finds out)
        StatusCode::RANGE_NOT_SATISFIABLE if have > 0 => return Ok(()),
        StatusCode::NOT_FOUND => return Err(NOT_PUBLISHED.into()),
        StatusCode::PARTIAL_CONTENT => {}
        StatusCode::OK => have = 0,
        s => return Err(format!("{OFFLINE}: {s}")),
    }
    let total = r.content_length().map(|n| n + have);
    if total.is_some_and(|t| t > MAX_PACKAGE) {
        return Err(format!("{NOT_VERIFIED}: too large"));
    }
    let mut f = OpenOptions::new().create(true).write(true).truncate(false).open(part).map_err(disk)?;
    f.set_len(have).map_err(disk)?;
    f.seek(SeekFrom::End(0)).map_err(disk)?;
    while let Some(chunk) = r.chunk().await.map_err(|e| format!("{OFFLINE}: {e}"))? {
        have += chunk.len() as u64;
        if have > MAX_PACKAGE {
            return Err(format!("{NOT_VERIFIED}: too large"));
        }
        f.write_all(&chunk).map_err(disk)?;
        go(total.map_or(0.0, |t| have as f64 / t as f64))?;
    }
    f.sync_all().map_err(disk)
}

/// `key` and `signature` are as `tauri signer` writes them: base64 of a minisign text.
fn verify(file: &mut File, signature: &str, key: &str, name: &str) -> Result<(), String> {
    let bad = |why: &str| format!("{NOT_VERIFIED}: {why}");
    let plain = |s: &str| STANDARD.decode(s.trim()).ok().and_then(|b| String::from_utf8(b).ok());
    let key = plain(key).and_then(|k| PublicKey::decode(&k).ok()).ok_or_else(|| bad("key"))?;
    let signature = plain(signature).and_then(|s| Signature::decode(&s).ok()).ok_or_else(|| bad("signature format"))?;
    let mut check = key.verify_stream(&signature).map_err(|_| bad("signature"))?;
    file.rewind().map_err(disk)?;
    let mut buf = vec![0; 1 << 20];
    loop {
        match file.read(&mut buf).map_err(disk)? {
            0 => break,
            n => check.update(&buf[..n]),
        }
    }
    check.finalize().map_err(|_| bad("signature"))?;
    // the comment is covered by the signature: "timestamp:<unix time>\tfile:<name>"
    if signature.trusted_comment().split('\t').any(|p| p.strip_prefix("file:") == Some(name)) { Ok(()) } else { Err(bad("another file")) }
}

fn unpack(file: &mut File, to: &Path, go: &dyn Fn(f64) -> Result<(), String>) -> Result<(), String> {
    let broken = |e: zip::result::ZipError| match e {
        zip::result::ZipError::Io(e) => disk(e),
        e => format!("{NOT_VERIFIED}: {e}"),
    };
    let mut zip = zip::ZipArchive::new(file).map_err(broken)?;
    let count = zip.len();
    let mut left = MAX_UNPACKED;
    for i in 0..count {
        let entry = zip.by_index(i).map_err(broken)?;
        let path = entry.enclosed_name().filter(|_| !entry.is_symlink()).ok_or_else(|| format!("{NOT_VERIFIED}: path"))?;
        let path = to.join(path);
        if entry.is_dir() {
            fs::create_dir_all(&path).map_err(disk)?;
            continue;
        }
        if let Some(d) = path.parent() {
            fs::create_dir_all(d).map_err(disk)?;
        }
        let written = io::copy(&mut entry.take(left + 1), &mut File::create(&path).map_err(disk)?).map_err(disk)?;
        left = left.checked_sub(written).ok_or_else(|| format!("{NOT_VERIFIED}: too large"))?;
        go((i + 1) as f64 / count as f64)?;
    }
    Ok(())
}

/// Moves the unpacked module into place. If that fails, the old one stays.
fn put_in_place(new: &Path, dir: &Path) -> Result<(), String> {
    let old = dir.with_extension("old");
    let _ = fs::remove_dir_all(&old);
    if dir.exists() {
        rename(dir, &old)?;
    }
    if let Err(e) = rename(new, dir) {
        let _ = fs::rename(&old, dir);
        return Err(e);
    }
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// Windows refuses while an antivirus is still reading the new files, so it is tried for a few seconds.
fn rename(a: &Path, b: &Path) -> Result<(), String> {
    for _ in 0..20 {
        if fs::rename(a, b).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    fs::rename(a, b).map_err(disk)
}

fn update_key(app: &AppHandle) -> Result<String, String> {
    app.config().plugins.0.get("updater").and_then(|u| u["pubkey"].as_str()).map(str::to_owned).ok_or_else(|| format!("{NOT_VERIFIED}: no key"))
}

/// Downloads, checks and unpacks the module. Stops for a match, like all other work of the module.
#[tauri::command]
pub async fn vision_install(app: AppHandle, state: State<'_, Arc<VisionState>>, lcu: State<'_, Arc<LcuState>>) -> Result<(), String> {
    let (state, lcu) = (state.inner().clone(), lcu.inner().clone());
    if game_running(&lcu) {
        return Err(GAME_RUNNING.into());
    }
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err(BUSY.into());
    }
    state.stop.store(false, Ordering::SeqCst);
    let _free = Free(state.clone());

    let root = root(&app)?;
    fs::create_dir_all(&root).map_err(disk)?;
    let (name, dir) = (package(), root.join("vision-module"));
    let (part, new) = (root.join(format!("{name}.part")), root.join("vision-module.new"));
    let key = update_key(&app)?;
    let http = Client::builder()
        .https_only(true)
        .user_agent("RiftSense")
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;

    let shown = std::sync::Mutex::new((String::new(), 0));
    let step = move |stage: &str, value: f64| -> Result<(), String> {
        if game_running(&lcu) {
            return Err(GAME_RUNNING.into());
        }
        if state.stop.load(Ordering::SeqCst) {
            return Err(STOPPED.into());
        }
        // once per percent is enough for the window
        let now = (stage.to_owned(), (value * 100.0) as i32);
        if let Ok(mut last) = shown.lock() {
            if *last != now {
                *last = now;
                let _ = app.emit_to("main", "vision-progress", json!({ "id": null, "command": "install", "stage": stage, "value": value }));
            }
        }
        Ok(())
    };

    let url = format!("{RELEASES}/module-vision-{VERSION}/{name}");
    // the small signature first: when nothing is published, nothing is downloaded
    let signature = small(&http, &format!("{url}.sig")).await?;
    download(&http, &url, &part, &|v| step("module", v)).await?;

    tauri::async_runtime::spawn_blocking(move || {
        step("verifying", 0.0)?;
        // checked and unpacked through the same handle
        let mut file = File::open(&part).map_err(disk)?;
        let _ = fs::remove_dir_all(&new);
        let made = verify(&mut file, &signature, &key, &name)
            .and_then(|()| unpack(&mut file, &new, &|v| step("unpacking", v)))
            .and_then(|()| if new.join(PROGRAM).is_file() && version_in(&new).as_deref() == Some(VERSION) { Ok(()) } else { Err(format!("{NOT_VERIFIED}: contents")) })
            .and_then(|()| put_in_place(&new, &dir));
        drop(file);
        if made.is_err() {
            let _ = fs::remove_dir_all(&new);
        }
        // a whole download is kept when only the unpacking was stopped; a wrong one is not
        if made.as_ref().map_or_else(|e| e.starts_with(NOT_VERIFIED), |()| true) {
            let _ = fs::remove_file(&part);
        }
        made
    })
    .await
    .map_err(|e| e.to_string())?
}

async fn small(http: &Client, url: &str) -> Result<String, String> {
    let mut r = http.get(url).send().await.map_err(|e| format!("{OFFLINE}: {e}"))?;
    match r.status() {
        StatusCode::OK => {}
        StatusCode::NOT_FOUND => return Err(NOT_PUBLISHED.into()),
        s => return Err(format!("{OFFLINE}: {s}")),
    }
    let mut all = Vec::new();
    while let Some(c) = r.chunk().await.map_err(|e| format!("{OFFLINE}: {e}"))? {
        all.extend_from_slice(&c);
        if all.len() > 4096 {
            return Err(format!("{NOT_VERIFIED}: signature size"));
        }
    }
    String::from_utf8(all).map_err(|_| format!("{NOT_VERIFIED}: signature format"))
}

/// Removes the downloaded module. Recordings, reports, notes and clips stay.
#[tauri::command]
pub async fn vision_uninstall(app: AppHandle, state: State<'_, Arc<VisionState>>) -> Result<(), String> {
    let state = state.inner().clone();
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err(BUSY.into());
    }
    let _free = Free(state);
    let root = root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (dir, gone) = (root.join("vision-module"), root.join("vision-module.old"));
        let _ = fs::remove_file(root.join(format!("{}.part", package())));
        let _ = fs::remove_dir_all(&gone);
        // renamed first, so it is never half removed
        if !dir.exists() {
            return Ok(());
        }
        rename(&dir, &gone)?;
        fs::remove_dir_all(&gone).map_err(disk)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        net::TcpListener,
        sync::atomic::{AtomicU32, AtomicUsize},
    };

    // made for this test only with `tauri signer`; the zip holds riftsense-vision.exe, VERSION and _internal/a.txt
    const KEY: &str = include_str!("../tests/vision/test.key.pub");
    const SIG: &str = include_str!("../tests/vision/module.zip.sig");
    const ZIP: &[u8] = include_bytes!("../tests/vision/module.zip");

    fn temp() -> PathBuf {
        static N: AtomicU32 = AtomicU32::new(0);
        let d = std::env::temp_dir().join(format!("riftsense-vision-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn file(bytes: &[u8]) -> File {
        let p = temp().join("f");
        fs::write(&p, bytes).unwrap();
        File::open(p).unwrap()
    }

    #[test]
    fn the_version_is_the_one_of_the_module() {
        assert!(include_str!("../../vision/riftsense_vision/__init__.py").contains(&format!("__version__ = \"{VERSION}\"")));
    }

    #[test]
    fn only_our_signature_on_this_file_counts() {
        assert_eq!(verify(&mut file(ZIP), SIG, KEY, "module.zip"), Ok(()));
        let mut other = ZIP.to_vec();
        *other.last_mut().unwrap() ^= 1;
        assert!(verify(&mut file(&other), SIG, KEY, "module.zip").is_err());
        assert!(verify(&mut file(ZIP), SIG, KEY, "module-2.zip").unwrap_err().ends_with("another file"));
        assert!(verify(&mut file(ZIP), "", KEY, "module.zip").is_err());
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let real = conf["plugins"]["updater"]["pubkey"].as_str().unwrap();
        assert!(verify(&mut file(ZIP), SIG, real, "module.zip").unwrap_err().ends_with("signature"));
    }

    #[test]
    fn unpacks_and_replaces_the_old_one() {
        let d = temp();
        let (new, dir) = (d.join("m.new"), d.join("m"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("left"), "x").unwrap();
        unpack(&mut file(ZIP), &new, &|_| Ok(())).unwrap();
        put_in_place(&new, &dir).unwrap();
        assert_eq!(version_in(&dir).as_deref(), Some("0.0.0"));
        assert!(dir.join("riftsense-vision.exe").is_file() && dir.join("_internal").join("a.txt").is_file());
        assert!(!dir.join("left").exists() && !new.exists() && !d.join("m.old").exists());
        assert_eq!(unpack(&mut file(ZIP), &new, &|_| Err(STOPPED.into())), Err(STOPPED.into()));
    }

    #[test]
    fn nothing_is_written_outside_the_folder() {
        let mut z = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        z.start_file("../out.txt", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(b"x").unwrap();
        let bytes = z.finish().unwrap().into_inner();
        let d = temp();
        assert!(unpack(&mut file(&bytes), &d.join("in"), &|_| Ok(())).is_err());
        assert!(!d.join("out.txt").exists());
    }

    /// A small server that knows `Range`, like the one behind GitHub releases.
    fn serve(body: Vec<u8>) -> (String, Arc<AtomicUsize>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let (url, sent) = (format!("http://{}", l.local_addr().unwrap()), Arc::new(AtomicUsize::new(0)));
        let count = sent.clone();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let (mut head, mut b) = (Vec::new(), [0; 1]);
                while !head.ends_with(b"\r\n\r\n") && c.read_exact(&mut b).is_ok() {
                    head.push(b[0]);
                }
                let head = String::from_utf8_lossy(&head).to_lowercase();
                let from = head.split("range: bytes=").nth(1).and_then(|r| r.split('-').next()).and_then(|n| n.parse::<usize>().ok());
                let (status, part) = if head.starts_with("get /none") {
                    ("404 Not Found", &body[..0])
                } else {
                    match from {
                        Some(n) if n >= body.len() => ("416 Range Not Satisfiable", &body[..0]),
                        Some(n) => ("206 Partial Content", &body[n..]),
                        None => ("200 OK", &body[..]),
                    }
                };
                count.fetch_add(part.len(), Ordering::SeqCst);
                let _ = write!(c, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", part.len());
                let _ = c.write_all(part);
            }
        });
        (url, sent)
    }

    #[test]
    fn a_stopped_download_goes_on() {
        let body: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let (url, sent) = serve(body.clone());
        let part = temp().join("p");
        let http = Client::builder().no_proxy().build().unwrap();
        tauri::async_runtime::block_on(async {
            assert_eq!(download(&http, &format!("{url}/none"), &part, &|_| Ok(())).await, Err(NOT_PUBLISHED.into()));
            assert_eq!(download(&http, &url, &part, &|_| Err(STOPPED.into())).await, Err(STOPPED.into()));
            let had = fs::metadata(&part).unwrap().len() as usize;
            assert!(had > 0 && had < body.len());
            sent.store(0, Ordering::SeqCst);
            download(&http, &url, &part, &|_| Ok(())).await.unwrap();
            assert_eq!(sent.load(Ordering::SeqCst), body.len() - had);
            assert_eq!(fs::read(&part).unwrap(), body);
            download(&http, &url, &part, &|_| Ok(())).await.unwrap();
            assert_eq!(fs::read(&part).unwrap(), body);
        });
    }
}
