# TFT Intelligence (Phase 4)

Teamfight Tactics tools for before and after a match: own match history, economy, shop odds, items, compositions,
training boards, simulated fights and a positioning review. Rules and arithmetic only: no language model takes part in
any number, and the same input with the same seed always gives the same result.

Screens: **Teamfight Tactics > Training Lab**, and the match history at the top of **Post-game Coach**. The older
journal and JSON import below it are unchanged.

## Riot's TFT policy

Read on 2026-12-22: [Riot developer support, Teamfight Tactics](https://support-developer.riotgames.com/hc/en-us/articles/22698732381587-Teamfight-Tactics)
(updated 2025-03-07). The page does not mention simulators; how it was applied is our reading, not an approval by Riot.

| The policy | What was built |
| --- | --- |
| No dynamic information, scouting or advice from a running game | The Training Lab is closed from the loading screen to the end of a match. Matches are not downloaded during a game. Nothing reads a live board or shop. |
| No opponent tracking | The server sends back only the user's own row of a match, not the other seven. "Copies others hold" in the shop tool is typed by hand. |
| No win rates for legend augments; care with augment statistics | Augments appear only as names in the user's own match, when Riot sends them. No augment statistics anywhere. |
| Before a game: static content. After a game: analysis | Compositions come from the trait table and carry no win rate. The rest uses finished matches or boards built by hand. |

The older in-game TFT overlay gave pivot, economy and opponent hints. It now shows only fixed information: the comp the
player tracks, and a table of shop odds and XP. The hub simulator with those hints is closed during a match.

## Where things are

| Part | Place (`src/intelligence/tft/`) |
| --- | --- |
| Set data | `data/set17.json`, `data/set19.json`, loaded by `sets.ts` |
| Economy and shop rules of each set, with sources | `rules.ts` |
| Match history and averages | `history.ts` |
| Economy, seven strategies, projection | `economy.ts` |
| Economy review of a finished match | `review.ts` |
| Exact and simulated shop odds | `shop.ts` |
| Items: stats, effects, fit, alternatives | `items.ts` |
| Composition library, comparison, transitions | `comps.ts` |
| Boards | `board.ts` |
| Fight engine | `combat.ts` |
| What the fight engine covers | `coverage.ts` |
| Positioning review | `positioning.ts` |
| Saved boards, compositions, plans, round logs | `store.ts`, local collection `intelligence_tft` |
| Screens | `src/components/tft/lab/` |
| Tests | `scripts/tests/tftEconomy.test.ts`, `tftCoach.test.ts`, `tftCombat.test.ts` |

Match download: `GET /api/v1/players/tft/matches`, or `riot_tft_match_page` in the desktop app. The Riot key of the
server must have access to the TFT API. Without it the app says that the key has no access.

## Match history

- Players, sets and queues are never mixed; a patch filter narrows a set further.
- Rates carry a 95% Wilson interval, and every average says how many matches it comes from.
- Riot's data describes the **end** of a match. It has no rounds, no shop and no gold over time.

## Economy review

| Check | Needs |
| --- | --- |
| Gold left at elimination | Final match data |
| Late stabilization, spending while losing, missed interest, possibly early levels, possibly late levels, reroll spending | A round log of at least five rounds, typed by the user from a recording |

Without the log those six say "Needs data". The limits (for example 20 gold left) are RiftSense's own and are not
calibrated on matches. The seven strategies start from common timings, not measured ones; the user can change each of them
and the change is saved for that set and patch only. A projection assumes the results of the fights that the user picks.

## Shop odds

The chance for one champion is exact (a Markov chain over the copies found). Several champions at once are simulated with
100, 1000 or 10000 runs and a seed. The assumptions are listed on the screen. The game does not publish odds for 7-cost
champions, so they are refused rather than estimated.

## Fights

Fights work in **set 17 only**. The public game files do not have the champion stats and abilities of set 19, so set 19
has compositions, shop odds, economy, items and board geometry, but no fights.

- 12 champions: Leona, Rek'Sai, Cho'Gath, Jax, Gragas, Mordekaiser, Ezreal, Lissandra, Veigar, Briar, Talon, Karma.
- 6 traits: Brawler, Bastion, Vanguard, Sniper, Voyager, Conduit.
- 36 completed items are in the registry; Thief's Gloves is marked as not simulated.

A board with any other champion is refused. A trait or item that is not simulated is named beside the result. Each entry
in `coverage.ts` and `items.ts` is "verified" (the numbers and the rule come from a source) or "with an assumption" (the
assumption is shown). "Verified" does not mean compared with a real fight: **no result was checked against the game client**.

Left out of every fight: attack wind-up and projectile travel, augments, set mechanics, effects carried over from earlier
rounds. All results are labelled as estimates, with the interval of the runs.

## Positioning review

It works on board A, built by hand (also from a recording of a finished match). Geometry checks cover carry exposure,
tank placement, front line, back line protection, clustering, area damage and first targets. With a simulated board B it
also fights single moves, swaps and the mirrored board with the same seeds. A move is shown as better only when its whole
interval lies above that of the original board. It is better against that board B, not in general.

RiftSense does not read boards from a video. The user builds them.

## Sources

| Data | Source |
| --- | --- |
| Set 17 champions, traits, items, shop odds | CommunityDragon 16.24 (character files, map22) |
| Set 19 champions, traits, items | Data Dragon and CommunityDragon 16.24, public set 19 pages |
| XP, pool, set changes | Riot patch notes 16.1, 17.1, 19.1, 19.2 |
| Gold, streaks, mana, experience | League wiki TFT pages, tftips.app specifications |
| Roles and mana per attack | Riot, "Roles Revamped and Item Changes" |
| Shop odds and pool cross-check | tftacademy.com, tftanalytics.com |

Where sources disagree, `rules.ts` keeps the note and the screen shows it: the start of streak gold (third round on the
wiki, second on tftips.app) and the level 7 odds of set 19.

## Adding a set or patch

A new patch of a known set arrives as a data update ([PATCH_UPDATE_SYSTEM.md](PATCH_UPDATE_SYSTEM.md)). A new set also needs
its rules, which are code:

1. `node scripts/tft/build-set.mjs full <set> <patch>` when the game files have the champions (set 17 was
   `full 17 16.24`), or `names <set> <Data Dragon version>` when only names and traits are public (`names 19 16.24.1`).
   `icons 17 16.10.1` adds pictures of an older set. Behind a proxy set `NODE_USE_ENV_PROXY=1`.
2. Add an entry to `rules.ts` with a source and a trust level for each table. Nothing is inherited from another set.
3. Register the file in `sets.ts`, and move `CURRENT_SET` when the set goes live.
4. For fights, add champions and traits to `coverage.ts` one by one, each with a test worked out by hand,
   then `node scripts/tft/review.mjs --accept`.
5. `npm run test:coach`.

## Not checked

The Windows build, a real TFT match through the League client, a server key with TFT access, and any fight against the
real game.
