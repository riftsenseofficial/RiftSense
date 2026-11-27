# RiftSense: Step 8 patch

Drop-in patch. Copy `src/`, `src-tauri/`, `overlay.html`, `scripts/`, `branding/` over your project (later steps overwrite earlier files), then merge `final/tauri.conf.json` or run the branding script. **No new npm packages and no new Rust crates.**

## 1. Branding
| File | What |
|---|---|
| `src/components/brand/RsEmblem.tsx` | RS emblem (SVG, Emerald `#10B981`) + `Rift` (`#F8FAFC`) `Sense` (`#10B981`) wordmark |
| `src/components/TitleBar.tsx` | uses the logo (top-left) |
| `src/components/brand/gameArt.ts`, `GameArt.tsx`, `GameCard.tsx` | 4 original card illustrations (rift crystal, TFT board + orbs, shard reticle, radar blueprint); no game logos or characters |
| `final/tauri.conf.json` | `productName` and window `title` = `RiftSense` |
| `scripts/apply-branding.ps1` | patches ONLY productName + window title (+ `<title>` in index.html / overlay.html) in your existing files, with `.bak` copies |
| `branding/rs-emblem.svg`, `rs-emblem-1024.png` | icon source. `npm run tauri icon branding/rs-emblem-1024.png` generates every icon size |

The `identifier` is unchanged on purpose (changing it moves the app-data folder and resets the cached Data Dragon data / settings).

## 2. Official icons everywhere
* `services/ddragon.ts`: `getAllChampions()`, `getAllItems()` (Summoner's Rift shop only), `getChampionDetail(slug)` (ability icons), TFT loader (`tft-champion.json` + `tft-item.json`, lazy, cached per patch), `statShardIconUrl()`. Cache key bumped to `v3` (old caches are pruned automatically).
* `hooks/useDDragon.ts`: new `perkIcon(id)` (runes AND stat shards). The import panel's shard slots used to be blank squares.
* `hooks/useTftDragon.ts` + `components/tft/tftUi.tsx`, `HexBoard.tsx`, `CompCard.tsx`, `ComponentBar.tsx`: real TFT unit portraits, completed-item icons and component icons. Matching is by name, because Riot's TFT ids change every set.
* Home > Recent Sessions: champion / TFT unit portrait (`Session.championId`, `Session.unitName`).
* Overlay: `GoldSpikeBar` and `TrinketAlert` show the item icon (the engine now returns `itemId` on the trinket alert).
* Already real images before this step and unchanged: draft slots, smart bans, top-3 picks, import panel, My Profile. New `EnemySlots` adds the enemy team to Live Draft.
* Offline / unknown id: a neutral empty tile, never initials or generic glyphs.

## 3. Tier List and Champions tabs (`LolPage.tsx`)
Live Draft | **Tier List** | **Champions** | In-Game Overlays | My Profile.
* **Tier List**: Role (All/Top/Jungle/Mid/ADC/Support) + Rank filters, S+/S/A/B badges, portraits, Win/Pick/Ban rate, counter icons, sortable. Click a row to open the detail page.
* **Champions**: search + role filter grid of every champion, plus an **Items** sub-view (all Summoner's Rift items, searchable). Click to open the detail page.
* **Detail page**: recommended runes (tree + keystone + shards, all with icons), summoner spells, skill order (`Q > E > W` with ability icons + level-by-level strip), starter / core / situational items, strong-against / weak-against, and **Import Build to Client** (same pipeline as Auto-Import: runes + item set, spells during champ select).

### Read this: what is real and what is not
* Riot publishes no win / pick / ban rates, so **the Tier List numbers are a SAMPLE dataset** (deterministic, derived from the curated profiles) and are labelled `Sample meta (not live stats)` in amber. To show real numbers, open **Data source** and paste the URL of a JSON feed (schema at the top of `services/metaStats.ts`). Tiers are computed relative to role + rank when the feed has none. A broken feed falls back to the sample with a visible warning.
* Skill order is community-standard max priority: curated for ~45 champions, archetype default for the rest (labelled "typical").
* Runes / items are the archetype template (the same engine as Live Draft, with no matchup input), filtered against Data Dragon; counters are hand-curated.
* TFT comps in `data/tftComps.ts` are still the sample set from Step 6. Units that don't exist in the current TFT set show a neutral tile.
* Stat-shard icon file names (`perk-images/StatMods/...`) are from memory; if one 404s the tile stays blank.

## 4. Accurate RAM (`src-tauri/src/perf.rs`)
`get_app_memory_mb` now returns the **private working set** of the app plus its WebView2 process tree on Windows: `K32QueryWorkingSet` page walk, counting only non-shareable pages (the number Task Manager calls "Memory (private working set)"), so shared system DLL pages are no longer counted once per process. Hand-declared kernel32 FFI, no new crate. 5-second cache. Processes that cannot be opened are skipped (they are never estimated from the shared-inflated figure). Non-Windows builds keep the old sysinfo sum.

## Verification (honest)
Not compiled here (no network for npm / cargo). Done: strict `tsc` over the merged tree with stub typings (zero errors in new/changed files), `rustfmt --check`, a type-check of the Windows FFI module, and Node tests for tiering, skill plans, neutral builds and feed parsing. Visually checked in Chromium: the emblem, the title-bar wordmark and the four card illustrations. **Not tested on a real Windows machine**: the RAM figure (compare with Task Manager > Details > "Memory (private working set)" for `RiftSense.exe` + `msedgewebview2.exe`) and live Data Dragon fetches.
