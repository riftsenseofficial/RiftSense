# Quality of the coach

State on 2026-12-25. The coach has two layers: rules on the player's computer find the facts and write an answer; the provider (Gemini)
may only reword it. When that fails, the player gets the rules' answer.

## Rules: Verified

The five questions were asked in the real app in English and Serbian, on made-up matches, and the answers equal the source:

| Question | Answer |
| --- | --- |
| Why did I lose my previous match? | One match; −5 600 gold, dragon 15:00, Baron 25:00, death 14:20 |
| My three biggest recurring mistakes? | Mistakes with their counts (20 of 20, 10 of 20) |
| Am I improving over my last 20 matches? | Numbers of both halves |
| Which matches support that? | The 20 matches, listed |
| Show me the replay timestamp | The times from the match timeline |

Tests that stay (`scripts/tests/personalCoach.test.ts`): every match, moment and time in an answer has to exist in the source, both
languages have to say the same numbers, and an answer without data says what is missing.

## Written answers with the real Gemini key: Failed today

`node scripts/e2e/coach.ts report.json`, 14 questions (LoL and TFT, both languages, follow-ups, no matches), made-up matches only:

| Result | Questions |
| --- | --- |
| Written answer shown | **1** |
| No answer within 20 s | 10 |
| Answer refused by RiftSense's check (number or claim without a source) | 2 |
| Provider not asked, because there are no matches | 1 |

Why:

- **Slow provider.** "Say hello" alone took 8 to 15 s, once over 60 s, while the same Google address answered in 0.15 s. The setting
  `gemini-3.5-flash` is served by `gemini-3.6-flash`.
- **Free key: 20 requests a day.** A second run got HTTP 429 (limit 20 per day for this model). A free key cannot serve players. These checks used up the
  day's quota; if production uses the same Google project, written answers were unavailable there until the reset.

The one written answer (Serbian) had no wrong number. It did add two things that are not in the facts: "loss of map control" and
advice about recall timing. The check catches invented numbers and sources, **not such wording**. One answer is too few to judge quality.

In all 13 cases without a written answer the player keeps the rules' answer, so the coach never goes silent.

## Not checked

Written answers in English and for TFT (none arrived), voice with the real provider, and conversations over several written answers.

## Needed

A paid Gemini key with a spending limit, then `scripts/e2e/coach.ts` again. If answers still take more than about 10 s, choose a faster model.
