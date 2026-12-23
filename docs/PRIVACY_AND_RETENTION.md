# Privacy and retention

What RiftSense stores, where, for how long, and how it is deleted. This describes the code of 2026-12-23. It is an
engineering document and **not a privacy policy**: that one still has to be written and checked by a lawyer.

## On the player's computer

| Data | How long | Deleting it |
| --- | --- | --- |
| Match analyses, notes, saved simulations, memory and conversations of the coach | Until the player deletes them | In the app; uninstalling can leave the folder |
| Video reports, pictures, clips, notes about recordings | Until removed | "Remove" at the recording. The video file itself is never touched |
| Readings of the newest 10 analysed recordings | Replaced by newer ones | With "Remove" |
| Crash log | Until deleted | A file in the app's folder; it is not sent anywhere |
| Last known package | Until the next answer of the server | – |

Recordings are not uploaded. There is no cloud storage.

## On the server (Postgres, Redis, Qdrant)

| Data | Why | How long |
| --- | --- | --- |
| Account: user id, Riot ID, server, PUUID, package, end date, Paddle ids | Package and matches | While the account exists |
| Match summaries: champion, items, result, numbers | Statistics and history | While the account exists, then without the player. `MATCH_LINK_DAYS` can cut the link earlier; it is 0 (off) |
| Remembered mistakes (Qdrant) | Player memory | Until deleted |
| Progress in drills | Training | Until deleted |
| Monthly counters of texts and voice | Allowances | 13 months (`USAGE_KEEP_MONTHS`) |
| Usage per day for costs | Costs | Kept; there is no player in it |
| Cached answers under a hash | Cost | 6 hours |
| Follow-up conversations of the lesson search | Context | A short time in Redis |
| Sampled matches of high-ranked players | Tier list | 30 days, VALORANT 90 days, no names |

Questions, facts and recordings sent to the coach are not stored under the player. Logs contain technical events and user
ids, no login tokens. How long the host keeps logs and backups is set at the host and was not checked.

In Supabase: login (e-mail), profile with the package, FOUNDER 100 claims.

## Others who receive data

| Who | What | When |
| --- | --- | --- |
| Google (Gemini) | Facts about matches, the question, a voice recording | Written answers or voice, only if used. In the personal coach, e-mail addresses, links, phone numbers and player names with a tag are removed before sending |
| Microsoft (Edge voices), ElevenLabs if configured | The sentence to speak | Voice |
| Riot Games | Riot ID and match ids | Looking up matches |
| Paddle | Payment data; RiftSense gets no card numbers | Buying |
| Supabase, Render, Qdrant, Resend | Hosting, login, memory, welcome e-mail | Always, where configured |

With a free Gemini key Google may use the content to improve its products; with a paid one it does not
(ai.google.dev/gemini-api/docs/pricing). Production needs the paid tier.

## Consent

- **Microphone:** off until the player agrees. The agreement can be taken back. The recording exists only while a key or button is held.
- **Recordings of games:** the player picks the file and confirms that the game is over. RiftSense does not record the screen. Other people's
  names and voices can be in a recording; it stays on the computer.
- **Written answers of the coach:** off until turned on.

## The player's rights

| | Where |
| --- | --- |
| Copy of the server's data | Settings, "My data", or `GET /api/v1/users/me/export` |
| Deleting the account | Settings, "My data", or `DELETE /api/v1/users/me` |
| Deleting only memory or drill progress | `DELETE /api/v1/coach/memory/mistakes`, `DELETE /api/v1/coach/training/progress`; no package needed |
| Copy and deletion of the coach's memory on the computer | Personal coach, "Memory" |

Deletion removes the account, memory, progress, counters and cached status, then the Supabase login with its profile. Match
summaries stay as anonymous statistics. A running subscription has to be cancelled first, so nobody pays for a deleted account.
If one part cannot be reached, the app says so and a second try finishes the rest.

**What stays:** the link between a used FOUNDER 100 place and a League account, so a place cannot be claimed twice; payment
records at Paddle; the data on the player's computer. The privacy policy has to say this.

## To decide

1. A privacy policy and terms on the website, with the company's name and contact. The app has none today.
2. A period for match summaries (`MATCH_LINK_DAYS`). It is off because turning it on changes data that already exists.
3. Data processing agreements with the companies above, and whether data leaves the EU.
4. A minimum age. Nothing asks for it now.
5. Retention of logs and backups at the host.
