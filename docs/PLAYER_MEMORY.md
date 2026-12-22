# Player memory

Everything the personal coach remembers is on the player's computer. The server stores no matches, conversations or
preferences of it.

## Two kinds of memory

**What the player says**: preferences, conversations, goals, choices in exercises. Stored in the collection
`intelligence_coach` (`src/intelligence/coach/store.ts`).

**What the matches show**: never stored as a conclusion. It is worked out from the saved matches every time. So the two
cannot be mixed up, and a deleted match leaves nothing behind.

A preference is always checked against the matches (`preferences.ts`):

| Verdict | When |
|---|---|
| Your matches agree | A clear difference in favour of it |
| Your matches say otherwise | A clear difference against it. The coach says so |
| Your matches do not decide it | Enough matches, no clear difference |
| Too few matches | Under 5 on either side |

It also says that better results with a build do not prove the build is stronger: matchups and the course of the match
play a part.

## Layers

| Layer | Said by the player | Seen in the matches |
|---|---|---|
| Account | tone, written answers on or off | linked accounts |
| Game | playstyle | matches per game |
| Role | favourite role | matches per role |
| Champion | favourite champion, build | results per champion |
| TFT composition | favourite composition | results per main trait, in one set and queue |
| Match | | finished matches |
| Training | | goals, exercises, weekly averages |
| Conversation | | conversations and rated answers |

League and TFT are never mixed, nor are TFT sets, queues or League roles.

## Profile

Each row shows the value, its usual range, the number of matches, the formula and the change. There is no total score.
A row appears from 10 matches with that data (builds: 3 with the same pair of items).

| League | Formula |
|---|---|
| Primary roles, champion pool | Share and results over the last 50 matches |
| Preferred build | Most common pair of finished items on the most played champion |
| Early, mid, late game | Gold difference to the direct opponent at 15:00, its change to 25:00 and to 35:00 |
| Aggression | Kills and assists before 14:00 |
| Farming | CS per minute |
| Objective control | Share of epic monsters that went to the team |
| Decision consistency | Share of the last 20 matches with no marked choice |
| Risk management | Share of deaths on the enemy half |
| Team fights | Share of major fights survived |
| Lead conversion | Wins among matches with a 1500 gold lead at 15:00 |

| TFT | Formula |
|---|---|
| Compositions, flexibility | Main trait of the final board; effective number of main traits |
| Economy | Gold left when eliminated |
| Average place, top four, first place | Over the last 50 matches; first places among the top fours |
| Leveling, itemization, reroll | Final level, finished items, three-star units |
| Health | Health at the first logged round of stage 4 (round log) |
| Positioning | Only with recordings |

## Control

The Memory page shows all layers, adds and removes preferences, saves a copy as JSON and deletes.

- **One match**: also leaves the profile, patterns, exercises and conversations that quote it.
- **Conversations, goals and preferences**: matches stay.
- **Everything about me**: also the saved matches. Old matches are not read again. TFT round logs, boards and recordings
  the player added stay, because they are the player's own work.

Deleting the account also removes the daily count of written answers from the server. Cached answers hold no player id
and expire after 6 hours.

Limits: 40 conversations of 80 messages, 60 preferences, 120 goals, 400 exercise answers; the oldest go first. A record
that cannot be read is put aside, not deleted.
