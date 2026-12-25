# Packages and what they include

The code is `backend/app/entitlements.py`. The table is the only place on the server that knows what a package
includes. Package ids (`free`, `basic`, `standard`, `premium`), published prices, Paddle products and the
checkout were not changed.

## The table

| Feature | Id | Free | Basic | Standard | Premium | Enforced |
| --- | --- | :-: | :-: | :-: | :-: | --- |
| Basic match statistics | `match_statistics` | ✓ | ✓ | ✓ | ✓ | open |
| Match history | `match_history` | ✓ | ✓ | ✓ | ✓ | open |
| Champion guides | `champion_guides` | ✓ | ✓ | ✓ | ✓ | open |
| TFT composition guides | `tft_guides` | ✓ | ✓ | ✓ | ✓ | open |
| Basic post-game analysis (rules, in the app) | `basic_postgame` | ✓ | ✓ | ✓ | ✓ | open |
| Mathematical simulator | `simulator` | ✓ | ✓ | ✓ | ✓ | open |
| Coach lessons, briefs, counters | `coach_library` | | ✓ | ✓ | ✓ | server |
| Full post-game report | `postgame_report` | | ✓ | ✓ | ✓ | server |
| Player memory | `player_memory` | | ✓ | ✓ | ✓ | server |
| Advanced coaching history | `coaching_history` | | ✓ | ✓ | ✓ | server |
| Advanced text analysis, per month | `ai_text_analysis` | 0 | 100 | 300 | 600 | server |
| Pre-game scouting | `pre_game_scouting` | | | ✓ | ✓ | server |
| Live cards | `live_cards` | | | ✓ | ✓ | server |
| Written and spoken live lines, per month | `live_ai_text` | 0 | 0 | 300 | 600 | server |
| Video analysis | `video_analysis` | | | ✓ | ✓ | app |
| Interactive replay review | `replay_review` | | | ✓ | ✓ | app |
| Post-game analysis with exact times | `deep_timeline` | | | | ✓ | server |
| Questions to the live coach | `live_questions` | | | | ✓ | server |
| Personalized training plans | `training_plans` | | | | ✓ | server and app |
| Voice coach | `voice_coach` | | | | ✓ | server |
| Cloud storage | `cloud_storage` | | | | | not built |

New decisions in this table, which the owner has not confirmed yet:

- **Video analysis and replay review are in Standard, training plans are in Premium.** They were open to everybody in
  code that is not in an app release yet. The published package table already names a training plan under Premium;
  it says nothing about video.
- The `/drills` and `/training` endpoints moved from Basic to Premium with it. The app does not use them.
- The two monthly numbers are new. Before, there was only a limit per day for one of the texts.

"Player memory" is the memory on the server (mistakes remembered from reports). The memory of the personal coach
is a file on the player's computer: it can always be read, saved and deleted, with any package.

## Changing it

`ENTITLEMENTS` on the server holds only the differences. No release is needed; the server restarts.

```
ENTITLEMENTS={"training_plans":{"standard":true},"video_analysis":{"free":true},"ai_text_analysis":{"basic":200}}
```

- A feature with a monthly allowance takes a number (0 = not included), every other feature true or false.
- An unknown feature or package stops the server at startup with a clear message.
- The voice coach keeps its own setting, `VOICE_LIMITS` ([VOICE_COST_CONTROLS.md](VOICE_COST_CONTROLS.md)).
- The package table in the paywall window (`src/paywall/plans.ts`) is text and does not follow this setting. Change both.

## How it is enforced

1. `app/paywall.py` runs before every route under `/api/v1/coach`. It checks the login, then the package
   (`app/access.py`), then the feature behind the route (`ROUTES`, the longest prefix wins).
2. A route that is not in the map needs a paid package, so a new endpoint is never open by accident. A test fails
   until it is in the map.
3. Answers: 401 no valid login, 402 `subscription_required`, 403 `upgrade_required` with the package that has it,
   429 `too_many_requests`. A live connection closes with 4401, 4402, 4409, 4429. The formats are the old ones.
4. The end date is checked on every request. A cached status cannot extend a package.
5. VIP, Tester and a running FOUNDER month count as Premium, as before.
6. Deleting one's own stored data needs a login and no package.

**What the server cannot enforce.** Video analysis, replay review and the training pages work on the player's own
computer, without the server. The app asks `GET /api/v1/entitlements` and locks them, but somebody who changes the
app can skip that question. It costs the service nothing. When the server does not answer, these pages stay open,
so a paying player is never locked out by an outage. An app administrator has them open.

## Allowances

One text or spoken line is one unit, per UTC calendar month. It is taken in one database update before a model is
called, so parallel requests cannot pass the limit. It is given back when the answer came from the cache, failed,
or was not shown because a check refused it. When nothing is left the player gets the text of the rules and, in
the personal coach, a line that says why. Nothing stops working.

`GET /api/v1/entitlements` shows the package, every feature, the limit, what is used and when it starts again.

## One player, one subscription

Before Phase 10 every package was bought with a new checkout, so a player who moved from Basic to Premium had two running
subscriptions and paid for both. Now (`backend/app/services/billing.py`):

1. **Changing the package changes the subscription that runs.** `POST /api/v1/billing/checkout` answers 409 `change_package`
   when one runs. The app then asks `/billing/change/preview` (changes nothing), shows the amounts, and calls `/billing/change`
   after the player confirms. Up: the difference is charged now, and nothing changes if the payment fails. Down: the
   smaller package starts at once and the difference is taken off the next bill.
2. **An open checkout is used again** for two hours, with the package chosen last. Two browser tabs are one purchase. A paid one
   whose message is late answers `payment_processing`.
3. **A second subscription that appears anyway** (an old payment link) is noticed by the webhook through the new table
   `billing_subscriptions`. The better one gives the package; the other is cancelled at the end of its paid period, and this is
   tried again every hour while Paddle does not answer. **Nothing is refunded automatically:** the server log says
   "second subscription ... was cancelled; check if a refund is due".
4. **Refunds.** A full refund or a chargeback ends the access of the refunded period. It does not cancel the subscription in
   Paddle: do that there too, or it renews. Partial refunds change nothing.

Needed in Paddle: the notification destination must also send `adjustment.created` and `adjustment.updated`, and the API key
needs `subscription.read`, `subscription.write`, `transaction.read` and `transaction.write`.

Not decided by the code and worth a look by the owner: charging an upgrade at once and crediting a downgrade
(`_change_body`), and what is refunded for a second subscription.

`backend/tests/test_subscription_lifecycle.py` plays the whole life of a subscription against a stand-in for the Paddle
sandbox. It has **not** been run against the real sandbox.

## Known differences

- `profiles.is_admin` opens everything in the app, but the server does not read it. An administrator needs the VIP
  flag for the features on the server.
- The app treats a paid package without an end date as running; the server does not. Paddle always sends a date.

## Tests

`backend/tests/test_entitlements.py` asks every coach route with every package. `scripts/tests/entitlements.test.ts`
checks the app's side and that the published prices are the same.
