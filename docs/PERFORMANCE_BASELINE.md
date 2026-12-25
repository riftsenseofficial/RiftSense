# Performance baseline

Measured on 2026-12-25 on one laptop (i5-13420H, 64 GB, RTX 4050 Laptop, Windows 11), on mains power with a nearly empty, charging battery and
other programs open. Drawn videos, made-up accounts. Rows without a number were **not measured**.

| What | Result | How |
| --- | --- | --- |
| Reading a 24 s LoL video, 1080p, one look per second | 13.6 s | whole command, with starting the module and finding the interface |
| Reading a 12 s TFT video, 1080p | 13.4 s | the same |
| The same analysis again | 2.8 s | readings are kept |
| One picture, LoL | 206 to 227 ms | of that text about 160 ms; 3 runs |
| One picture, TFT | 199 to 219 ms | 3 runs |
| Processor while reading a picture | 34 to 40 % of the computer | |
| Memory of the video module | about 137 MB | after one picture |
| Graphics card | 0 % | the module does not use it |
| Local server start | 3.6 s | |
| Local server, `/health` and `/entitlements` | median 15 ms, 95 % under 23 ms | 200 requests each; close to Windows' own timer step, so the real time may be lower |
| Simple database query, one row | median 0.5 ms, 95 % under 0.75 ms | 500 queries, almost empty database |
| Production server, first answer | 28.3 s, then 0.1 s | free plan sleeps |
| Gemini, shortest question | 8 to 15 s, once over 60 s | see [AI_COACH_QUALITY_REPORT.md](AI_COACH_QUALITY_REPORT.md) |
| App window reachable, **debug** build | 5.9 s | one start; not a figure for users |
| Cold and warm start, idle and active use, tray, shutdown, leaks (release build) | not measured | `scripts/e2e/measure.ts` is written but has never run |

On battery the same analysis took more than 90 s once, so the time depends strongly on power.

To measure the rest (opens and closes windows for about 10 minutes): `node scripts/e2e/build.mjs --release`, set `E2E_EXE` to
`src-tauri/target/release/app.exe`, then `node scripts/e2e/measure.ts report.json`.
