# Cost model

What the service uses, what it costs, how use is limited, and the profitability calculator.
Page for the owner: `/admin/costs` on the server, opened with `ADMIN_API_KEY`.

## What is counted

`backend/app/services/ledger.py` writes one row per UTC day, meter, item and purpose. There is no player in it.

| Meter | Unit | Where it comes from |
| --- | --- | --- |
| LLM input, LLM output | token | The provider's own count, for every feature. Calls without a count are reported apart |
| Speech recognition | millisecond | Length of the recording. Heard by a language model, it is already paid in tokens and costs 0 here |
| Speech synthesis | character | Text sent to a voice service, also in the live coach; cached lines are not counted |
| Vision processing, GPU processing | second | 0: video analysis runs on the player's computer |
| Video storage | byte | 0: recordings never leave the player's computer |
| Database storage | byte | Size of the Postgres database, measured once a day |
| Network transfer | byte | Bodies of answers and live messages by part of the API, without headers and TLS |

The vision, GPU and video meters exist, so a server-side version can use them. Qdrant, Redis and Supabase storage,
e-mail and the server plan are not measured: enter them as infrastructure in the calculator.

Counts are written every 15 seconds. A crash can lose that much. They are for knowing the cost; the provider's
invoice is what counts.

## Prices

There is no price list in the code. `provider_prices` holds what a person entered: meter, item
(`gemini:<model>` or `*`), USD, for how many units, **source**, valid from, and when it was entered. Rows are only added,
so an old month keeps its price. Use without a price is shown as unpriced and the total is marked as incomplete.
`LLM_PRICES`, `VOICE_STT_PRICES` and `VOICE_TTS_PRICES` still work as a fallback and are shown as "server setting".

Prices that were read while this was written. **They are not entered in the table.** Check them on the page first.

| What | Price | Source | Read |
| --- | --- | --- | --- |
| `gemini-3.6-flash` (the default model) | $1.50 per 1M input tokens, $7.50 per 1M output tokens. It is not clear whether a lower introductory price applies until 2026-12-31 | ai.google.dev/gemini-api/docs/whats-new-gemini-3.6, paid tier | 2026-12-23, a stored copy of the page |
| `gemini-3.5-flash` (default until this review; Google sends its calls to 3.6) | $1.50 input, $9.00 output | ai.google.dev/gemini-api/docs/pricing | same |
| `gemini-3.8-flash` | $0.75 input, $3.75 output until 2026-12-31, then $1.50 and $7.50 | ai.google.dev/gemini-api/docs/whats-new-gemini-3.8 | same |
| `gemini-3.1-flash-lite` | $0.25 per 1M input (audio $0.50), $1.50 per 1M output | same page | same |
| Paddle | 5 % + $0.50 per payment, tax handling included | paddle.com/compare/lemon-squeezy | copy of 2026-12-22 |

The same page says that content sent with a **free** Gemini key is used to improve Google's products and with a paid
one it is not. A public service needs the paid tier.

Not read, so no number is given: ElevenLabs, Render, Qdrant Cloud, Supabase, Resend.

**Model setting.** The server asks for as little thinking as the model allows (`thinkingLevel` "minimal", or "low" where
"minimal" is an error) and sends no temperature, which Gemini 3 ignores and later models refuse. A model chosen in
`GEMINI_MODEL` or `LLM_ROUTES` gets the right setting by its name. This follows Google's documentation; it was not tried
with a real key.

## What a player can cost at most

One text has at most 1024 output tokens, plus up to 512 for what a Gemini 3 model thinks: thinking cannot be switched off
completely and is billed as output. With $7.50 per 1M that is at most $0.0115 of output. Input comes on top and
depends on the feature, and a failed answer can be tried a second time; the cost page shows the real average after a few days.

| Package | Texts + live lines per month | Output at most |
| --- | --- | --- |
| Basic | 100 | $0.92 |
| Standard | 300 + 300 | $5.53 |
| Premium | 600 + 600, and 1000 voice answers | $20.28 |

Real answers are much shorter, but **the Premium maximum is more than the 14,99 € price**, mostly because of the voice
allowance from Phase 7 (`VOICE_LIMITS`), which was not changed here. Before Premium is sold to many players: look at the
real averages, lower `answers` or use a cheaper model for simple tasks, and set `LLM_DAILY_TOKEN_LIMIT`, the one
setting that limits the whole bill. It is 0 (off) by default.

## Keeping the cost down

| Way | Where |
| --- | --- |
| Rules first: mistakes, statistics, plans, simulations and most answers of the coach need no model | the app and the services |
| Model by difficulty: `LLM_ROUTES={"simple":["gemini:…"],"complex":["gemini:…"]}` | `llm_gateway.py` |
| The same question is answered once: every text without a recording is cached for `LLM_CACHE_TTL` (6 h), only if it matches its schema | `llm_gateway.py` |
| The same recording is read once: the readings are kept (the newest 10) and used again while the file, options, regions, pictures and examples are the same. An interrupted job goes on where it stopped | `vision/riftsense_vision/analyze.py` |
| Monthly allowances per package | [SUBSCRIPTION_ENTITLEMENTS.md](SUBSCRIPTION_ENTITLEMENTS.md) |

Difficulty is decided by fixed rules and never by asking a model. Simple: live cards, patch tips, champion briefs, and
coach questions with up to 3 facts. Complex: the Premium post-game analysis and coach questions with more than 12
facts. Everything else is normal. A level without a route uses the usual model, so nothing changes until it is set.
Compare the quality with [COACHING_EVALUATION.md](COACHING_EVALUATION.md) before switching.

## Against abuse

| Setting | Default | Limits |
| --- | --- | --- |
| `COACH_REQUESTS_PER_MINUTE` | 120 | One player on all coach endpoints |
| `LLM_PLAYER_DAILY_LIMIT` | 100 | One player's coach and voice answers per day |
| `ENTITLEMENTS` | see the table | One player's texts and live lines per month, whatever the number of connections |
| `VOICE_LIMITS`, `VOICE_REQUESTS_PER_MINUTE` | see [VOICE_COST_CONTROLS.md](VOICE_COST_CONTROLS.md) | One player's voice coach |
| `META_TIP_PER_IP`, `META_TIP_DAILY_LIMIT` | 60 per 10 minutes, 400 per day | Public patch tips; above it the rules write them |
| `LLM_MAX_INPUT_CHARS` | 60 000 | Size of one request |
| `LLM_DAILY_TOKEN_LIMIT` | 0 (off) | **Everybody together. Set it before launch** |

## Profitability calculator

`/admin/costs`, page "Profitability", or `POST /api/v1/admin/profitability`. Nothing is stored and nothing is filled in:
prices, fees and taxes are inputs. Everything is one month in one currency.

```
gross        = price, or price × (1 + VAT) when VAT comes on top
net          = gross / (1 + VAT)
fee          = gross × fee % + fixed fee
left         = net − fee − (AI + GPU + storage of a paying player)
before tax   = paying × left − free players × their costs − infrastructure
result       = before tax − income tax on a positive result
break-even   = (free players' costs + infrastructure) / left, rounded up
paying       = free × c / (1 − c), when a conversion rate c is given instead
```

Through the API, `paid_player_use` and `free_player_use` take average amounts (tokens, characters …), which are priced from
the price table; `usd_rate` converts them. A missing price is an error, not a zero.

Not in it: refunds, chargebacks, several payments or currencies in a month, yearly plans, growth and churn. Whether Paddle
takes VAT off before its payout, and which taxes apply in Montenegro, is a question for an accountant.

## API

| Request (`X-Admin-Key`) | |
| --- | --- |
| `GET /api/v1/admin/costs?month=2026-12` | Units, price and cost per line, total, what is unpriced |
| `GET /api/v1/admin/prices`, `POST /api/v1/admin/prices` | The table; add a row |
| `POST /api/v1/admin/profitability` | The calculator |
| `GET /api/v1/admin/llm/usage`, `GET /api/v1/admin/voice/usage` | The older reports, now with the same prices |

Tests: `backend/tests/test_costs.py`.
