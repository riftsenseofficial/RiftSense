# RiftSense: cloud arhitektura (trenutno stanje i predlog)

Datum: 2026-12-21. HEAD `main` = `d17a8aa`. Ovo je **predlog**, ništa nije deployovano. Cijene su procjene i treba ih provjeriti na dan kupovine (izvori na dnu).

## 1. Trenutno stanje (iz repozitorijuma)

| Komponenta | Dokaz | Stanje |
|---|---|---|
| FastAPI web | `render.yaml:7-13` (Docker, `plan: free`, Frankfurt), `backend/Procfile`, `backend/railway.json` | jedan web servis; free plan spava |
| Postgres | `render.yaml:72-77` `plan: free` | backup/PITR: **UNKNOWN** (free plan ga obično nema; provjeriti) |
| Redis (Key Value) | `render.yaml:64-68` `plan: free` | perzistencija **UNKNOWN** |
| Qdrant | `QDRANT_URL` `sync: false` (`render.yaml:35-38`) | da li je postavljen: **UNKNOWN**; bez njega memorija je isključena (`main.py:45-59`) |
| Pozadinski poslovi | `asyncio.create_task` u web procesu (`main.py:80-89`) | nema workera, nema schedulera |
| Health | `main.py:128-130` vraća `ok` bez provjere baze/Redisa | nema readiness provjere |
| Monitoring/alarmi | ništa u repou | **nema** |
| Migracije | `create_all` + `migrations.py` na startu | nema Alembic |
| Lokalni dev | `backend/docker-compose.yml` (api, postgres, redis, qdrant) | dobar temelj za VM deploy |
| Sigurnosni default-i | `config.py:30` `jwt_secret="change-me"`, `:42` `admin_api_key="change-me-admin"` | ako env fali, server startuje sa poznatim vrijednostima |

### Nalazi
- **CL-01 (P0)** Pozadinsko prikupljanje vezano za web proces i free plan. Fix: zaseban worker. Složenost S-M. Test: web restart ne prekida `meta:collector:status`.
- **CL-02 (P0)** Nema centralnog Riot limitera (vidi DC-02).
- **CL-03 (P0)** Nema backupa baze sa provjerenim restore-om (UNKNOWN u produkciji → tretirati kao nepostojeće dok se ne dokaže). Fix: dnevni `pg_dump` u objektni storage (R2/B2/Hetzner Storage Box) + mjesečna proba vraćanja. Test: restore u praznu bazu, `count(*)` se poklapa.
- **CL-04 (P1)** Fail-fast konfiguracija: start mora pasti ako je `JWT_SECRET`/`ADMIN_API_KEY` default u produkciji. Složenost S.
- **CL-05 (P1)** Health/readiness: `/health` (živ) i `/ready` (DB, Redis, Qdrant, starost collector heartbeat-a). S.
- **CL-06 (P1)** Alembic migracije umjesto `ALTER` na startu; migracija kao poseban korak deploya. M.
- **CL-07 (P1)** Monitoring i alarmi (nema ničega). M.

## 2. Šta mora ostati na računaru igrača

Riot daje ove podatke **samo lokalno**, pa ih cloud ne može dobiti sam:
- **Live Client Data API** (`https://127.0.0.1:2999`, `src-tauri/src/live/poller.rs:14`): stanje meča u toku (vlastiti HP, gold, iteme, događaje, ko je mrtav).
- **LCU** (League klijent, lockfile; `src-tauri/src/lcu/connector.rs`): champion select, lobi, rune/item import, istorija mečeva iz klijenta.
- **Overlay prozor, hotkeys, glas, mikrofon** (`src-tauri/src/overlay.rs`, `mic.rs`, `tts.rs`).
- **Izmjena `game.cfg` za Borderless** (`src-tauri/src/gamecfg.rs`).

Sve ostalo (meta, statistika, post-game iz Match-V5, baza znanja, LLM, memorija igrača, modeli) može i treba da radi u cloudu, 24/7, bez korisnikovog računara. Aplikacija šalje snapshotove na backend samo dok igra traje.

## 3. Ciljna arhitektura

```
                ┌──────────────── Cloud (EU, npr. Frankfurt/Nürnberg) ───────────────┐
 Tauri app ───► │ API (FastAPI, 1-N replika, stateless)                              │
  (LCU, Live)   │   └─ čita: Postgres, Redis, Qdrant; piše: jobs u queue             │
                │ Scheduler (1 instanca, leader lock u Redisu / Postgres advisory)    │
                │   └─ upisuje periodične poslove: ladder refresh, rollup, prune,    │
                │      knowledge sync (DDragon/patch), eval run, backup              │
                │ Workeri (Arq/Dramatiq/Celery; ili Postgres-queue npr. procrastinate)│
                │   ├─ riot-collector (po regiji, prioritet nizak)                   │
                │   ├─ riot-ondemand (post-game, scouting; prioritet visok)          │
                │   ├─ aggregator (rollup tabele, confidence)                        │
                │   └─ llm/knowledge (embeddings, patch tips, eval)                  │
                │ Riot gateway: jedini kod koji zove Riot; Redis token bucket po     │
                │   (regija, metod) iz X-App/Method-Rate-Limit zaglavlja             │
                │ Postgres (managed ili VM) + dnevni pg_dump → objektni storage      │
                │ Redis (AOF) – rate limit, keš, queue                               │
                │ Qdrant – memorija igrača + baza znanja (zasebne kolekcije)         │
                │ Monitoring: Prometheus/Grafana Cloud ili Better Stack, Sentry       │
                └────────────────────────────────────────────────────────────────────┘
```

Principi:
1. **Trajno zakazivanje:** posao = red u bazi/queue sa statusom, pokušajima, `next_run_at`. Restart nastavlja gdje je stao (idempotentno, ključ = `match_id`).
2. **Jedan Riot gateway**, prioriteti: live/post-game > scouting > collector. Collector koristi samo ostatak budžeta.
3. **Automatski restart:** Docker `restart: unless-stopped` (već u `docker-compose.yml`) ili platformski health check; worker heartbeat u Redisu.
4. **Backup:** dnevni dump, 7 dnevnih + 4 sedmična + 3 mjesečna, enkripcija, proba vraćanja mjesečno. Qdrant snapshot sedmično (memorija igrača se može regenerisati iz Postgresa ako se greške čuvaju i tamo).
5. **Monitoring i alarmi:** uptime `/ready`; alarmi: collector heartbeat > 15 min, Riot 429 > 5 %/10 min, Riot 401/403 (ključ istekao), LLM greške > 10 %, disk > 80 %, backup nije uspio.
6. **Dashboard svježine i pokrivenosti:** po (platforma, rang kanta, patch): broj mečeva danas/7 dana, posljednji meč, % sa timelineom, broj šampion×uloga iznad praga. Izvor: rollup tabela + `/meta/status` (već postoji, `routers/meta_public.py:123`).

## 4. Globalna i regionalna inteligencija

### Platforme
Sve platforme iz Riot dokumentacije (BR1, EUN1, EUW1, JP1, KR, LA1, LA2, NA1, OC1, TR1, RU, PH2, SG2, TH2, TW2, VN2; ME1 UNKNOWN, vidi DC-07) u tabeli `platforms(code, regional, enabled, weight, daily_budget)`. Collector radi po platformi; budžet se dijeli proporcionalno veličini i potrebi (platforme ispod praga dobijaju više dok ne dostignu minimum).

### Model podataka (agregati)
- `match` (match_id, platform, patch, queue, duration, played_at, rank_bucket, rank_method)
- `participant` (match_id, champion, role, win, spells, runes, final_items, kda, cs, gold, damage)
- `participant_timeline_features` (gold/cs/xp @10/15/20, prvi back, objektivi, kill participation)
- `item_purchase` (match_id, participant, item, t_seconds, order_idx, undone)
- `agg_champion` (dimenzije: platform|region|global, rank_bucket, patch, queue, champion, role, duration_bucket) → games, wins, pick, ban
- `agg_matchup` (+ opponent_champion), `agg_item_path` (prva 3 završena itema), `agg_game_state` (npr. gold diff kanta @15)

### Pouzdanost i fallback
- Za svaku ćeliju: `n`, WR, 95 % Wilson interval, i **empirijsko Bayes skupljanje** ka roditelju: `p̂ = (w + k·p_parent)/(n + k)`.
- Hijerarhija roditelja: platforma → regionalni klaster → globalno; rang kanta → susjedne kante; patch → prethodni patch (samo ako šampion/item nije mijenjan u patch notes-u).
- Prikaz: "nedovoljno podataka" ispod `n_min`; uvijek prikazati izvor nivoa ("EUW Emerald+, 16.24, 1.240 mečeva" ili "globalno, jer EUW ima 40").
- **Bez regionalnih stereotipa:** razlike između regiona prikazati samo kad interval ne preklapa i uzorak je stratifikovan po rangu; tekst opisuje podatke ("na KR se Ahri mid igra češće"), nikad osobine igrača ("KR igrači su agresivniji").
- **Korelacija vs uzrok:** WR po itemu/runi/stanju igre označen kao "povezano sa pobjedom". Uslovljavanje na trajanje i stanje igre (gold diff @15) smanjuje, ali ne uklanja, pristrasnost.

## 5. Troškovi i skaliranje (procjena)

### Pretpostavke (PRETPOSTAVKA, provjeriti)
- Aktivan korisnik: 4 meča dnevno; post-game 2 Riot poziva; scouting ~60 poziva po meču uz keš (hladno ~130).
- LLM po meču: ~4.000 ulaznih + ~1.200 izlaznih tokena (scouting + post-game + nekoliko in-game kartica).
- Gemini "flash" klasa cijena: oko 0,30 USD / 1M ulaznih i 2,50 USD / 1M izlaznih tokena. **Cijena se mijenja: provjeriti na https://ai.google.dev/gemini-api/docs/pricing**.
- Meta meč u bazi ≈ 4 KB (game + 10 picks + indeksi); izvedeni timeline feature-i ≈ 5-10 KB.

### Riot budžet zahtjeva
| Korisnici | Riot poziva/dan (korisnici) | Prosjek req/s | Komentar |
|---|---|---|---|
| 100 | ~25.000 | ~0,3 | dev ključ (100 / 2 min ≈ 72.000/dan ukupno) je pretijesan zbog vrhova; treba **production ključ** |
| 1.000 | ~250.000 | ~3 (vrhovi 15+) | production ključ obavezan; keš i prioriteti |
| 10.000 | ~2.500.000 | ~30 (vrhovi 150+) | iznad uobičajenih limita jednog ključa po regiji: **mora** se smanjiti hladni scouting (manje mečeva po igraču, duži keš, lokalni LCU podaci prvo) |

Production limiti RiftSense ključa: **UNKNOWN** (zavise od odobrenja). Collector dobija samo ostatak.

### Rast baze
- 10.000 meta mečeva/dan × 30 dana ≈ 300.000 mečeva ≈ **1,2 GB**; sa timeline feature-ima za 30 % ≈ +0,5-1 GB. Agregati dugoročno: desetine MB po patchu.
- `match_summaries` i memorija igrača: zanemarljivo do 10k korisnika (< 1 GB).

### LLM tokeni mjesečno
| Korisnici | Ulaz | Izlaz | Trošak (uz gornju cijenu) |
|---|---|---|---|
| 100 | ~48M | ~15M | ~50 USD |
| 1.000 | ~480M | ~150M | ~520 USD |
| 10.000 | ~4,8B | ~1,5B | ~5.200 USD |

Smanjenje: LLM samo za plaćene tierove (već tako, osim `patch-tip`), keš po (patch, šampion, matchup), kraći izlaz, "lite" model za kartice, bez LLM-a u igri (to traži i Riot politika). Realno 30-60 % manje.

### Hosting po veličini (procjena, EUR/mjesec)
| | 100 korisnika | 1.000 | 10.000 |
|---|---|---|---|
| Compute (API + workeri) | 1 VM 4 vCPU/8 GB, ~10-20 | 2-3 VM, ~40-70 | 4-8 VM ili managed, ~200-400 |
| Postgres | na istoj VM | managed ~25-60 | managed HA ~150-300 |
| Redis + Qdrant | na istoj VM | VM ~10-20 | managed/VM ~50-150 |
| Backup storage | ~1-5 | ~5 | ~20 |
| Monitoring | free tier (Better Stack/Grafana Cloud/Sentry) | ~0-30 | ~50-150 |
| LLM | ~45 (ili manje uz limit) | ~300-480 | ~3.000-4.800 |
| **Ukupno** | **~60-90** (bez limita LLM-a) | **~400-650** | **~3.500-6.000** |

### Početni deploy oko 50 EUR/mjesečno
- 1 Hetzner Cloud VM (x86, 4 vCPU / 8 GB, Njemačka) sa `docker compose`: API, worker, scheduler, Postgres 16, Redis (AOF), Qdrant. Cijene su se u 2026. mijenjale, provjeriti: https://www.hetzner.com/cloud.
- Dnevni `pg_dump` + Qdrant snapshot u Hetzner Storage Box ili Cloudflare R2.
- Uptime + alarmi: Better Stack ili UptimeRobot free; greške: Sentry free.
- LLM: tvrdi dnevni limit tokena (npr. ~1-1,5 EUR/dan) u Redisu, preko limita tekst pravila (fallback već postoji).
- Cilj: ~15-25 EUR infrastruktura + ≤25-30 EUR LLM = **~50 EUR**. Kompromis: jedna mašina = jedna tačka kvara; uz dnevni backup i skriptu za podizanje nove VM za < 1 h to je prihvatljivo za beta fazu.
- Alternativa bez administracije servera: Render (Starter web + Background Worker + plaćeni Postgres i Key Value) obično izlazi skuplje za isti RAM; provjeriti https://render.com/pricing.

### Izvori cijena
- Gemini API: https://ai.google.dev/gemini-api/docs/pricing
- Hetzner Cloud: https://www.hetzner.com/cloud i najava promjena cijena https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/
- Render: https://render.com/pricing
