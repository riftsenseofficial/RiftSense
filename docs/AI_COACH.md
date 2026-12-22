# Personal coach

The personal coach answers questions about a player's own finished matches, finds mistakes that repeat, makes
training goals and stops finished matches before a decision. It is closed while a match is played.

In the app it is called "Personal coach" ("Lični trener"): an entry in the League sidebar and a tab of the TFT Hub.
Related: [PLAYER_MEMORY.md](PLAYER_MEMORY.md) for what is stored, [COACHING_EVALUATION.md](COACHING_EVALUATION.md)
for how answers are checked.

## How an answer is made

```
matches on this computer -> facts -> rules' answer ------------------------> screen
                                          |                                    ^
                          only if "Written answers" is on                      |
                                          v                                    |
                     packet (question + few facts) -> server -> model -> checks
```

1. `src/intelligence/coach/facts.ts` collects one player, one game and one role (League) or one set and queue (TFT).
2. The rules calculate everything: patterns, profile, goals, exercises, answers. No language model is used for a number.
3. The answer lists its facts. A fact names its match and, when known, its time or round. The screen turns that into a
   button that opens the timeline, and the recording if the match has one.
4. If the player switched on written answers, the server may word the same facts better. If its text fails a check, or
   there is no server, package, sign-in or model, the rules' answer is shown. The coach therefore works offline.

| File in `src/intelligence/coach` | Job |
|---|---|
| `facts.ts` | The data one calculation may see |
| `patterns.ts` | Repeated mistakes |
| `dna.ts` | Player profile |
| `preferences.ts` | Compares what the player says with what the matches show |
| `training.ts`, `measure.ts` | Goals, progress, monthly review |
| `drills.ts` | Exercises from the player's own matches |
| `ask.ts`, `voice.ts` | Question to answer, and the tone |
| `packet.ts` | What may leave the computer |
| `store.ts`, `layers.ts` | Storage and the memory view |

The screens are in `src/components/personalcoach`.

## Repeated mistakes

The newest 20 matches **that can be checked** count. A match without the needed data is left out, not counted as fine.
A mistake is a pattern from 10 such matches, with it in at least 3 of them and in at least 30 %.

| Game | Pattern | What is counted |
|---|---|---|
| LoL | Deaths before objectives | You die and the enemy takes an epic monster within 60 s |
| LoL | Leads that turn around | Team lead of 1500 gold at 15:00 shrinks by 1500 or more until 25:00 |
| LoL, jungle | Losing invasions | More deaths than kills and assists in the enemy jungle before 20:00 |
| LoL | Recalls with little gold | Two or more shop visits before 20:00 with under 500 gold, no death just before |
| LoL | Long stretches without farm | Four or more minutes before 20:00 without CS, kill, assist or objective, while alive |
| LoL, lanes | Behind in farm at 15:00 | 15 CS or more behind the direct opponent |
| LoL | Many deaths | Three or more per 10 minutes |
| LoL | Dying in most team fights | In more than half of the major fights you are named in |
| TFT | Eliminated with unspent gold | 20 gold or more; won lobbies do not count |
| TFT | Components left on the final board | Two or more single components on units |
| TFT, round log | Long losing stretches | One stretch without a win costs 40 health or more |
| TFT, round log | Just under an interest step | Two or more rounds one or two gold short |
| TFT, round log | Saving while losing | Two or more lost rounds with 10 gold above full interest |
| TFT, recording | Boards you would place differently | From the player's own video reviews |

Each pattern carries the number of occurrences, matches with it, matches checked, moments, clips, confidence, trend and
an exercise. Results with and without the mistake are compared only from 5 matches on each side. The text says that the
two go together and never that one causes the other. The trend needs 20 matches (10 against 10).

These limits are RiftSense's own choices. They are not calibrated on real players yet.

"Inefficient item combinations" is only covered by loose components. Whether two finished items fit together is not
judged, because no source for that is verified. TFT positions are not in Riot's data, so they need a recording.

## Training

A goal starts at the player's own average. Its target is a value the player already reached in about one of four
matches. When a number has no such better value, no goal is offered. Every goal stores baseline, target, how it is
measured, its window, when it is done and the reason with the player's own numbers.

Kinds: daily, next five matches, weekly, champion, role, TFT economy, TFT positioning. The monthly review compares the
last 30 days with the 30 before and needs 5 matches in each. Only the first matches after the start count, so a goal
cannot be reached by playing until a good streak comes.

## Exercises

An exercise stops a finished match a few seconds before a decision and shows only what the player could know then:
events after the stop and enemy events out of sight are removed (`visibleUntil`). It offers two to four choices with
their benefits and risks and lists what was not known. What happened appears after the choice. The facts "lean" to a
choice or do not; nothing is called wrong and there are no points. Exercises that fit the player's patterns, or earlier
choices against the facts, come first. An answered one rests for 14 days.

League exercises come from the newest matches stored in full. TFT ones need a round log.

## Language models

`backend/app/services/llm_gateway.py` is the only way to a model. Existing features use it through the same
`generate_json` call as before.

| Topic | What it does |
|---|---|
| Providers | Gemini, and any server with the OpenAI chat-completions format (hosted or local). Order: `LLM_PROVIDERS` |
| Switching | If one fails, the next is asked. A provider that failed is asked last for 30 s |
| Retries | Two calls per provider, for timeouts, HTTP 429 and 5xx, and answers in the wrong shape |
| Deadline | One for the whole call, shared by retries and the second provider |
| Schema | Answers of `ask()` must match their schema; older features keep their own checks |
| Tokens and cost | Per day, model and purpose: `GET /api/v1/admin/llm/usage?days=7` with the admin key |
| Limits | `LLM_DAILY_TOKEN_LIMIT` for the whole server, `LLM_PLAYER_DAILY_LIMIT` per player, a size limit per call |
| Cache | Same question and same facts: 6 hours in Redis, under a hash |
| Cancelling | "Stop" in the app closes the request, and the server cancels the call to the provider |

Cost is shown only for models in `LLM_PRICES`. It starts empty: a price from another model would be a guess. Fill it
from the provider's price page.

### What is sent

`POST /api/v1/coach/chat` (paid packages) takes at most 24 facts, the rules' answer and the last 4 turns. Unknown
fields are refused. There is no match list, match id, player id or account name in it. Text typed by the player is
cleaned of e-mail addresses, links, Riot IDs, phone numbers and hidden characters, in the app and again on the server.
This cleaning works by patterns, so a name typed without a tag stays.

### Text from outside

Names, notes and old messages can contain sentences that look like instructions. They are sent as JSON data, never in
the system text. The model has no tools, and nothing is executed from its answer. What it writes is checked before it is
shown; see COACHING_EVALUATION.md.

### Knowledge

For League the server adds up to three lessons of the versioned knowledge base (`coach_kb`) when they clearly match the
question. The answer returns the ids and version it used, and the app labels them as general knowledge. There is no
TFT lesson base yet.

## Tone and language

English and Serbian. Champion, item, trait and ability names stay as they are in the game. Five tones: professional,
friendly, strict, analytical, competitive. A tone adds an opening or closing sentence. It cannot change a fact, and none
of them talks down to the player.

## Limits

- Not tested in the Windows app, with a real League client, or with a real language model.
- Questions are recognised by words. One the rules do not know gets a list of those they do.
- Only the newest matches are stored in full, so older ones show no exact moment.
- Riot's rules: nothing here runs during a match, other players are not stored, and there are no augment win rates.
