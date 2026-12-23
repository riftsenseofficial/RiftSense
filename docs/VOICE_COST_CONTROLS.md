# Voice coach: limits and costs

How the voice coach works is in [RIFTSENSE_VOICE.md](RIFTSENSE_VOICE.md). All settings are environment
variables of the server (`backend/app/config.py`, `backend/.env.example`).

## Monthly allowance

`VOICE_LIMITS` holds the allowance per package and UTC calendar month. A package that is not listed has no
voice coach.

```
VOICE_LIMITS={"premium":{"input_seconds":3600,"output_seconds":7200,"answers":1000}}
```

| Limit | Default | Counted |
| --- | --- | --- |
| `input_seconds` | 60 minutes | Length of the recordings, from their bytes and not from what their header claims |
| `output_seconds` | 120 minutes | Length of the sound the server made or took from its cache |
| `answers` | 1000 | Answers worded by a model |

The defaults are a starting point, not a calculation from real use. Set them once the first cost report exists.

The allowance is reserved in one database update *before* a provider is called, so parallel requests cannot
pass it. It is given back when:

- a provider fails or the recording is refused,
- the player interrupts a sentence before it is ready,
- no model answered, or the answer came from the cache.

A recording that was already sent, or an answer the model had started, counts even if the player stops it.
At the limit the app says which one was reached. Typed questions and the rules' answers keep working.

## Short-term brakes

| Setting | Default | Meaning |
| --- | --- | --- |
| `VOICE_ENABLED` | true | Turns the whole feature off |
| `VOICE_MAX_CLIP_SECONDS` | 30 | Longest recording |
| `VOICE_REQUESTS_PER_MINUTE` | 40 | One player, recordings and spoken sentences together |
| `VOICE_DAILY_INPUT_SECONDS` | 0 (off) | All players together per UTC day |
| `LLM_PLAYER_DAILY_LIMIT` | 100 | Model answers per player and day, typed and spoken together |
| `LLM_DAILY_TOKEN_LIMIT` | 0 (off) | All model use per day, including Gemini speech recognition |

`VOICE_DAILY_INPUT_SECONDS` and `LLM_DAILY_TOKEN_LIMIT` are the ceilings on the total bill. Set at least
one before the voice coach is opened to many players.

## What is not paid twice

- Commands, refusals and "repeat" are decided in the app and never reach a model.
- Common questions about champions, items, runes and TFT rules are answered from data in the app. A model is involved only if the player turned on written answers.
- A model answer to identical input is cached for `LLM_CACHE_TTL` (six hours).
- Spoken sentences are cached in the server's memory. The app also keeps the last 80, which then use no allowance.
- Silent and very short recordings are not sent.

## Prices

Prices can also be entered with their source on `/admin/costs` ([AI_COST_MODEL.md](AI_COST_MODEL.md)); those come first.

A price that is not configured is never guessed. The use is counted and marked as unpriced.

| Setting | Format |
| --- | --- |
| `VOICE_STT_PRICES` | `{"provider:model": USD per minute of audio}` |
| `VOICE_TTS_PRICES` | `{"provider:model": USD per 1 million characters}`; `edge:edge-tts` is 0 |
| `LLM_PRICES` | `{"model": [USD per 1M input tokens, output tokens]}`, for the answers |

Copy the values from the provider's own price page. Gemini charges audio by tokens, and its documentation
gives 32 tokens per second of audio ([source](https://ai.google.dev/gemini-api/docs/generate-content/audio),
read 2026-12-22). One minute is therefore 1920 audio tokens, plus the instruction and the recognised words.

## Report

`GET /api/v1/admin/voice/usage?month=2026-12` with the `X-Admin-Key` header returns one row per kind
(`stt`, `answer`, `tts`) and model: number of players, calls, audio seconds, characters, tokens, unpriced
calls and `cost_usd`. `cost_usd` is null while any call in the row has no price, because the sum would look
complete and not be. An answer the player stopped is listed as `cancelled`, without a price. The report
names no player.

The cost is an estimate from the configured prices. The provider's bill is what counts.

Two tables hold the numbers: `voice_allowance` (per player and month) and `voice_model_usage` (per player,
month, kind and model). They are new, no existing table changes, and both are deleted with the account.

## Providers

`VOICE_STT_PROVIDERS` and `VOICE_TTS_PROVIDERS` give the order. One without settings is skipped, and the
next one is tried when one fails.

| Name | Speech to text | Text to speech |
| --- | --- | --- |
| `gemini` | Uses the server's Gemini key and model | no |
| `edge` | no | Microsoft Edge voices, no key; an unofficial free service without a guarantee |
| `openai` | `VOICE_OPENAI_STT_MODEL` | `VOICE_OPENAI_TTS_MODEL`, `VOICE_OPENAI_TTS_VOICE` |
| `elevenlabs` | no | `ELEVENLABS_API_KEY`; used only if the ones before it fail |

`openai` means any server with that format, at `VOICE_OPENAI_BASE_URL` with `VOICE_OPENAI_API_KEY`. It is off
until a model is set. OpenAI announced that its own hosted speech endpoint closes in January 2027, so for
text to speech this is meant for a self-hosted server.
