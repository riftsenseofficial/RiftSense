# RiftSense: audit prikupljanja podataka

Datum: 2026-12-21. HEAD `main` = `d17a8aa`. Lokalne nekomitovane izmjene iz Faza 1 i 2 nisu dostupne. Produkciona konfiguracija je **UNKNOWN** osim gdje je navedeno. Oznake kao u `AI_SYSTEM_AUDIT.md`.

## 1. Izvori podataka

| Izvor | Gdje | Šta se čuva |
|---|---|---|
| `MetaCollector` (LoL, server Riot ključ) | `backend/app/services/meta_collector.py` | `meta_games` + `meta_picks` (bez igrača) |
| Post-game analiza (plaćeni korisnik) | `services/postgame.py:257-263` | `match_summaries` (vezano za `user_id`) |
| `POST /api/v1/matches` (bilo koji registrovani korisnik) | `routers/matches.py:15-36` | `match_summaries` iz **podataka koje šalje klijent** |
| Scouting (Riot API, keš u Redisu) | `services/player_scout.py` (TTL `:36-39`) | samo Redis keš (7 dana mečevi, 10 min rang) |
| Javni profili igrača | `routers/players.py`, `services/player_profile.py` | Redis keš |
| VALORANT sampler | `services/valorant_collector.py` | `val_games`/`val_picks`, 90 dana |
| OP.GG (klijent) | `src-tauri/src/meta.rs:17` | localStorage keš u aplikaciji |
| LCU / Live Client (PC igrača) | `src-tauri/src/lcu/*`, `src-tauri/src/live/*` | lokalno; snapshot ide na WS (ne čuva se) |

## 2. Odgovori na pitanja iz zadatka

| Pitanje | Repo default (VERIFIKOVANO) | Produkcija |
|---|---|---|
| Koji regioni | `meta_platforms = ["euw1","eun1"]` (`config.py:152`) | **UNKNOWN** (`render.yaml` ne postavlja `META_PLATFORMS`, pa vjerovatno default) |
| Koji rangovi | samo Challenger + Grandmaster (`config.py:153`), lista sortirana po LP (`meta_collector.py:176`) | UNKNOWN |
| Rang se čuva po meču? | **Ne.** `MetaGame` nema kolonu ranga (`models.py:102-116`) | – |
| Polja meča | patch, queue, trajanje, banovi, vrijeme; po igraču šampion, uloga (`teamPosition`), pobjeda, spellovi, rune (6+3), drveta, **konačni** inventar 0-5 (`meta_collector.py:93-126`) | – |
| Match-V5 timeline | **Ne prikuplja se** u collectoru. Timeline se čita samo na zahtjev: post-game (`routers/postgame.py:47`) i scouting junglera (`player_scout.py:175`) | – |
| Razdvajanje patcheva | `gameVersion` major.minor (`meta_collector.py:38-43`); "najnoviji patch" = patch posljednjeg odigranog meča (`tierlist.py:51-54`) | – |
| Duplikati | PK `match_id` + `ON CONFLICT DO NOTHING` (`meta_collector.py:196-206`), plus provjera poznatih ID-eva (`:189-194`) | – |
| Preživljava restart | Djelimično: kursor kroz ladder je u Redisu (`:186`), ladder keš 6 h; nema checkpointa posla. Redis na Render free planu: perzistencija **UNKNOWN** | UNKNOWN |
| Više replika | Svaka replika pokreće svoj collector (`main.py:81-84`). Kursor je dijeljen (Redis `INCRBY`), dedup u bazi radi, ali **svaka replika ima svoj `Pacer`**, pa se brzina zahtjeva množi brojem replika | UNKNOWN broj replika (`render.yaml` 1 servis) |
| Dijeljeni rate limit | **Ne.** `Pacer` (`meta_collector.py:130-147`) važi samo za collector u tom procesu. Scouting, post-game, profili, founder i VALORANT pozivaju Riot direktno (`riot.py:322-337`) bez zajedničkog budžeta | – |
| Radi li 24/7 nezavisno | **Ne.** Collector je `asyncio` task unutar web procesa. `render.yaml:3-5` sam kaže da free plan spava i pauzira collector; `render.yaml:13` `plan: free` | UNKNOWN stvarni plan |
| Istorija | `meta_retention_days = 30` (`config.py:158`), lookback 4 dana (`:157`); `match_summaries` bez brisanja (zauvijek); VALORANT 90 dana (`config.py:54`) | UNKNOWN obim |
| Koriste li AI preporuke te podatke | Da: tier lista, buildovi, `smart-items`, patch-tip statistike (`meta_public.py`). Post-game benchmark koristi **`match_summaries`**, ne `meta_games` (`postgame.py:148-162`). Scouting matchup WR koristi `match_summaries` (`services/meta.py`) | – |

## 3. Nalazi

### DC-01. Collector nije nezavisan servis
- **Dokaz:** `backend/app/main.py:80-84, 93-97`; `render.yaml:3-5, 13`.
- **Ponašanje:** Ako web servis spava, restartuje se ili se skalira, collector staje ili se duplira. Nema heartbeat alarma.
- **Ozbiljnost:** **P0** za cilj "24/7 bez mog računara". **Preporuka:** zaseban proces (`python -m app.workers.meta`) kao Render Background Worker ili zaseban kontejner; web proces sa `META_COLLECTOR_ENABLED=false`. Detalji u `CLOUD_ARCHITECTURE.md`.
- **Složenost:** S-M. **Zavisnosti:** CL-01.
- **Testovi:** sa 2 web replike i 1 workerom, broj Riot poziva po minuti ≤ budžet; `meta:collector:status.last_cycle_at` mlađi od 10 min u alarmu.

### DC-02. Nema centralnog Riot rate limitera
- **Dokaz:** `riot.py:322-337` (direktan `http.get`), `meta_collector.py:130-163` (lokalni Pacer), `routers/players.py:35-42` (IP limit, ne Riot limit).
- **Ponašanje:** Hladan scouting lobija pravi ~130+ poziva (10 igrača × rang + mastery + ID-evi + do 10 mečeva, plus 4 timelinea; `config.py` `scout_recent_matches=10`, `scout_jungle_timelines=4`). Sa dev ključem (100 zahtjeva / 2 min, komentar `config.py:146-150`) jedan lobi može potrošiti cijeli budžet i blokirati collector i post-game.
- **Ozbiljnost:** **P0.** **Preporuka:** Redis token-bucket po (ključ, platforma/regija, metod) koji čita Riot `X-App-Rate-Limit`/`X-Method-Rate-Limit` zaglavlja; prioriteti (live/post-game > scouting > collector). Nikad više ključeva za isti proizvod (Riot: "one product per key").
- **Složenost:** M. **Zavisnosti:** Redis, CL-02.
- **Testovi:** simulacija 3 procesa × 100 zahtjeva → nikad > limit u prozoru; 429 smanjuje budžet svim procesima.

### DC-03. Uzorak je samo apex EUW/EUNE, bez ranga po meču
- **Dokaz:** `config.py:152-153`; `models.py:102-137`.
- **Ponašanje:** Tier lista i buildovi predstavljaju otprilike top ~0,1 % igrača dva servera, a prikazuju se svim igračima kao "meta". Nema podataka za Iron-Diamond, KR, NA itd. Igrači sa više mečeva (aktivniji) su prezastupljeni; kursor počinje od najvećeg LP.
- **Ozbiljnost:** P1 (statistička valjanost). **Preporuka:** stratifikovano uzorkovanje po (platforma, rang kanta) sa League-V4 `entries` po tier/diviziji; čuvati `rank_bucket` po meču (prosječan rang lobija ili rang igrača preko kojeg je meč nađen, uz oznaku metode); prikazivati izvor i uzorak.
- **Složenost:** M. **Zavisnosti:** DC-02, CL budžet.
- **Testovi:** svaki API odgovor sadrži `platforms`, `rank_buckets`, `games`; tier se ne prikazuje ispod praga.

### DC-04. Kratka istorija i "najnoviji patch" po vremenu
- **Dokaz:** `config.py:157-158`; `tierlist.py:51-54`.
- **Ponašanje:** Prvih dana novog patcha lista je sa malo mečeva (postoji `sample_ok`, `tierlist.py:123`, dobro). Brisanje nakon 30 dana onemogućava trendove i treniranje modela.
- **Ozbiljnost:** P1. **Preporuka:** sirove agregate (dnevni rollup po patch/regija/rang/šampion/uloga) čuvati dugoročno; sirove redove 30-90 dana; fallback na prethodni patch dok novi ne dostigne prag.

### DC-05. Nema timelinea ni redoslijeda kupovine
- **Dokaz:** `meta_collector.py:114` (samo `item0-5` na kraju meča).
- **Ponašanje:** Nemoguće: redoslijed itema, gold/CS diff na 10/15, prvi back, stanje igre, objektivi. "Najbolji item" je konačni inventar (pristrasno ka dugim mečevima i pobjednicima).
- **Ozbiljnost:** P1. **Preporuka:** za podskup mečeva (npr. 20-30 %) dohvatiti timeline i sačuvati **izvedene feature-e** (ne sirovi JSON): `ITEM_PURCHASED`/`ITEM_UNDO`, snapshotovi u 10/15/20 min, objektivi. Udvostručuje Riot pozive po meču, pa ide kroz DC-02.
- **Složenost:** M. **Testovi:** parser timelinea na fixture meču daje tačan redoslijed sa undo/sell.

### DC-06. Klijent može upisati proizvoljne mečeve u kolektivnu bazu
- **Dokaz:** `routers/matches.py:15-36`, `schemas.py:37-59` (pobjeda, KDA, CS, iteme šalje klijent, bez provjere kod Riota).
- **Ponašanje:** Bilo koji registrovani korisnik može "otrovati" benchmarkove i matchup statistike koje koristi post-game i scouting.
- **Ozbiljnost:** **P0** (integritet podataka za preporuke). **Preporuka:** prihvatati samo `match_id`, a podatke čitati sa Riot API-ja na serveru (kao post-game), ili isključiti `match_summaries` iz agregata dok nisu provjereni (`verified` kolona).
- **Testovi:** POST sa izmišljenim KDA ne mijenja agregat; samo serverski provjeren red ulazi.

### DC-07. Platforme i rutiranje
- **Dokaz:** `riot.py:281-286` (17 platformi, uklj. `me1`, `ph2`, `th2`).
- **Ponašanje:** Riot dokumentacija (developer.riotgames.com/docs/lol, pročitano 2026-12-21) navodi 16 platformi: BR1, EUN1, EUW1, JP1, KR, LA1, LA2, NA1, OC1, TR1, RU, PH2, SG2, TH2, TW2, VN2. **ME1 nije na toj listi**; da li ME1 radi za Match-V5 je **UNKNOWN** (provjeriti probnim pozivom u Riot API Reference). Mapiranje platforma→regija za Match-V5 nije eksplicitno u dokumentu; kod koristi `sea` za OC1/PH2/SG2/TH2/TW2/VN2 (**treba potvrditi probnim pozivom**).
- **Ozbiljnost:** P1. **Preporuka:** tabela platformi iz konfiguracije + startni "smoke" poziv po platformi; ugašene/spojene platforme označiti.

### DC-08. Ostalo
- `x-forwarded-for` se slijepo vjeruje za IP limit (`routers/players.py:28-32`) → limit se zaobilazi lažnim zaglavljem. P1.
- Nema Alembic migracija, `create_all` + ručni `ALTER` na startu (`migrations.py`, `main.py:40-43`). Rizik kod više replika i vraćanja verzije. P1.
- `match_summaries` čuva `user_id` zauvijek, `SET NULL` kod brisanja (`models.py:79-82`), a brisanje naloga ne postoji (vidi RC-08). P0 privatnost.

## 4. Statistička pristrasnost (sažetak)

1. **Selekcija igrača:** apex, 2 servera, sortirano po LP; aktivniji igrači češće.
2. **Selekcija mečeva u `match_summaries`:** samo RiftSense korisnici koji su pokrenuli post-game (plaćeni) ili sami poslali meč.
3. **Preživljavanje:** "benchmark pobjednika" (`postgame.py:149`) i konačni inventar.
4. **Korelacija ≠ uzrok:** WR itema/runa nije efekat itema; prikaz mora reći "povezano sa".
5. **Višestruko poređenje:** stotine šampion×uloga kombinacija; Wilson donja granica (`services/meta.py:16-24`) je dobar početak, ali tier rezovi po procentu (`tierlist.py:25, 38-45`) daju S+ i kad su razlike u granicama šuma. Prikazati interval povjerenja.
6. **Mali uzorci po regiji:** nema hijerarhijskog fallbacka (rješenje u `CLOUD_ARCHITECTURE.md` §5).
