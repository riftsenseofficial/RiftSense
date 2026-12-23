# RiftSense Theory (Phase 3)

A deterministic simulator of League of Legends fights, builds and runes. It is the **Build Lab** tab on the Tier List &
Champions page. The same input always gives the same number. No language model takes part in any calculation.

It is a learning tool for between matches. The tab is closed from the loading screen to the end of a match, and nothing
reads a running game.

Formulas: [COMBAT_FORMULAS.md](COMBAT_FORMULAS.md). What is and is not simulated: [CHAMPION_COVERAGE.md](CHAMPION_COVERAGE.md).

## Where things are

| Part | Place |
| --- | --- |
| Data of one patch: champions, abilities, items, runes | `src/intelligence/theory/patches/<patch>.json` |
| Builder of that data | `scripts/theory/build-patch.mjs` |
| Formulas from the game files | `formula.ts` |
| Fight engine | `engine.ts` |
| Rules of items, runes, champions | `items.ts`, `runes.ts`, `champions.ts` |
| Coverage and reviewed fingerprints | `coverage.ts`, `reviewed.ts` |
| Legal builds and rune pages | `legality.ts` |
| Results, Monte Carlo, gold, power spikes | `evaluate.ts` |
| Build search | `optimize.ts` |
| Nocturne scenario, comparison of styles | `scenarios.ts` |
| Saved simulations | `saved.ts`, local collection `intelligence_simulations` |
| Screens | `src/components/theory/` |
| Tests | `scripts/tests/theoryEngine.test.ts`, `theoryLab.test.ts` |

The patch data and the engine load only when the tab is opened.

## Data

Numbers and formulas come from the game's own files, unpacked per patch by CommunityDragon. Data Dragon gives the shop,
names and maps. Nothing is typed by hand. Where the two disagree the game file is used and the difference is stored under
`conflicts` in the patch file (16.24: Nocturne R and Volibear Q cooldowns, Jax Q and Xin Zhao W and E mana costs, attack
damage per level).

Some timings and rules are not in the files and come from the League wiki:

| Champion | From the wiki |
| --- | --- |
| Master Yi, Warwick | Q hits every 0.231 s; Q lands after 0.264 s |
| Jax | Empower waits 10 s for the next attack |
| Diana | W has no cast time (the files say 0.25 s) |
| Viego | Q takes 1.4 attack wind-ups, R 0.5 s |
| Jarvan IV | Q takes 0.4 s |
| Trundle | R heals for the damage before magic resist |
| Xin Zhao | 5 s for each of the three empowered attacks |
| Vi | R does not give the Blast Shield |

A few champions, Volibear among them, have no attack wind-up in the files: 30% of the attack period is used.
The Build Lab lists all of these as assumptions.

## When a new patch comes out

New numbers arrive as a data update, without a new version of the app ([PATCH_UPDATE_SYSTEM.md](PATCH_UPDATE_SYSTEM.md)).
The steps below move the data *inside* the app, and are needed when a rule has to change:

1. `node scripts/theory/build-patch.mjs 16.25`
2. `node scripts/theory/review.mjs 16.25` lists every mechanic whose description or formula changed shape.
3. Read those, correct the rule and its reference test, then run the same command with `--accept`.
4. Add the patch to `LOADERS` in `patches.ts`, newest first.
5. `node scripts/theory/coverage-doc.mjs`, then `npm run test:coach`.

New numbers need no code. A mechanic whose description changed is switched off until step 3, so an old rule is never used
quietly. The Build Lab tells the user when the game is on a patch whose data is not published yet.

## Results

- **Enemy standing still:** when it runs out of health the same enemy stands there again, so damage is not cut short.
  Time to kill comes from a separate run that ends at the first death.
- **Enemy fighting back:** a real fight. It ends when one side dies, so total damage then says little: compare the time
  to kill and the health left.
- **Damage range:** average critical strikes, none, and every possible one.
- **Monte Carlo:** 400 fights with rolled critical strikes and a fixed seed.
- **Stats for the gold:** price of the same stats as basic items. Effects are not in it.
- **Illegal builds** get the reason and no number.

## Build search

Weak items are dropped first, alone and next to the best items. Builds then grow one item at a time and only the best
14 are kept at each step. The best finished builds are improved by swapping single items. Every build is simulated at
most once. This is not proof of the best build: the screen says how many of the possible combinations were simulated. A
test compares it with a full search on a small pool, where it stays within 2%.

The answer is several builds: the best for the goal, then tougher, more burst, more sustained damage, cheaper and
different ones, each with what it wins and loses.

## Nocturne scenario

Level 16, 10 seconds, Lethal Tempo, against Volibear with Trinity Force, Plated Steelcaps and Spirit Visage. The given
build (Kraken Slayer, Blade of the Ruined King, Navori Flickerblade, Lord Dominik's Regards) is legal on 16.24. Every
alternative has four items for at most the same 12,150 gold.

| Build | Volibear, DPS | Tank, DPS | Low health, DPS | Duel, health left |
| --- | --- | --- | --- | --- |
| Given build | 1,030 | **1,018** | 1,235 | **81%** |
| Bruiser | 589 | 465 | 762 | 71% |
| Critical strike | 998 | 886 | 1,255 | 67% |
| On-hit | 1,002 | 916 | 1,256 | 64% |
| Damage and lethality | 892 | 742 | 1,178 | 67% |
| Best found without a style | **1,096** | 953 | **1,301** | 67% |

The last row is Fiendhunter Bolts, Yun Tal Wildarrows, Lord Dominik's Regards and Kraken Slayer. Yun Tal counts as fully
stacked, which favours the builds that use it. The rest of the rune page, the enemy's items and the level are our choice
and can be changed in the Build Lab.

## Limits

- Thirteen champions have abilities: Nocturne, Volibear, Kayn, Master Yi, Naafiri, Warwick, Jax, Diana, Viego, Jarvan IV,
  Trundle, Xin Zhao and Vi. All others only attack.
- One against one, both in range. No movement, positions, minions, summoner spells or allies.
- Abilities are used as soon as they are ready, in a fixed order per champion. A good player can do better.
- Critical strikes are independent. The game evens out streaks, which this does not copy.
- Levels 1 to 18. Since season 2026 a top laner can go higher through the role quest; that is not simulated.
- Results were compared with calculations by hand, not with the live game.
