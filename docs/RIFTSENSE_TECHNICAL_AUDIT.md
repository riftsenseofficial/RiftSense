# RiftSense technical audit

Date: 2026-12-22. Base: `main` at `31d202a` (app version 2.9.1), read together with the branch
`feature/tft-post-game-coach` (`d8c9514`) and open PR #41 (`claude/project-thread-90iz31`, `fce2bfc`).

## How to read this

| Status | Meaning here |
| --- | --- |
| **Implemented and verified** | Code exists and a test or build that exercises it was run for this audit |
| **Implemented but unverified** | Code is complete on reading, but nothing here proved that it works (needs Windows, a real match, a key or a production account) |
| **Partially implemented** | Works for some cases, a named part is missing |
| **Placeholder** | Shows invented or sample data |
| **Missing** | Not in the code |
| **Requires refactoring** | Works or may work, but the structure causes defects |
| **Requires policy review** | May break Riot's rules; do not extend before that is settled |

"Fixed in PR #41" means fixed in that branch. It is **not merged**, so `main` still has the problem.

### What was run

| Check | Result |
| --- | --- |
| `npm run build` (tsc + vite) | passes, with warnings about chunks over 500 kB and dynamic imports that have no effect |
| `npm run test:coach` | 34 of 34 on `main`, 39 of 39 with the TFT branch |
| Backend `pytest` with Postgres | 248 of 248 |
| `cargo test --lib` on Linux | passes; one live Riot test is ignored because it needs a key |
| `npm audit` | 0 known vulnerabilities |

**Not verified:** the Windows installer and updater, a real match, the overlay over a real game, microphone and
speech, and the production accounts at Render, Supabase, Paddle, Gemini and Riot.

## The five findings to act on first

1. **S1, critical:** server secrets must be set to real values in production. PR #41 makes the server refuse to start otherwise. Details are in the private version of this audit, because this repository is public.
2. **B1, critical:** a paid subscription does not reach the app. The Paddle webhook writes to the server's `users` table and the app reads Supabase `profiles`. Fixed in PR #41.
3. **P1, policy:** the TFT overlay gives advice from the current game state, which Riot's TFT rules forbid. Not fixed anywhere.
4. **D1, honesty:** the TFT dashboard shows invented "Top 4" percentages and average places as "META COMPS" without a sample label (`src/pages/GameDashboard.tsx:163-187`). The TFT page itself does label them.
5. **PR #41 cannot be merged as is:** since #39 and #42 were merged it conflicts with `main` in `src/components/livedraft/SuggestionsView.tsx`,
   `src/components/coach/CoachInsightPanel.tsx` and `src/i18n/dict.ts`.

## Feature status

| Feature | Status | Main files |
| --- | --- | --- |
| Client flow: login, game choice, Riot account | Implemented but unverified | `src/flow/*` |
| League client connection (LCU) | Implemented but unverified | `src-tauri/src/lcu/*` |
| LoL match history | Implemented but unverified; parsers have tests | `lcu/history.rs`, `src/hooks/useMatchHistory.ts` |
| LoL timeline and post-match analysis | Partially implemented (rank averages are estimates) | `src/engine/postMatchEngine.ts` |
| Champion select: suggestions, bans, picks, imports | Implemented but unverified | `src/engine/draftEngine.ts`, `lcu/importer.rs` |
| Item coach | Implemented and verified (rules, by unit tests) | `src/engine/coach/itemCoach.ts` |
| In-game macro commands and spoken Q&A | Requires policy review | `src/engine/coach/macro.ts`, `backend/app/services/live_coach.py` |
| LoL overlay | Implemented but unverified | `src-tauri/src/overlay.rs`, `src/overlay/*` |
| TFT overlay and pivot advice | Placeholder **and** requires policy review | `src/engine/tftEngine.ts`, `src/overlay/widgets/TftHud.tsx` |
| TFT comps | Placeholder | `src/data/tftComps.ts` |
| TFT post-game journal (branch) | Implemented and verified (logic, by unit tests) | `src/engine/tftReview.ts` |
| TFT match history from Riot | Missing | none |
| Player lookup | Implemented and verified on the server with a fake Riot API; not against the real one | `backend/app/routers/players.py`, `src-tauri/src/riot.rs` |
| Tier list and builds | Partially implemented; depends on an unofficial OP.GG API | `src-tauri/src/meta.rs`, `src/services/opgg.ts`, `backend/app/services/meta*.py` |
| AI post-game, scouting, patch tips | Implemented; the rule fallback is verified, the AI answers are not | `backend/app/services/{postgame,scouting,patch_tips,llm}.py` |
| Mistake memory | Partially implemented (not semantic, cannot be corrected) | `backend/app/services/memory.py` |
| Login (Supabase, Google) | Implemented but unverified; S1 on the server | `src/coach/supabase.ts`, `src-tauri/src/oauth.rs` |
| Subscription | Requires refactoring (B1) | `backend/app/services/billing.py`, `src/paywall/*` |
| Voice and microphone | Implemented but unverified | `src-tauri/src/mic.rs`, `src/overlay/voice.ts` |
| Auto-update | Implemented but unverified | `.github/workflows/release.yml`, `src/updater/*` |
| VALORANT | Partially implemented; preview numbers without a key | `src/valorant/*` |

## 1. Frontend architecture

React 19, TypeScript, Vite, Tailwind. Three windows with their own entry point: the main app
(`src/main.tsx`, then `flow/ClientFlow.tsx`, then `App.tsx`), the overlay (`src/overlay/main.tsx`) and the paywall
(`src/paywall/main.tsx`). There is no router; `useNavigation` switches views. State lives in React contexts and small
stores. Pure logic sits in `src/engine`, which is a good base to build on.

Translation (`src/i18n`) replaces text in the page after rendering. It is cheap to add to, but every changed English
sentence silently loses its Serbian version. The new TFT Post-game Coach texts have none yet.

## 2. Backend architecture

FastAPI with async SQLAlchemy and Postgres, Redis for cache and limits, optional Qdrant and Gemini. Routers are thin and
logic is in `backend/app/services`. The statistics collectors run inside the web process (`app/main.py:81`), so they
stop whenever the server sleeps. `render.yaml` has `autoDeploy: true`: **merging to `main` deploys the server.**

## 3. Rust and Tauri commands

42 commands are registered in `src-tauri/src/lib.rs`:

- **League client:** `lcu_snapshot`, `lcu_read`, `lcu_shard_options`, `lcu_ban_champion`, `lcu_pick_champion`, `import_rune_page`, `import_summoner_spells`, `import_item_set`, `import_build`, `get_recent_matches`, `get_match_detail`, `get_match_timeline`
- **Live game and overlay:** `live_snapshot`, `live_set_forced`, `overlay_*` (7), `game_window_mode`, `game_set_borderless`, `game_hud_config`, `game_exclusive_fullscreen`
- **Riot, statistics, patch notes:** `riot_player_lookup`, `riot_match_page`, `riot_match`, `riot_match_timeline`, `meta_fetch`, `patch_notes`
- **System:** `local_db_read/write/path`, `oauth_listen/cancel`, `fetch_tts_audio`, `tray_set_lang`, `get_app_memory_mb`, `log_frontend_error`, `crash_log_path`

No call by name was found in `src` for `import_rune_page`, `import_summoner_spells`, `live_set_forced` and
`crash_log_path`.

## 4. TypeScript interfaces

`src/types/match.ts` and `src/types/lcu.ts` mirror the Rust structs by hand. Nothing checks at runtime that they match,
and there are no generated types. Rust, Python and TypeScript each have their own match shape. The new
`src/intelligence/core` adds runtime validation at the point where data is stored.

## 5. Database structure

Server Postgres (`backend/app/models.py`): `users`, `match_summaries`, `meta_games`, `meta_picks`, `val_games`,
`val_picks`. Tables come from `create_all`, and `app/migrations.py` adds columns. There is no migration tool with
versions or a way back (**Requires refactoring** before the schema grows). There is no evidence of a tested backup.

## 6. Supabase

Four SQL files in `supabase/migrations`: `profiles`, `user_profiles`, and the founder tables with their guard. The app
uses the publishable key, which is meant to be public. Whether production has these files and their access rules applied
was not verified.

## 7. Authentication flow

Supabase email and Google login. Google opens the system browser and returns to a local listener
(`src-tauri/src/oauth.rs`). The server checks the Supabase token with public keys, or with a shared secret for older
projects (see S1). **Implemented but unverified** against production.

## 8. Riot API integrations

| Path | Used for |
| --- | --- |
| Server, `backend/app/riot.py` | lookup, match pages, timelines, collectors |
| App, `src-tauri/src/riot.rs` | the same with a developer's own key |
| League client (local) | own history, timelines, champion select |
| Live Client Data (local) | overlay |

`RiotClient` has no shared rate limiter and no retry. Each part limits itself, so together they can exceed the key's
limit. Whether RiftSense is registered and approved with Riot is **unknown**: that can only be seen in the owner's Riot
developer portal.

## 9. API key handling

Server keys come from the environment. The app reads a Riot key only from the developer's environment or a local file,
never from the binary. A pattern scan of the git history found no real key, only a test value. **Implemented**, and
checked by reading and by that scan.

## 10. Match history

Own LoL games come from the League client in pages, limited to the season start `SEASON_START_MS`. That date is written
by hand in **three places** (`src/lib/matchModes.ts`, `src/hooks/useMatchHistory.ts`, `src-tauri/src/riot.rs`) and will be
wrong next season.

The Rust and Python parsers write `0`, `""` or `false` for a field that was not sent, so missing data looks like a real
zero. Until this branch the game version was also dropped, so no match knew its patch.

## 11. Match timeline

The compact timeline has team gold, own gold and CS, kills, monsters, buildings and wards. The analysis estimates win
probability with its own model and says so. Its rank averages (`baseline()`) are approximations, not Riot data.
**Partially implemented.**

## 12. AI coaching

Gemini is called only by the server and every use has a rule-based fallback, so the app works without AI. Mistake memory
uses a hashing embedder in Qdrant, which matches words and not meaning. `recent()` reads without an order, so it does not
reliably return the newest. A user can delete all mistakes but cannot correct one. No test measures the quality of AI
answers on `main`.

## 13. TFT functionality

- Comps, average place, top 4 and win rate in `src/data/tftComps.ts` are **invented sample data**. `TftPage.tsx:171` labels them. The dashboard does not (D1).
- `SAMPLE_LOBBY` shows an invented number of opponents on a comp.
- There is no TFT Riot API client.
- The `feature/tft-post-game-coach` branch adds a real, honest journal of finished ranked games. Limits: one journal per computer and not per account, no patch or set, and only queue 1100. `GameDashboard.tsx` still says that TFT history is not tracked.

## 14. Overlay

A transparent click-through window with movable modules, fed once per second from Riot's local live API. Real behaviour
over a game (fullscreen, FPS, anti-cheat) was **not verified**.

## 15. Subscription and payment

Paddle checkout and webhook, with tests for the server part.

- **B1:** described above; the buyer stays on Free in the app. Fixed in PR #41.
- Checkout and coach answer 403 when the server has no row for the user yet. Fixed in PR #41.
- `OverlaysTab.tsx:318` asks for `basic` where `ModuleCard.tsx:49` and the server need `standard`, so a Basic user can switch on something that is then refused.
- `render.yaml` still uses the Paddle sandbox.

## 16. Voice and microphone

Push-to-talk (Alt+V) sends a recording to the server and Gemini. The microphone is allowed only for the app's own pages
(`src-tauri/src/mic.rs`). Speech comes from Edge TTS or ElevenLabs. Edge TTS has no contract behind it and can stop at any
time. In-game questions and answers fall under the policy review below.

## 17. Local storage

- JSON collections in the app's data folder (`src-tauri/src/localdb.rs`), written atomically, at most 2 MB each.
- A damaged file was read as "empty" and lost on the next write. **Fixed in this branch:** the damaged file is copied to `*.corrupt.json` first.
- `src/lib/localDb.ts` hides errors by design. A failed read can still be followed by an overwrite.
- `match_history` is written after every game, but no screen reads it.
- About 40 source files also use `localStorage` directly.

## 18. Automated tests

Good: backend 248 tests, coach rules 34, Rust parsers. Missing: any test of React screens, any end-to-end test, and
**any check on pull requests**. The only workflow is `release.yml` on a version tag, so a broken `main` is noticed at
release or deploy.

## 19. Build errors

None in the TypeScript, Vite, Python and Linux Rust checks above. Rust prints warnings about unused code. The Windows
release build was not run. A release tagged v2.10.0 exists from older code while `main` says 2.9.1; the next version has
to be higher than 2.10.0, otherwise installed apps will not update.

## 20. Performance

- Start-up JavaScript: 516 kB main chunk plus a 618 kB shared chunk (before compression). Splitting pages would help.
- The DOM translator walks the page after changes.
- Collectors share the web server's process and memory.
- Real memory and FPS during a match were not measured.

## 21. Security

This repository is public, so findings that could help an attacker are described in full only in the private version of
this audit, which the owner has. Summary:

| Id | Level | Area | State |
| --- | --- | --- | --- |
| S1 | critical | Server secrets have to be checked in production | fixed in PR #41; check the server settings now |
| S2 | high | Request limits | fixed in PR #41 |
| S3 | high | Handling of the live connection's login token | improved in PR #41 |
| S4 | medium | No content security policy in the desktop app | open |
| S5 | medium | Trust in submitted match statistics | reduced in PR #41 |
| S6 | medium | Subscription checks when Redis is down | fixed in PR #41 |
| S7 | medium | No account deletion on `main` | added in PR #41 |

## 22. Duplicate or unused modules

- Match parsing exists three times: `lcu/history.rs`, `riot.rs`, `player_profile.py`.
- The season start exists three times (point 10).
- Two mistake or history stores: server Qdrant and local `match_history`.
- Files no window imports, left after the redesign: `components/{ChampSelectList,GameCard,GamePlaceholder,ImportPanel,PatchHighlights,PerfBadge,RecentSessions,RiotStatus,StatusStrip,SummonerChip}`, `components/brand/GameArt`, `components/home/{CommunityRow,GameHub,OverlayGallery,PackageCard,VoicePlayer}`, `components/patch/{PatchChangeModal,PatchOverviewModal}`, `components/shell/{GameSelector,MiniProfile}`, `data/mock.ts`, `hooks/{useOverlaySandbox,useRiotClient}`, `pages/{Home,PatchNotesPage}`. Nothing was deleted. PR #41 still changes `Home.tsx`.

## 23. Temporary implementations

`create_all` instead of versioned migrations; the hashing embedder; collectors in the web process; the unofficial OP.GG
API; Edge TTS; Paddle sandbox; manually entered TFT state; the VALORANT preview.

## 24. Hardcoded sample statistics

| Where | What | Labelled for the user? |
| --- | --- | --- |
| `src/data/tftComps.ts` | comps, average place, top 4, win rate, lobby | on the TFT page yes, **on the dashboard no** |
| `src/overlay/tftState.ts` | default TFT state | only as default input |
| `src/valorant/preview.ts` | generated preview numbers | yes, "Preview data" badge |
| `src/engine/postMatchEngine.ts` `baseline()` | rank averages | "approx." |
| `src/overlay/mockLive.ts`, `src/data/mockBuild.ts`, `src/scouting/mock.ts`, `useLcuData` MOCK | previews and browser development | not used with a real client |

## 25. Missing for production

Checks on pull requests; versioned database migrations; a tested backup; one shared Riot rate limiter; error monitoring;
an official statistics source; real TFT data; a visible "not endorsed by Riot Games" notice (none was found in `src` or
`index.html`); confirmation of Riot product approval; a privacy policy and account deletion on `main`; a decision about
the points below.

## Riot policy review

Read on 2026-12-22. This is a developer's reading, not legal advice.

| Id | Rule | RiftSense today |
| --- | --- | --- |
| P1 | [TFT policy](https://support-developer.riotgames.com/hc/en-us/articles/22698732381587-Teamfight-Tactics): no real-time data during the game and no suggestions based on the player's current game state | `tftEngine.ts` pivot and economy advice in the overlay |
| P2 | [LoL policy](https://support-developer.riotgames.com/hc/en-us/articles/22698698001939-League-of-Legends): an app must not dictate decisions | "push towers together" (`macro.ts:73`), "Uzmite Barona" (`live_coach.py:191`), in-game AI answers. PR #41 replaces the macro commands with facts |
| P3 | Same page: no win rates for augments or Arena items | the OP.GG Arena data path has to be checked on screen |
| P4 | [General policy](https://developer.riotgames.com/policies/general): register the product, have new features reviewed, show the notice, charge only when approved, keep a free tier | approval unknown, notice missing |

Riot's pages do not say whether match data may be used to train a model, or whether recordings may be analysed. Ask Riot
in writing before doing either.

## Review of `feature/tft-post-game-coach`

It is based on the current `main` and merged here without conflicts. It keeps only the player's own final stats,
validates every row, removes duplicates and says that its advice is a rule-based prompt. Nothing had to be changed.
RiftSense Intelligence reads its journal without modifying it.
