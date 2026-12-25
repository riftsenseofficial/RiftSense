# Windows validation (Phase 10)

State on 2026-12-25. The real Tauri app was built and driven on the owner's laptop. Accounts, League client, Riot and
Supabase were made up by the test (`scripts/e2e/world.ts`); the server, database and app were the real code.
Words used: **Verified** (seen working in the real app), **Partial**, **Failed**, **Missing**, **Blocked** (needs something from outside).

## The computer

Windows 11 Pro 10.0.26300, Intel i5-13420H (8 cores, 12 threads), 64 GB RAM, Intel UHD and RTX 4050 Laptop (6 GB), 1920×1080,
about 11 GB free on C:. Python 3.12.4, Node 24.18.0, Rust 1.100.0, WebView2 159, Docker 29.9.3, Visual Studio 2026.
Not installed: FFmpeg, Tesseract, `gh`. The video module works without them (OpenCV reads the video, OCR is built in) and
uses only the processor: the installed ONNX Runtime has no GPU support.

## Checklist

| Area | State | What was seen |
| --- | --- | --- |
| Build and start | Verified | Debug test build with all sources; window reachable 5.9 s after the start (debug, not a benchmark) |
| Sign-in, sign-out, session after a restart | Verified | With the made-up Supabase. A wrong sign-out test step was repaired and has not run again |
| Google sign-in, e-mail confirmation | Not checked | Needs a real account |
| Riot account from the League client | Verified | Made-up client. The server region now comes from the client (EUW was lost before) |
| Riot account typed by hand | Not checked | |
| Match history, local database | Verified | 20 matches read from the made-up client, kept after a restart |
| Backend connection | Verified | Production answers `/health` and public endpoints with 200; the first answer took 28.3 s (sleeping free plan) |
| Riot data through the production server | **Failed** | Answers 503 `no_key`: player lookup and TFT matches do not work for any user |
| Supabase or Riot down | Verified | Saved data and session stay; the app says what is not answering |
| Window, tray, second start | Partial | Checked by hand and works. The automated step failed once: the window was not visible within 20 s. The cause is not known; somebody may have closed the window at that moment |
| Settings and language | Verified | Serbian and English, kept after a restart |
| Updates | Verified | Offered, never started by itself, a file with a wrong signature is refused. A real update was not published |
| Packages in the app | Partial | Premium shown and unlocked. Free, Basic and Standard are checked by server tests only |
| Notifications | Not checked | |
| Voice settings | Not checked in the app | Covered by unit tests only |
| Video import and analysis | Verified on drawn video | Through the real Windows file dialog |
| Vision Diagnostics screen | Partial | Module tests pass; the screen itself has not been opened in the app yet |

## End-to-end tests

`npm run e2e:build`, then `npm run e2e` (Docker with Postgres, Redis and Qdrant must run). The build has its own name, data
folder and update address. **It opens and closes windows for several minutes.** Before a run, close no window by hand.

Last full run: **11 of 15 steps passed**. The other four:

| Step | Cause | Now |
| --- | --- | --- |
| Recording is analysed | Not done in 90 s, laptop on battery (18 to 34 s before) | Limit 240 s |
| Second start shows the window | Not known | Not changed |
| Sign-out | The notice of the refused update covered the button | The step closes the notice first |
| No errors in the log | The refused update, which the test causes itself | This one message is expected |

A 16th step for Vision Diagnostics was added. **The suite has not run since these changes, so it is not proven reliable.**

## Fixed during this phase

- A player could end up with two paid subscriptions when changing the package.
- A second start opened a second copy of the app.
- The server region of the player was not read from the client; an empty region could wipe a saved one.
- TFT "Top 4" used a number that Riot counts differently. It now comes from saved ranked matches.
- The coach did not understand follow-up questions, and answered in the language of the app instead of the question.
- When Riot did not answer, the app blamed a missing key.

## Side effects on this laptop

- On 2026-12-24 at 12:04 the test copy's updater reinstalled the installed RiftSense (same version) and started it. Local data
  did not change. The test build can no longer reach real updates.
- The owner's uncommitted work from `claude/project-thread-dzj7ce` is in `git stash` (`b8ac98b3`).
- New test databases `riftsense_phase10_test` and `riftsense_e2e`, and the Qdrant collection `player_memory_e2e`.
