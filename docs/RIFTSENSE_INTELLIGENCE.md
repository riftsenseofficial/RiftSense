# RiftSense Intelligence

A modular layer for learning from **finished** games. It lives inside the existing app and server; there are no new
services. LoL comes first, then TFT. VALORANT and CS2 wait until this base is stable.

> The table shows what is built. A module marked "outline" must not be built from this outline before its
> specification arrives.

## Rules for every module

1. Unknown stays unknown. A missing value is `null` and listed in `missing`; it is never 0 or a guess.
2. Facts and conclusions are separate types. Conclusions are recalculated from current matches and never stored.
3. Every result carries its evidence, sample size, confidence, patch, version and a readable explanation.
4. AI is a replaceable producer behind an interface. Without AI, network or server the app still works.
5. Nothing gives advice from the state of a running game. Background work stops while a game is on.
6. Only the user's own data is stored. Other players count towards team totals and are then dropped.

## The twelve modules

| Module | Responsibility | Builds on | Without AI or network | State |
| --- | --- | --- | --- | --- |
| **RS Core** | Shared types, runtime validation, ids, patches, confidence | nothing | always works | **built** |
| **RS Data** | Bring in, check, merge and keep matches, timelines, files and static data | Core | keeps what it has | **built** |
| **RS Memory** | What is known about one user; corrections, goals, deletion | Core, Data | fully works | **built** |
| RS Vision | Observations from recordings of finished games ([docs](RIFTSENSE_VISION.md)) | Core, Data (`Recording`) | local module, closed during matches; a separate signed download | built; LoL not checked on real recordings |
| RS Brain | Choose what to analyse and combine producers (rules first, then an optional model) | Core, Memory | rules only | built: `coach/ask.ts` and the server's `llm_gateway.py` ([AI_COACH.md](AI_COACH.md)) |
| RS Theory | Deterministic fight, item, rune and build simulator per patch ([RIFTSENSE_THEORY.md](RIFTSENSE_THEORY.md)) | Core | works | Build Lab |
| RS Knowledge | Facts of one patch with source and version | Data (`StaticDataRegistry`) | last known version, labelled | game data updates built: `src/intelligence/gamedata` ([PATCH_UPDATE_SYSTEM.md](PATCH_UPDATE_SYSTEM.md)); the rest is an outline, brief cut off here |
| RS Coach | Turn conclusions into a few useful recommendations | Memory, Theory, Knowledge | rule texts | built: `src/intelligence/coach` ([AI_COACH.md](AI_COACH.md)) |
| RS Voice | Ask Coach by voice, hear the answer, open pages; it decides nothing itself | Coach, Theory, `edge_voice.py`, `tts.py` | typed questions, text on screen; optional local speech | built: `src/intelligence/voice` ([RIFTSENSE_VOICE.md](RIFTSENSE_VOICE.md)); not checked with real providers |
| RS Replay | Moments of a finished match, from timeline and later Vision | Data | works from timelines | built: `coach/drills.ts` |
| RS Academy | Exercises and goals (`TrainingObjective`) | Memory, Theory | works | built: `coach/training.ts` |
| RS Evaluation | Measure whether results are right before users see them | Core | works | partly: [COACHING_EVALUATION.md](COACHING_EVALUATION.md) |

Dependencies go one way: Core, then Data, then Memory, then the rest. Core knows no game client, no UI and no AI provider.

### Where existing code belongs

| Module | Existing code to reuse |
| --- | --- |
| Data | `lcu/history.rs`, `riot.rs`, `player_profile.py`, `tftReview.ts` |
| Knowledge | `ddragon.ts`, `backend/app/services/meta*.py`, lesson packages in open PR #41 |
| Coach, Theory | `src/engine/coach/*`, `postMatchEngine.ts`, `backend/app/services/postgame.py` |
| Voice | `src/overlay/voice.ts` (in-game alerts), `backend/app/services/tts.py`, `edge_voice.py` |
| Brain | `backend/app/services/llm.py` |

## What is built

```
src/intelligence/
  core/     schema.ts (types + validation), ids, patch, confidence
  data/     adapters, store, transport (rate limit, retry, cache), jobs, staticData, records
  memory/   metrics, windows, analysis, memory
  lol/      League of Legends analysis and coaching, see LOL_INTELLIGENCE.md
  app/      connection to Tauri and React: storage, sync, benchmark, hook
```

`core`, `data` and `memory` contain no React and no Tauri, so the tests run them directly with Node.

### RS Core

The names from the brief exist as validated types: `PlayerProfile`, `PlayerIdentity`, `GameIdentity`, `MatchIdentity`,
`GamePatch`, `MatchSummary`, `MatchTimeline`, `GameEvent`, `VisionObservation`, `PlayerDecision`, `CoachingInsight`,
`CoachingEvidence`, `TrainingObjective`, `PlayerProgress`, `AnalysisConfidence`, `AnalysisJob`, `AnalysisResult`.

- `AnalysisResult` always has id, game, player, match, patch, time, evidence, confidence, analysis version, producer and explanation. `matchId` is `null` only for a result about several matches; those are listed in the evidence.
- Player identity is a set of aliases, because sources can report different PUUIDs for one account and Riot IDs change.
- Confidence is a level with reasons, not a percentage. There is nothing yet to calibrate a percentage with.

| Matches | Level |
| --- | --- |
| under 5 | insufficient |
| 5 to 9 | low: facts only, no conclusions |
| 10 to 29 | medium |
| 30 or more | high, unless the reference is only an estimate |

### RS Data

| Source | State |
| --- | --- |
| League client history and timelines | connected, runs in the background |
| TFT post-game journal | connected, read only |
| Riot Match-V5, timeline and TFT Match-V1 JSON | adapters built and tested; no automatic download yet |
| Files with that JSON | `fromJsonFile`, no screen yet |
| Manual match | `fromManual`, no screen yet |
| Recordings of finished games | file facts only; no video is read |
| Training data | hand-written only; Riot data is refused by the type |

- **Duplicates:** one record per match and player. Order of trust: Riot API, League client, file, journal, manual. A weaker source only fills gaps.
- **Deletion:** a deleted match is not brought back by a sync.
- **Errors:** a failed read or write is reported and changes nothing. A document from a newer app is not overwritten. Damaged records are set aside.
- **Limits:** 300 matches and 20 timelines per player, so files stay under the 2 MB limit.
- `SourceClient` (rate limit, retry, cache) is ready for the direct Riot path but nothing uses it yet. The existing Riot calls keep working as before.

### RS Memory

Windows: last 5, 10, 20, 50 and 100 matches, current and previous patch, current TFT set, current season. A window says
`partial` or `unavailable` with a reason. The current TFT set and TFT season have no source yet, so they are unavailable.

Only normal Summoner's Rift and standard TFT queues count. Remakes and other modes are listed as excluded.

| Output | Rule |
| --- | --- |
| Observation | average and number of matches |
| Strength or weakness | at least 10 matches, 10 % away from the reference and outside the player's own spread |
| Repeated mistake | at least 3 times and in 30 % of the last 20 matches that can be checked |
| Preference, playstyle | at least 10 matches and a minimum share |
| Progress | last 10 against the previous 10; "no clear change" when the difference is within normal variation |

The limits are RiftSense's own choices and have not been tested on real players yet; that is work for RS Evaluation. The
rank averages are the app's existing estimates, so such conclusions never get high confidence. Without a known rank
there is no comparison.

The user can read everything (`inspect`, `exportJson`), reject, confirm or rewrite a conclusion, state their own
preferences, delete one item or match, or delete everything. "Delete everything" removes the RiftSense Intelligence data.
It does not remove the separate TFT journal, the older `match_history` file or anything on the server.

The Memory page of the personal coach shows, saves and deletes it ([PLAYER_MEMORY.md](PLAYER_MEMORY.md)).

### In the app

`useIntelligenceSync` is mounted once in `App.tsx` and draws nothing. It loads on demand after the League client
connects: up to 100 matches the first time, then 20, plus up to 5 timelines each time and after every game. Data stays on
the computer. Setting `localStorage["riftsense:intelligence:off"] = "1"` switches it off.

## Running it on a laptop

`npm ci`, then `npm run test:coach` and `npm run build`. No GPU, database, key or AI is needed. A heavy model for
Vision or Brain would later be a separate optional process or server call that returns an `AnalysisResult`; the app must
treat it as absent by default.

## Limits set by Riot

- TFT: no advice from the current game state. LoL: do not dictate decisions. Intelligence therefore works only before and after games.
- Training a model on Riot data and analysing recordings are not covered by the pages we read. Get a written answer from Riot first.
- Sources and details are in [RIFTSENSE_TECHNICAL_AUDIT.md](RIFTSENSE_TECHNICAL_AUDIT.md).

## Next steps

1. The rest of the brief, from RS Knowledge on.
2. Merge or update PR #41 first; Coach and Knowledge should build on it.
3. A screen to correct single conclusions (reading and deleting exist).
4. RS Evaluation with real finished matches, before any conclusion is shown as advice.
5. Official TFT match download on the server, with one shared rate limiter.
