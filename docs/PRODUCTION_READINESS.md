# Production readiness

State of the code on 2026-12-23 (Phase 9, and the review of Phases 1 to 9 after it). **Verdict: not ready for a paid public launch.** The code is in good
shape for a closed test. What is missing for selling it is mostly outside the code: Riot's approval, legal texts,
real payment settings, paid hosting and prices.

## Before anybody pays

| # | What | Who | Why |
| --- | --- | --- | --- |
| 1 | Register RiftSense on the Riot Developer Portal and reach "Approved" or "Acknowledged" | Owner | Riot allows charging only then (policies/general, "last updated May 29, 2025") |
| 2 | Decide about the coach that answers questions **during** a League match, and about the unofficial OP.GG source | Owner | Biggest risks for that approval; see [RIOT_COMPLIANCE_AUDIT.md](RIOT_COMPLIANCE_AUDIT.md) |
| 3 | Privacy policy, terms and refund rules, linked in the app and on the website | Owner, lawyer | There are none. What they must say: [PRIVACY_AND_RETENTION.md](PRIVACY_AND_RETENTION.md) |
| 4 | Paddle: production account, keys, webhook, price ids; one real purchase, renewal, cancellation and refund | Owner | `render.yaml` says sandbox |
| 5 | Paid hosting with backups; one restored backup | Owner | `render.yaml` uses free plans, which sleep |
| 6 | Paid Gemini key; prices with source in `/admin/costs`; `LLM_DAILY_TOKEN_LIMIT` above 0 | Owner | Without the limit there is no ceiling on the bill |
| 7 | An app release with Phases 1 to 9, tested on a real Windows computer | Owner | The newest release (v3.0.1) is older than all of them |

Changing the package no longer creates a second subscription (Phase 10, tested without Paddle). State on Windows:
[CLOSED_BETA_READINESS.md](CLOSED_BETA_READINESS.md).

Then: alerts when the
server is down, the video module as a download, and the sample TFT compositions on the start page.

## Audit

✓ good, ~ works with a limit, ✗ missing.

| Area | | State |
| --- | --- | --- |
| Authentication | ✓ | Supabase tokens, signature, audience and expiry checked on the server. Weak or placeholder secrets stop the start |
| Authorization | ✓ | Admin endpoints need a key of their own. A player is always the one in the token, never one in the request |
| Row Level Security | ✓ | On for the tables in `supabase/migrations`: own row only, and package and admin columns cannot be written by the app. ~ `user_flags` is defined in the website's repository and was not checked. The live project was not checked |
| API keys | ✓ | Only on the server; the app has public values. No secret was found in the repository |
| Entitlement checks | ✓ | **New:** one table, every coach route, unknown routes need a package. ~ Features that run on the player's computer can only be locked by the app |
| Data isolation | ✓ | Every query is limited to the signed-in player; tested for memory, conversations and export |
| Privacy controls | ~ | **New:** copy of the server's data. ✗ No privacy policy |
| Data deletion | ✓ | **New:** in Settings. Works without a package |
| Recording consent | ✓ | Microphone off until agreed; the native side checks it too. Videos stay on the computer |
| Logging | ~ | Tokens are removed. ✗ No central place and no alerts |
| Crash handling | ✓ | Crash log, background tasks restart, a dead window reloads |
| Background jobs | ~ | Collectors and housekeeping run inside the web process and pause when it sleeps. With two servers they would run twice; the counters are safe for that |
| Rate limits | ✓ | **New:** per player on the coach, per address on patch tips, monthly allowances. They pause when Redis is down; the monthly allowances do not |
| Error recovery | ✓ | Without Redis, Qdrant or a model the app goes on with its rules; `backend/tests/test_outages.py` checks it. A Paddle message is the exception: without Redis it is refused, so that Paddle sends it again. **New:** `/health/ready` checks database and Redis. ✗ No tested backup |
| App updates | ✓ | Signed; an update with a wrong signature is refused. The signing key exists once: keep a safe copy |
| Licenses | ~ | See below |
| Riot policy | ✗ | Not registered as far as the repository shows. **New:** the required notice is in Settings. The website needs it too |

### Dependencies

- `npm audit` (app) and `pip-audit` (server): no known vulnerabilities on 2026-12-23. In the video module Pillow 13.0.0 has
  CVE-2026-137940 (a crash in `ImageMath` with a crafted TIFF). There is no fixed version yet. The module does not use
  `ImageMath` and does not open TIFF files.
- npm: MIT, ISC, Apache-2.0, BSD, 0BSD, OFL (fonts); MPL-2.0 and CC-BY-4.0 only in build tools.
- Python: permissive, certifi MPL-2.0, **edge-tts LGPL-3.0**: fine on the server, unchanged and not shipped. It uses a Microsoft
  service without a contract, so it can stop any day; the app then uses the Windows voice.
- Video module: listed in [RIFTSENSE_VISION.md](RIFTSENSE_VISION.md); FFmpeg is LGPL-2.1 and needs its notice.
- Rust: 566 crates, permissive except a few MPL-2.0 (cssparser, selectors, dtoa-short, option-ext), which are used unchanged. `cargo audit` (2026-12-23): no known vulnerabilities after `serde_json` was updated to 1.0.157; 11 notices about unmaintained, unsound or withdrawn versions remain (among them `chrono`, `zvariant`, `glib`, `serde`), none with a known vulnerability.
- The repository is public and has no LICENSE file, so nobody else has a right to use the code. That may be intended.

## What the review of Phases 1 to 9 changed

- Server: a Redis or Qdrant outage no longer breaks pages that do not need them; a counter without an expiry cannot lock
  a player out; a remake is not analysed; a match without a timeline is; live snapshots have size limits; deleting an
  account also deletes the coach's short conversation memory; downloading login keys no longer stops other requests.
- Player statistics of the Rift no longer include ARAM and Arena matches.
- Arena: item win rates are not shown any more. Riot forbids them ("Products cannot display win rates for Augments or
  Arena Mode items", developer.riotgames.com/docs/lol).
- Gemini: the default model is `gemini-3.6-flash`, and thinking is set the way Gemini 3 expects it.
  See [AI_COST_MODEL.md](AI_COST_MODEL.md).
- App: the local file is replaced only after the new one is completely on the disk; a change that could not be saved and a
  search that failed are shown; long answers are saved; made-up TFT examples are called examples everywhere.
- The card in the sidebar and the numbers of the enemy in the Build Lab are no longer cut off in a small window.

## What changed in Phase 9

- Packages: [SUBSCRIPTION_ENTITLEMENTS.md](SUBSCRIPTION_ENTITLEMENTS.md).
- Costs, prices, allowances, model choice, cache, calculator: [AI_COST_MODEL.md](AI_COST_MODEL.md).
- The same recording is not analysed twice.
- Copy and deletion of data, Riot's notice, `/health/ready`, housekeeping.
- `tests.yml` runs the tests for every pull request. It publishes nothing.

Three tables are added at the start of the server (`feature_usage`, `usage_daily`, `provider_prices`). No existing table or row
is changed. Published prices, package ids and payment settings are the same.

**Merging deploys the server:** `render.yaml` has `autoDeploy: true`, as before this phase. The app reaches players only with a release.

## Tests

Run on 2026-12-23 in the cloud environment (Linux):

| | |
| --- | --- |
| Server (`backend`, pytest with Postgres) | 598 passed |
| App rules (`npm run test:coach`) | 425 passed |
| Type check and build of the app | passed |
| Every page of the app in a browser, both languages, with a stand-in for the native part | no errors, no broken texts |
| Video module (`vision`, pytest) | 89 passed, 1 skipped |
| Native part (`cargo test --lib`) | 39 passed, 1 ignored |

Not tested: the Windows app, real payments, real answers and voices with keys, the live Supabase project, load, and a restored
backup.

## Release steps

1. Finish the table "Before anybody pays".
2. Merge, wait for the deployment, check `/health/ready`.
3. Open `/admin/costs`, enter prices, set the daily limit.
4. One account per package: open every page, use one allowance up, let a package end, delete the account.
5. Release the app for a few testers first, then for everybody.
6. Look at the costs every day for the first two weeks and correct the allowances.

If something goes wrong: roll back to the previous deployment in Render (the new tables do no harm to older code), or turn a
single feature off with `ENTITLEMENTS`, `VOICE_ENABLED=false` or an empty `GEMINI_API_KEY`.
