# RiftSense: prioriteti implementacije

Datum: 2026-12-21. HEAD `main` = `d17a8aa9f9bbc86c3676c5a4f3051afb09555e78`. Lokalne nekomitovane izmjene iz Faza 1 i 2 (korisnikov računar) **nisu dostupne** i nisu pregledane. Produkcija (Render, baze, ključevi): **UNKNOWN** osim gdje je navedeno.

Testovi nad ovim commitom: backend pytest **248 passed / 0 failed**; frontend `tsc` ok; `test:coach` **34/34**; `vite build` ok; Rust testovi **nisu pokrenuti** (Linux kontejner nema GTK biblioteke, nije greška koda).

## Iskrena procjena u jednom pasusu

RiftSense je danas desktop companion sa backendom koji koristi **pravila + Gemini za formulaciju teksta** i jedan meta sampler (Challenger/GM, EUW+EUNE, 30 dana). Kod je uredan i dobro pokriven testovima za tok i fallback. Ali: nekoliko in-game funkcija krši Riot pravila, status registracije i licence izvora (OP.GG) je nepoznat, prikupljanje nije nezavisno 24/7, nema centralnog Riot limita ni backupa, statistika ima jake pristrasnosti, i nema mjerenja kvaliteta savjeta. Da postane pouzdana platforma koja se kontinuirano poboljšava, prvo treba usklađenost i operativna stabilnost, pa mjerenje, pa tek onda modeli.

## P0: kritično (prije daljeg rasta ili naplate)

| ID | Nalaz | Fix | Složenost | Zavisnosti |
|---|---|---|---|---|
| RC-05 | Registracija proizvoda / production ključ UNKNOWN; naplata zahtijeva status Approved/Acknowledged | registrovati sa opisom svih funkcija | S (rad), čekanje na Riot | – |
| RC-01 / AI-02 | In-game makro naredbe (`src/engine/coach/macro.ts:65-94`, `live_coach.py:184-204`) | spojiti PR #29 ili ukloniti | S-M | PR #29, #31 |
| RC-03 / AI-01 | Gemini odgovara na pitanja tokom meča (`live_coach.py:86-167`) | ugasiti u igri, premjestiti van meča | S | – |
| RC-02 | "power spike" poruka (`live_coach.py:204`) | ukloniti | S | RC-01 |
| RC-04 | Nema "not endorsed by Riot Games" teksta | dodati (UI izmjena, traži dozvolu) | S | odluka korisnika |
| RC-07 | OP.GG nezvanični API (`src-tauri/src/meta.rs:17`) | vlastiti agregati ili pisana dozvola | M | DC-03 |
| RC-08 | Nema brisanja naloga ni politike zadržavanja | `DELETE /users/me`, politika privatnosti, rokovi | M | Supabase, Qdrant |
| RC-13 | Treniranje na Riot podacima bez dozvole | kapija: ne trenirati dok Riot ne odobri | S (proces) | RC-05 |
| AI-03 | LLM tekst bez grounding provjere, ide u trajnu memoriju | grounding + memorija samo iz pravila | M | PR #33 |
| DC-01 / CL-01 | Collector u web procesu, free plan spava | zaseban worker | S-M | – |
| DC-02 / CL-02 | Nema centralnog Riot rate limitera | Redis token bucket + prioriteti | M | Redis |
| DC-06 | Klijent upisuje proizvoljne mečeve u kolektivnu bazu (`routers/matches.py`) | samo `match_id`, podaci sa servera | S-M | – |
| CL-03 | Backup baze sa probom vraćanja ne postoji (UNKNOWN) | dnevni dump + mjesečna proba | S | storage |

### Testovi prihvatanja za P0 (sažeto)
- Skener teksta: nijedan in-game izlaz (backend + `src/engine/coach` + `src/overlay/voice.ts`) ne sadrži imperativ iz zabranjene liste niti "power spike".
- WS pitanje tokom meča → `disabled_in_game`.
- Boilerplate vidljiv na glavnom ekranu i sajtu.
- `DELETE /users/me` briše sve tragove (Postgres, Qdrant, Supabase, Redis).
- LLM sa izmišljenim brojem → `source="rules"`; Qdrant payload = tekst pravila.
- 2 web replike + worker: Riot poziva u prozoru ≤ limit; web restart ne prekida collector heartbeat.
- POST meča sa lažnim KDA ne mijenja agregate.
- Restore iz backupa u praznu bazu prolazi i brojevi redova se poklapaju.

## P1: važna poboljšanja

| ID | Nalaz | Fix | Složenost |
|---|---|---|---|
| AI-04 | Hash "embeddingi" bez semantike, nekalibrisan prag | eval skup, filteri + višejezični embedding | M |
| AI-05 | `recent()` ne vraća najnovije | `order_by created_at` | S |
| AI-06 | Podsjetnici iz memorije usred igre | prebaciti na loading/death ekran | S |
| AI-07 | Benchmarkovi: fiksni brojevi, samo pobjednici, bez patcha/ranga | percentili iz `meta_games` po kanti | M |
| AI-08 | Dupli izvori preporuka (OP.GG, backend, lokalni engine) | jedan servis po domenu | L |
| AI-09 | `smart-items` sa `min_games=1` i uzročnom tvrdnjom | uslovljavanje, purchase order, tekst | M |
| AI-10 | Hardkodirane tabele (item tagovi, tajmeri) | verzionisana baza znanja | M |
| AI-11 | Jezik prompta fiksno srpski; imena igrača u promptu | `lang` parametar, uloge umjesto imena | S |
| AI-12 | Javni `patch-tip` troši Gemini kvotu | rate limit + serverski keš | S |
| AI-13 | Nema evaluacije, feedbacka ni verzije prompta | `prompt_version`, zlatni skup, thumbs | M |
| DC-03 | Uzorak samo apex EUW/EUNE, bez ranga po meču | stratifikacija po platformi i rangu | M |
| DC-04 | 30 dana istorije | dugoročni dnevni rollup | S-M |
| DC-05 | Nema timelinea/purchase order | feature-i za podskup mečeva | M |
| DC-07 | ME1 nije u Riot dokumentaciji; rutiranje SEA nepotvrđeno | smoke test po platformi | S |
| DC-08 | `x-forwarded-for` spoofing; nema Alembic | trusted proxy; Alembic | S / M |
| CL-04..07 | Fail-fast tajne, `/ready`, migracije, monitoring/alarmi | vidi `CLOUD_ARCHITECTURE.md` | S-M |
| RC-06 | Free tier/transformativnost i konflikt TOS 2013 vs GP 2025 | razjasniti sa Riotom | S |
| RC-09 | Riot ID drugih igrača i glas idu Geminiju/TTS | minimizacija, pristanak, provjera uslova | S-M |
| RC-10 | "threat", "tilt", "weak link" oznake igrača | samo na loading ekranu, neutralno, pitati Riot | S |

## P2: buduća proširenja

| Stavka | Opis | Zavisnosti |
|---|---|---|
| Globalna inteligencija | sve platforme, hijerarhijski fallback, intervali povjerenja (`CLOUD_ARCHITECTURE.md` §4) | DC-02, DC-03, prod ključ |
| Statistički modeli | CatBoost/LightGBM za stanje igre, sa registry-jem i rollbackom | RC-13 kapija, DC-05 |
| Lični napredak | `player_metric` percentili i trendovi | DC-05 |
| Fine-tuning stila | LoRA na open-weight modelu, samo odobreni primjeri | RC-13, ≥ hiljade primjera |
| RC-11, RC-12 | game.cfg u registraciji; test da nema reklama u igri/loading ekranu | – |
| AI-11 injection | dodatno čišćenje ulaza | – |

## Redoslijed (roadmap)

1. **Sedmica 1-2 (usklađenost):** RC-01/02/03 (spojiti #29 ili ugasiti), RC-04 (uz dozvolu za UI), pokrenuti RC-05 registraciju, zamrznuti RC-13.
2. **Sedmica 2-4 (operativa, ~50 EUR):** VM + docker compose sa zasebnim workerom (DC-01), Riot gateway (DC-02), backup + proba (CL-03), `/ready` + alarmi (CL-05/07), fail-fast tajne (CL-04), DC-06.
3. **Mjesec 2 (kvalitet):** spojiti #33-#35 nakon reviewa; grounding svuda (AI-03); `prompt_version` + feedback + zlatni skup (AI-13); RC-08 brisanje naloga i politika privatnosti; RC-07 zamjena OP.GG.
4. **Mjesec 2-3 (podaci):** stratifikovano uzorkovanje i rang po meču (DC-03), timeline feature-i (DC-05), rollup i dugoročna istorija (DC-04), benchmark percentili (AI-07).
5. **Mjesec 3+ (inteligencija):** baza znanja + RAG (roadmap §2), više platformi, pa modeli tek nakon Riot odgovora.

## Otvorena pitanja za vlasnika (UNKNOWN)
- Da li je RiftSense registrovan na Riot Developer Portalu i sa kojim statusom? Production ili dev ključ?
- Stvarni Render planovi, broj replika, `META_*` varijable, `GEMINI_MODEL`, da li je `QDRANT_URL` postavljen, ima li backupa?
- Koliko mečeva je trenutno u `meta_games` (`GET /api/v1/meta/status`)?
- Da li postoji politika privatnosti na sajtu (riftsense.live) van ovog repoa?
