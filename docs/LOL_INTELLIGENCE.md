# League of Legends Intelligence (Phase 2)

Post-game analysis of the user's own finished Summoner's Rift matches. It is part of the existing app: the tabs under a
match in **Match History**. It is built from rules only: no language model, no new service, nothing from a running game.

## Where things are

| Part | Place |
| --- | --- |
| Match model with ten players | `src/intelligence/lol/model.ts`, `normalize.ts` |
| Timeline: phases, fights, swings, shop visits, story | `timeline.ts`, `map.ts` |
| One analyzer per metric | `analyzers.ts`, common rules in `metric.ts` |
| Report of one match | `analyze.ts` |
| Player style | `style.ts` |
| Summary, priorities, goals, answers | `coach.ts` |
| Loading, storing, background analysis | `service.ts`, `store.ts`, `src/intelligence/app/index.ts` |
| Screens | `src/components/lolcoach/`, `src/hooks/useLolCoach.ts`, tab row in `src/pages/ProfileTab.tsx` |
| Server | `GET /api/v1/players/match/{id}/full` (`backend/app/services/player_profile.py`) |
| Desktop | `riot_match_full` (`riot.rs`), two read-only client paths for `lcu_read` (`lcu/importer.rs`) |
| Tests | `scripts/tests/lolIntelligence.test.ts`, matches in `lolFixture.ts` |

## Data

1. **Opening a match:** stored copy, then Match-V5 + timeline through the RiftSense server, then the League client. A
   stored client copy is replaced by Riot's when that answers within 6 seconds.
2. **Background:** after the existing history sync, up to 20 own matches without an analysis are read from the League
   client, one after another. It never uses the Riot key and stops when a game starts.
3. **Stored locally:** numbers of up to 300 matches per player, and the newest 12 matches in full (at most 1.8 MB).
   Those 12 can be reviewed while League is closed. Deleting a match or a player deletes the analysis too.

Names, Riot IDs and PUUIDs of the ten players are removed on the server and again in `normalize.ts`; the analysis only
knows participant numbers. Values a source does not give are `null`. A participant number is only accepted when the
champion fits.

Reused: Account-V1 and the local history (who the player is and which matches are theirs), Match-V5, its timeline and
Data Dragon (names, icons, which items are completed). League-V4 is not used here: Riot gives no averages per rank, and
the app's own rank averages are estimates. Recordings can be linked in RS Data, but nothing reads them yet.

## Rules of every metric

A result has id, label, value, moment, baseline, evidence, confidence, explanation and improvement. Without enough data the
value is `null` and the explanation says what is missing.

- **Baseline:** the average of the last 20 earlier matches in the same role, from 5 on. Before that, the direct opponent
  where it makes sense. Later matches never count, so a match is not compared with its own future.
- **Better or worse than usual:** outside one standard deviation and at least 5 % away from that average.
- **Confidence:** *Measured* (counted from events or final statistics), *Sampled* (read from one-minute samples),
  *Estimated* (depends on a rule of ours). Samples are never interpolated; the nearest one must be within 30 seconds.
- **Role:** not trusted when Smite contradicts it or two players of the team have the same one. Role metrics are then left
  out and the user can choose.
- **What the player could know:** every timeline event is marked as *involved*, *announced to all* or *known only after the
  game*.

### Jungle

| Asked for | Built as | Limit |
| --- | --- | --- |
| First clear | Jungle CS at 4:00 against the enemy jungler | Camps and their order are not recorded |
| Time farming, downtime | Minutes with 4+ CS; minutes without CS, kill, objective or death, until 20:00 | Recall, warding and pressure look like downtime |
| Ganks, counter-ganks | Lane fights with a kill before 14:00 that name the player | Ganks without a kill are invisible, so counts are "at least" |
| Resource efficiency | Jungle CS per minute | |
| Counter-jungling, invasions | Enemy jungle CS; kills minus deaths in the enemy jungle | Areas are approximate |
| Objective, dragon, Baron participation; control | Named in the event; share taken by the team | Zoning without hitting is not recorded |
| Smite | Number of casts and stolen objectives | When and on what is **not available** |
| Deaths before objectives | Enemy epic monster within 60 s after a death | Order, not cause |
| Gold, XP, CS at 10:00 and 15:00 | Difference to the direct opponent | |
| Kill to objective, use of a lead | 60 s window; team gold from 15:00 to 25:00 with a lead of 1500 | |
| Recall timing | Shop visits not shortly after a death | Recalls are not recorded |
| Team fights | 3+ kills close together with 6+ named players | A fight without kills is invisible |
| Target selection | **Not available** | Needs video |

### Other roles

All roles get the lane differences, kill participation, deaths, objectives, team fights, conversion and shop visits.

| Role | Also | Not available without video |
| --- | --- | --- |
| Top | CS per minute, Teleport casts, side turrets without help | Wave management, trading, side lane pressure |
| Mid | CS per minute, damage per gold, roams, kills with the jungler | Lane priority, wave management |
| ADC | CS per minute, damage share, damage per gold, first item | Positioning, target selection, damage uptime |
| Support | Vision, wards before objectives, roams, bot lane gold | Engage decisions, peel |

## Player style

Eleven dimensions in natural units (for example "CS per minute"), not marks out of 100. Each shows its formula, source,
number of matches and a 95 % interval, from 10 matches on, over the newest 50 in the role. From 20 on it says whether the
last 10 differ clearly from the 10 before. Mechanical consistency is *not available*. "Use of advantages" covers one part
of macro play only. Build preference is shown on the Build tab: usual final items on the champion, from 3 stored matches.

## Coaching

- **Priorities:** at most three metrics that are worse than usual or beyond a fixed limit. Only one per group of nearly
  equal metrics.
- **Repeated mistakes:** a limit crossed in at least 3 matches and 30 % of the last 20; 10 matches needed.
- **Goal:** the first priority as a number the player already reached in at least a quarter of recent matches. It is
  measured over the next five matches in that role.
- **Questions:** the eight from the brief, answered from events and stored values, or with what is missing. "Which champion"
  only covers champions with 5+ own matches, with an interval for the win rate.
- **Decisions:** only deaths before objectives, deaths alone against several on the enemy half, and kills followed by an
  objective. They are prompts to look again: reasons and vision are not in the data.

The fixed limits (800 gold, 700 XP or 15 CS behind, 3 deaths per 10 minutes, 1500 gold lead, the phases at 14:00 and
25:00) are our own choice and not yet checked against many matches.

## States

Loading; server and client not reachable; match not found; Riot limit; incomplete data; remake; unsupported mode; no
timeline; unclear role; too few matches. There are no sample values anywhere.

Supported queues: 400, 420, 430, 440, 480, 490 and 700.

## Tests

`npm run test:coach` contains the ten requested cases (death before an objective, early lead lost, high kills with few
objectives, the reverse, no timeline, incomplete data, remake, duplicate, wrong role, unsupported queue) and tests for
privacy, equal results from both sources, storage, deletion, offline use and the background job.

Not tested: a real League client and the Windows build. The client's match and timeline format follows what the existing
importer already reads; fields it lacks become "not available".

## Open

- Video metrics need RS Vision.
- Tone and limits should be reviewed by good players per role (RS Evaluation).
- Matches of other players are not analysed here: comparison and goals need the user's own history.
