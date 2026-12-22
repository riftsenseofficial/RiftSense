# How the coach is checked

## Rules (every build)

`npm run test:coach`, file `scripts/tests/personalCoach.test.ts`. All matches in it are made up.

| Risk | Check |
|---|---|
| Too little data called a pattern | Limits of 10 matches, 3 hits, 30 % and one below each |
| Missing data counted as fine | Matches without the value are left out |
| A link sold as a cause | The wording for a clear and an unclear difference |
| Agreeing to please | A liked build with worse results gets "not supported"; a small sample gets no verdict |
| A preference changes the facts | The profile is identical with and without it |
| Generic goals | No goal without 10 matches; baseline and target come from the player's own values |
| Goal reached by playing on | The sixth match of a five-match goal does not count |
| An exercise gives away the end | Nothing after the stop or out of sight in the text shown before the choice |
| "Only one right answer" | No choice is called wrong |
| Answer without evidence | Each intent, both games, with and without data, in all tones: facts, or a sentence saying what is missing |
| Tone changes facts | Facts are identical in all five tones |
| Private data leaves | Scrubbing, packet size, no ids |
| Deletion leaves traces | Match, player and profile |

## Written answers (every request)

`backend/app/services/personal_coach.py`. A text that fails one check is dropped and the rules' answer is shown.

1. It matches the schema: 1 to 6 paragraphs of a known kind.
2. A paragraph about the player names at least one fact, and every named source exists in the packet.
3. Every number stands in the facts named for **that** paragraph (rounding allowed).
4. No links, markup, hidden characters or talk about models or instructions.

What these checks cannot see: a wrong conclusion without a number, a wrong name, numbers written as words. That is why
the facts stand below every written answer.

`backend/tests/test_llm_gateway.py` covers these checks, provider switching, retries, the deadline, limits, cache,
cancelling and text that tries to give instructions. It uses fake providers.

## Not measured yet

No real model was asked while this was built, because there is no key in the development environment. Before written
answers are recommended to players, run this by hand:

1. At least 30 questions, both games, both languages, all five tones, from accounts that agreed to it.
2. Count: answers dropped and why (`reason`), wrong claims among those shown, unnatural Serbian, time, tokens.
3. Two people judge each answer on its own: true, useful for this player, respectful.
4. Suggested bar: no invented fact, under 15 % dropped, under 10 s for nine of ten.

Also open:

- The pattern limits need real players. Useful sign: do goals started from a pattern move its number more than matches
  without a goal?
- "Helpful" and "not helpful" stay on the player's computer. Collecting them needs the player's consent and a decision.
- Match data shows what happened, not what the player thought. A coach's opinion on a sample of patterns is still needed.
