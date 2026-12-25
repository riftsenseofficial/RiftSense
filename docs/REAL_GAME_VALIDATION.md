# Validation with real games

State on 2026-12-25. **No real match was checked in this phase.** The Riot key on the laptop has expired (401), the production
server has none (503 `no_key`), and there is no recording of LoL or TFT on the laptop. Everything below was checked with matches
made for the tests in the format of Riot's API.

## League of Legends

| Part | State | Evidence |
| --- | --- | --- |
| Reading matches and timelines, player's place in the match | Verified on test data | Numbers in the app equal the made-up match |
| Champion, items, runes, role | Verified on test data | `npm run test:coach` |
| Gold, objectives, deaths with their times | Verified on test data | In the app: −5 600 gold, dragon 15:00, Baron 25:00, death 14:20 |
| Jungle numbers, training goals, player memory, comparison of periods | Verified on test data | Unit tests, coach page in the app |
| Missing timeline, empty history, service down | Verified on test data | The app says what is missing |
| The same with a real account | Blocked | Needs a Riot key |

## Teamfight Tactics

| Part | State | Evidence |
| --- | --- | --- |
| Ranked and set kept apart | Verified on test data | 9 ranked matches; normal games are not mixed in |
| Average place, top four, first places | Verified on test data | 4.33, 44 %, 11 %, counted again from the source |
| Final units, items, traits, level, gold | Verified on test data | Unit tests |
| Composition library, planner, economy and probability tools | Verified that they open and count | Examples carry the label "Example data" |
| Coach for TFT inside the app | Partial | Unit tests pass; not asked in the real app |
| The same with a real account | Blocked | Needs a Riot key |

Riot's TFT policy page was read on 2026-12-22 (support-developer.riotgames.com, "Teamfight Tactics"). The simulator and
the video review stay closed during a match. The in-game overlay shows only the composition the player chose and fixed tables.

## Values that are not from the player

| Where | What | How the user sees it |
| --- | --- | --- |
| `src/data/tftComps.ts` | Example compositions | "Example data" |
| `src/valorant/preview.ts` | VALORANT preview | "Preview data" |
| `src/overlay/mockLive.ts`, `src/scouting/mock.ts`, `src/data/mockBuild.ts` | Overlay test and preview | Only in the test and preview |
| `src/hooks/useLcuData.ts` | Sample data | Only in a browser, never in the app |
| `src/paywall/Previews.tsx` | Pictures of the packages | Plan page |
| `postMatchEngine` | Averages per rank | Approximate community values, **not measured by RiftSense** |

## What is needed

1. A Riot key in `RIOT_API_KEY` (`.env.local`, `backend/.env`, and Render).
2. One finished LoL and one finished TFT recording, 1080p, MP4 or MKV.
