# Patch update system

New League of Legends and Teamfight Tactics data reaches the app without a new version of the app. A job finds and
checks it, a person publishes it, the app downloads it. Nothing is published on its own.

```
GitHub job (twice a day)          RiftSense server                 App
find, download, build     --->    store, show, review      --->    download, check, use
compare, test, report             publish / roll back              keep old patches
```

## Data and code are separate

| | Data update | App update |
| --- | --- | --- |
| Holds | Numbers, names, formulas as data, descriptions, picture versions | Rules of the simulator, screens, analysis |
| Format | JSON, checked against a strict schema. Nothing in it is ever run | Signed installer |
| Way | Dashboard, then the app's own download | Tag and `release.yml` |
| When | Every patch and hotfix | Only when the code changes |

A data update can switch a mechanic off or allow one whose new description a person has read. It can never add a rule.
If a pack needs a newer app (`PACK_FORMAT`), older apps leave it out and keep what they have.

## The twelve steps

| Step | Where |
| --- | --- |
| 1. Check the permitted sources | `scripts/gamedata/files.mjs`, `SOURCES`: https and four hosts only, also after a redirect |
| 2. Look for new versions | `pipeline.mjs`, `detect`: Data Dragon and the build number of the game files. A hotfix is a higher build of the same patch |
| 3. Download | A folder for each build, so files of two builds never mix |
| 4. Validate the schema | `src/intelligence/gamedata/schema.ts`: unknown, missing or wrong fields stop the update |
| 5. Compare with the version before | `pipeline/diff.ts`: field by field, against the newest published release or the data in the app |
| 6. Find changed mechanics | Fingerprints, see below |
| 7. Invalidate results | See "What happens to stored results" |
| 8. Regression tests | All tests of the app's code, and the data checks in `pipeline/checks.ts` |
| 9. Check the models | `pipeline/models.ts`: simulators, item recommendations, sampled statistics |
| 10. Change report | `pipeline/report.ts`: JSON for the dashboard, Markdown in the summary of the job |
| 11. Ready for review | The server stores the pack and the report. A failed test makes it "failed", which cannot be published |
| 12. Publish | A person, on the dashboard, after accepting every open point |

## What is covered

| League of Legends | Source | State |
| --- | --- | --- |
| Champions, stats, abilities, passives, damage formulas | game files | all champions |
| Items, runes, summoner spells | game files, Data Dragon | yes |
| Camps and objectives | game files | health, damage, resistances, gold and experience at the first spawn |
| Experience, respawn time, kill gold | game files | yes |
| Icons | Data Dragon | version and checksum of every picture; the pictures stay on Riot's server |
| Patch notes | Riot | link, and names of headings as a cross-check |
| Spawn times, dragon, Baron and jungle buffs, growth of monsters | **not public** | only in compiled scripts. Listed as a known gap |

| Teamfight Tactics | Source | State |
| --- | --- | --- |
| Sets, units, costs, traits, items, components, recipes, augments, icons | game files, Data Dragon | yes |
| Unit stats and abilities | game files | set 17. **Set 19: Riot has not published them**, so names and costs only |
| Shop odds, streak gold | game file | yes |
| Pool sizes, XP, stage damage, other economy | **not public** | written by hand in `src/intelligence/tft/rules.ts`, with a source for each table |
| Combat rules | code | `src/intelligence/tft/combat.ts` |

A new set without written rules can be published, but the app does not offer it until somebody adds the rules.

## Changed mechanics

Every ability, item, rune, unit and trait has a fingerprint of its description, the names of its values and the shape of
its formula. The numbers are not part of it.

- **Only numbers changed:** the new numbers are used.
- **The fingerprint changed:** the app shows the new data but does not simulate the mechanic. It says so, and the
  dashboard lists it. Nobody and nothing guesses what the new text means.

A person then has three choices. *Approve* means "I read it, and the rule in the app still fits"; it holds for exactly
that fingerprint. *Leave it off* publishes the rest. If the rule has to change, that is code: change it with its hand
calculated test, accept the fingerprint (`scripts/theory/review.mjs --accept`, `scripts/tft/review.mjs --accept`) and
release the app.

Patch notes are never turned into numbers or rules. Only the headings are read. A name in the notes without a change in
the data becomes an open point.

## Old matches keep their patch

- The content of a release never changes. A correction of the same patch is a new revision.
- Older patches stay published next to the new one. A new patch never replaces them.
- Every match keeps its patch and its TFT set. Its details use the definitions of that patch. When the app does not
  have them, TFT names come from another patch of the same set and the screen says so; another set is never used.
- "First finished item" uses the shop of the patch of the match, from Data Dragon's own copy of that patch. Without it
  the value is "not available".
- A set or patch that is not known is an error, never the nearest one.

## What happens to stored results

| Result | After an update |
| --- | --- |
| Server caches of "the newest patch" | cleared when something is published or rolled back |
| Tier list, builds, comparison with the division | kept per patch; "outdated" on the dashboard until enough matches of the new patch are sampled (`GAMEDATA_MIN_PATCH_GAMES`) |
| Simulations on the screen | calculated again |
| Saved simulations | never rewritten. When the data of *their* patch was corrected in something they use, they get a note |
| Match analyses | belong to the patch of the match, so a new patch does not touch them |

## The dashboard

`https://<server>/admin/gamedata`, with the `ADMIN_API_KEY`. The key stays in that browser tab until it is closed.

It shows the current version, available updates, their status, sampled statistics and the history. A release shows its
changed champions, items, TFT units and the rest, failed tests, models and steps.

**Publish** needs every open point accepted. **Reject** closes a release for good. **Switch off a mechanic** works on a
published release too, for a rule that turns out to be wrong.

**Roll back** takes a line (League of Legends, or one TFT set) to any release that was out before, or to the data in the
app. Everything newer is taken back, nothing is deleted, and it can be published again. The app follows at its next check.

## The app

`src/intelligence/gamedata/updater.ts` asks for the list 15 seconds after the start and every 3 hours, never during a
match. It downloads current data and corrections of the shipped patches at once, and other patches when somebody opens
them. Each pack is checked by checksum and schema, on arrival and at every load from the disk. If anything fails, that
line stays as it was. Without the server the app uses what it has, at the least the data it was built with.

Files: `localdb/gamedata_index.json` and `localdb/gamedata_<checksum>.json`. The overlay reads the same files.

## Setting it up

1. Make a long random key (24 characters or more), different from `ADMIN_API_KEY`.
2. Server: `GAMEDATA_WORKER_KEY` = that key. `ADMIN_API_KEY` has to be set as well.
3. GitHub, Settings > Secrets and variables > Actions: secret `GAMEDATA_WORKER_KEY` = the same key.
   Another server than the default: variable `GAMEDATA_API_URL`.
4. Actions > Game data > Run workflow. Then open the dashboard.

Without the secret the job ends without doing anything. The key can only hand in releases; it cannot publish.
The two tables are created when the server starts.

## Running it by hand

```
node scripts/gamedata/pipeline.mjs --out out                     # against the data in the app, nothing is sent
node scripts/gamedata/pipeline.mjs --out out --patch 16.24 --folder 16.24
node scripts/gamedata/pipeline.mjs --out out --upload [--force]  # needs GAMEDATA_API_URL and GAMEDATA_WORKER_KEY
```

Behind a proxy set `NODE_USE_ENV_PROXY=1`. The exit code is 1 when a build or a test failed.

## Tests

- `scripts/tests/gamedata.test.ts`: sources, schema, comparison, report, changed mechanics, download, damaged files, offline use, rollback, old patches.
- `backend/tests/test_gamedata.py`: keys, damaged packs, review, publishing, revisions, rollback, manifest, dashboard page.

Tried on real data: 16.23 to 16.24 (28 changes, 6 changed mechanics), a hotfix build of 16.24 (no change, so no
release), sets 17 and 19, publishing, and the download in a browser build of
the app. Rolling back is covered by the tests only.

## Not checked

- The Windows app itself, and the job on GitHub with the real server.
- The patch notes reader against the live page: the site was not reachable where this was built. If it fails, the report
  says that nothing was cross-checked.
- Simulated numbers against the live game, as before ([RIFTSENSE_THEORY.md](RIFTSENSE_THEORY.md), [TFT_INTELLIGENCE.md](TFT_INTELLIGENCE.md)).
- Other screens with their own fixed lists (for example sample TFT compositions on the dashboard) are not part of this system.
