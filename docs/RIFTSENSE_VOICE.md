# RiftSense Voice Coach

The player holds a key, asks a question out loud, and gets an answer on the screen and as speech. The
voice coach adds a voice to the personal coach ([AI_COACH.md](AI_COACH.md)); it has no knowledge of its
own. Limits and costs are in [VOICE_COST_CONTROLS.md](VOICE_COST_CONTROLS.md).

It is part of the Premium package (`VOICE_LIMITS`), for English and Serbian.

## The pipeline

| Step | Where | What it does |
| --- | --- | --- |
| Microphone | `src/voicecoach/devices.ts`, `src/intelligence/voice/audio.ts` | Records while the key or button is held, at most 30 seconds; converts to a 16 kHz mono WAV. A silent recording is not sent. |
| Speech to text | `controller.ts` `hear`, `backend/app/services/voice.py` (`SpeechToText`) | The server's provider, or a speech program on the player's computer |
| Intent | `intents.ts` `commandOf` | Fixed rules in the app. A language model never chooses an action. |
| Facts | `knowledge.ts`, `intelligence/coach` | Reads only what the question needs, from data already in the app |
| Coach | `useCoach.ts`, `POST /api/v1/coach/voice/answer` | The rules' own answer, or a model's wording of the same facts |
| Text to speech | `speech.ts`, `services/voice.py` (`TextToSpeech`) | One sentence at a time, up to two ahead |
| Sound | `player.ts`, `devices.ts` | Chosen speaker, volume and speed |

`src/intelligence/voice/pipeline.ts` runs one turn at a time and contains no React, Tauri or network code.
Every step is passed in, so the tests replace the microphone, the server and the speaker, and a provider
can be changed without touching the rest.

The existing in-game voice alerts are unchanged. The voice coach reuses their Edge voices
(`edge_voice.py`), the ElevenLabs client and the microphone permission code (`src-tauri/src/mic.rs`).

## Using it

- **Start:** hold Alt+V, or hold the microphone button. A click on the button also starts, and a second click finishes.
- **Settings:** Personal coach, section Voice: language, microphone, speaker, voice, volume, speed, shortcut, spoken answers on or off.
- **Interrupt:** a new press, Stop or Escape ends the current turn at once. The sound stops, its requests are cancelled, and anything that still arrives is ignored.
- **Text:** the panel always has a text field. Typed questions work without a microphone and without consent. If only the sound fails, the written answer stays.
- **History:** questions join the same conversations as typed ones. "Repeat" says the last answer again.
- The panel shows the current step from the moment the key goes down: starting, listening, recognising, looking for the answer, speaking.

Alt+V is shared with the in-game overlay. While the overlay is being previewed, the shortcut belongs to it.
Any other shortcut can be chosen if Windows and the overlay modules do not already use it.

## What can be asked

| Subject | Source |
| --- | --- |
| Finished matches, statistics, weaknesses, training plan | The personal coach's facts |
| Champion mechanics, items, runes | Game data of the patch, and the simulator's own notes on what it covers |
| Saved simulations | Results saved in the Build Lab |
| TFT compositions, economy theory | Set data and rules ([TFT_INTELLIGENCE.md](TFT_INTELLIGENCE.md)) |
| Finished recordings | The newest video review report |

When data is missing the answer says so. Game texts that exist only in English are shown but not read out.

A model words the answer only if the player turned on **Written answers**. Each paragraph is then checked
on the server (known source, numbers that appear in it, no links or markup) *before* it is sent, because a
spoken sentence cannot be taken back. The first paragraph that fails ends the model's answer. If nothing
passed, the app says the rules' answer.

## Commands

`DESTINATIONS` in `intents.ts` is the whole list of what a command can do. Every entry opens a page:

previous match, jungle analysis, last death, compare two saved builds, TFT positioning, weekly progress,
training, exercises, memory, coach, video review, saved builds, Build Lab, TFT economy, compositions, shop
odds, training lab, TFT match review, champions, match history, voice settings, dashboard.

There is no command that reaches the game, the League client, the account, a purchase or a deletion.
"Buy me Kraken" and "where is the enemy jungler" get a refusal. "Compare these two saved builds" takes the
newest saved simulation and the next one for the same champion.

**During a match the voice coach is off.** The shortcut does nothing, the panel closes and the current turn
ends as soon as the client reports a running match.

## Privacy

- The microphone stays closed until the player agrees in the voice settings, and after that it opens only while the player asks. There is no wake word, no background listening and no endpoint that accepts an open stream.
- Agreement can be withdrawn on the same page. The shortcut then stops working and the app no longer grants the microphone permission by itself.
- The recording is held in memory for one request. RiftSense does not write audio to a disk, database or log.
- What was recognised is saved as text in the player's conversations, on that computer. "Delete voice history" removes the spoken questions with their answers, and keeps typed ones.
- The server stores numbers only: seconds, characters, tokens and cost per player and month. They are removed with the account.
- A model-written answer is cached on the server for six hours under a hash of its input, without a player name. Spoken sentences are cached in memory, also without a player.
- Outside services: the recording goes to the configured recognition provider (Gemini by default), and the text of a spoken answer goes to the voice provider (Microsoft Edge voices by default). What those services keep is set by their own terms.
- Provider keys exist only on the server.

## Speech on the player's computer

Optional. The player enters the address of a program with the OpenAI speech format, for example
`http://127.0.0.1:8080/v1/audio/transcriptions`. The app and Rust both accept loopback addresses only,
without a proxy or redirects, so a recording cannot leave the computer this way. If no speech address is
set, answers are written only; nothing falls back to the server. This path still needs the Premium package,
but it does not use the monthly time.

## Measured speed

The app measures the last 50 turns on that computer and shows the median and the value nine of ten stay
under. No speed is promised anywhere.

| Shown | Measured from | Until |
| --- | --- | --- |
| Speech recognised | release of the key | the words are back, upload included |
| Facts found | start of the search | the facts are ready |
| First text | release of the key | the first paragraph is on the screen |
| First sound | release of the key | the first sentence starts to play |
| Whole answer | release of the key | the whole text is on the screen |

A model's text is streamed to the server, and the server sends each paragraph as soon as it is checked. So
"first text" is the first checked paragraph, not the model's first token. Speech is made per sentence, so
sound can start before the answer is complete.

## Tests

- `scripts/tests/voice.test.ts` (`npm run test:coach`): commands in both languages, refusals, device errors, package and limit codes, interruption at every step, game-data answers, history deletion.
- `backend/tests/test_voice.py`: packages, parallel use of the allowance, refunds, provider change, cancelling, checked paragraphs, and that nothing said is stored.
- `src-tauri/src/voice.rs`: loopback only, no redirects, shared shortcut.

## Not checked yet

- Recognition and voices with real provider keys, and how well Serbian with English champion names is recognised.
- The Windows app itself: global shortcut, microphone permission, choice of speaker. The Rust code was type-checked for Windows, not run there.
- A real local speech program. The request format is tested, not a particular program.
- The browser test used an artificial microphone and a stand-in server, so its times say nothing about real use.
