# Closed beta readiness

State on 2026-12-25. **Verdict: not ready for outside testers. The owner can test it alone**, knowing that Riot data through the
server and written coach answers do not work now. Nothing was deployed, published or charged in this phase.

| State | What |
| --- | --- |
| **Verified** | Build and start on Windows; sign-in and session (made-up service); Riot account from the client; match history and saved data; post-game numbers on test matches; coach rules in both languages; TFT numbers on test matches; settings and language; refusal of wrongly signed updates; work with Riot or Supabase down; import and analysis of a drawn video |
| **Failed** | Riot data on the production server (503 `no_key`); written coach answers (1 of 13 arrived); last full end-to-end run (11 of 15) |
| **Partial** | Vision Diagnostics (module tested, screen not opened in the app); window after a second start; packages in the app (only Premium looked at); subscriptions (server tests, no Paddle sandbox) |
| **Missing** | App start, memory and shutdown figures; checks of notifications, voice settings and typed Riot account; accuracy on real recordings |
| **Blocked** | Real matches (Riot key); real recordings; Paddle sandbox (the key in `backend/.env` is a placeholder); steady written answers (free Gemini key, 20 requests a day) |

Tests on 2026-12-25: coach and data 433 of 433, video module 92 passed and 1 skipped, Rust 39 passed and 1 ignored, type check clean.
Server 619 passed on 2026-12-24; its code has not changed since.

## Before outside testers

1. Owner: new Riot key on Render and on the laptop. A development key expires after a day, so testers need a personal or production key.
2. Owner: paid Gemini key with a limit, or written answers switched off for the test.
3. End-to-end suite green twice in a row, and the release build measured.
4. At least 3 real recordings per game confirmed in Diagnostics, or LoL video review marked as experimental.
5. Paddle sandbox key; then upgrade, downgrade, cancellation and refund in the sandbox.

## Decisions for the owner

- Upgrade is charged at once in proportion, a downgrade is credited on the next bill. Is that wanted?
- Players who already have two subscriptions: refund one by hand?
- In Paddle, switch on the webhook events `adjustment.created` and `adjustment.updated`, or refunds do not reach the server.

What a paid launch needs besides this is in [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md).
