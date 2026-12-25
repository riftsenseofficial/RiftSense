# Vision accuracy

State on 2026-12-25. **The accuracy on real recordings is not known well enough to state a percentage.** Drawn pictures show that
the code works; they say nothing about real games and are never counted as accuracy.

## What is known

| | Source | Result |
| --- | --- | --- |
| TFT round, level, XP, gold, health | Earlier phase: 48 pictures of **one** real recording, compared by eye | No wrong value; hidden ones stayed empty |
| TFT place at the end | Earlier phase: one real picture | Right |
| All of LoL | Drawn pictures only | **Never checked on a real recording** |
| Values confirmed in the new dataset | None yet | 0 recordings, 0 values |

The two TFT rows are from [RIFTSENSE_VISION.md](RIFTSENSE_VISION.md) and were not repeated in this phase.

## How to measure it

In the app: Match history, a match, Video Review, add the recording, **Diagnostics**.

1. Choose the game and a moment, then "Check this picture". It shows the original and the marked picture, the text that was read, values,
   confidence, found objects, time, processor, memory and graphics card.
2. For each value choose "Right", type the real value, or say "Not on the screen". Say if the video is drawn.
3. "Compare with all confirmed values" reads every confirmed place again with the current module. Real and drawn videos are counted apart.
4. "Export the report" saves everything as JSON.

The answers are kept in the dataset on this computer (`vision/dataset` in the app data folder) and nothing is uploaded. A value whose place was not found counts
as not read, so it cannot make the result look better. A recording once marked as drawn stays drawn.

**Limit:** the comparison covers text (time, KDA, gold, level and so on). Champions, items and units on the picture are shown with
their confidence but are not yet compared with confirmed values here. Units have their own check under "Teach unit names".

A useful first set: at least 3 recordings per game, 30 pictures each, from different matches and HUD sizes.

## State of the Diagnostics screen

The module side passes its tests (3 new, 92 in all, 1 skipped). The screen passes the type check, but **has not been opened in the real app yet**.
