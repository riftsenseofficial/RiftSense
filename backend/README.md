# RiftSense AI Coach – backend (Faza 1 + 2 + Gemini)

FastAPI + PostgreSQL + Redis + Qdrant. Klijent (Tauri app) se ne mijenja; on samo zove ovaj API.

## Pokretanje

```bash
cd backend
cp .env.example .env        # upiši JWT_SECRET (Supabase) i ADMIN_API_KEY
docker compose up -d --build
# API: http://127.0.0.1:8000   docs: http://127.0.0.1:8000/docs
docker compose run --rm api pytest   # testovi
```

Bez Dockera: Python 3.12+, `pip install -r requirements-dev.txt`, pokreni Postgres/Redis/Qdrant lokalno, pa `uvicorn app.main:app --reload`. Testovi traže Postgres bazu iz `TEST_DATABASE_URL` (Redis i Qdrant su u testovima in-memory).

## Šta je unutra

| Dio | Gdje | Opis |
|---|---|---|
| Korisnici i paketi | `app/models.py` → `users` | `user_id` (Supabase `sub`), `riot_id`, `subscription_tier` (free/basic/standard/premium), `subscription_expires_at` |
| Kolektivna meta baza | `match_summaries` + `app/services/meta.py` | sažetak svake partije (šampion, protivnik, predmeti, pobjeda, trajanje, patch). Rang po Wilson donjoj granici, najbolji predmeti i matchupovi po patchu |
| Lična memorija | `app/services/memory.py` (Qdrant) | greške igrača; jedna kolekcija s `user_id` tenant indeksom, svaki upit je zaključan na igrača kroz `PlayerMemory` |
| Paywall | `app/paywall.py` | sve pod `/api/v1/coach/*` (HTTP i WebSocket) traži aktivan plaćeni paket |

## Paketi, troškovi i privatnost (faza 9)

- Šta ulazi u koji paket: `app/entitlements.py`, izmjene kroz `ENTITLEMENTS` ([docs](../docs/SUBSCRIPTION_ENTITLEMENTS.md))
- Troškovi, tabela cijena i kalkulator: `/admin/costs` ([docs](../docs/AI_COST_MODEL.md))
- Šta se čuva i koliko dugo: [PRIVACY_AND_RETENTION.md](../docs/PRIVACY_AND_RETENTION.md)
- Šta fali do prodaje: [PRODUCTION_READINESS.md](../docs/PRODUCTION_READINESS.md)

## Paywall odgovori

| Kod | `detail` | Kad |
|---|---|---|
| 401 | `missing_token` / `invalid_token` | nema ili loš Supabase token |
| 403 | `user_not_registered` | token je validan, ali korisnik nije registrovan |
| 402 | `subscription_required` | free, ili plaćeni paket kome je istekao rok (`expired: true`) |

Status paketa se kešira u Redisu 60 s, ali se rok isteka provjerava na svakom zahtjevu. Promjena paketa briše keš odmah.

## Rute

- `POST /api/v1/users/me` – registracija (`{"riot_id": "Ime#TAG", "platform": "eun1"}`), počinje na free. `platform` je opciono: bez njega server se sam prepoznaje preko Riot-a (account-v1 active region), inače `RIOT_PLATFORM`.
- `GET /api/v1/users/me`, `PATCH /api/v1/users/me` (`riot_id` i/ili `platform`)
- `GET /api/v1/regions` – svi Riot serveri: euw1, eun1, na1, kr, br1, jp1, la1, la2, oc1, tr1, ru, me1, sg2, tw2, vn2...
- `GET /api/v1/billing/plans` – paketi za Paywall (javno), `POST /api/v1/billing/checkout` `{"tier":"standard"}` → `checkout_url` (Paddle)
- `PUT /api/v1/admin/users/{user_id}/subscription` – header `X-Admin-Key` (kasnije ide preko payment webhook-a)
- `POST /api/v1/matches` – sažetak partije (svi registrovani korisnici doprinose, i free)
- `GET /api/v1/coach/meta/champions?patch=&role=&min_games=` (paywall)
- `GET /api/v1/coach/meta/champions/{champion}?opponent=&patch=` (paywall)
- `POST|GET|DELETE /api/v1/coach/memory/mistakes`, `GET /api/v1/coach/memory/search?q=` (paywall)

## Faza 2: Coach Engine, glas i naplata

| Funkcija | Ruta | Paket |
|---|---|---|
| Paddle webhook | `POST /api/v1/webhooks/paddle` | – (potpis `Paddle-Signature`) |
| Pre-Game Scouting | `GET /api/v1/coach/scouting` (server sa naloga, ili `?platform=`) | Standard, Premium |
| In-Game Coach | `WS /api/v1/coach/live?token=...` | live kartice Standard+ (Basic je samo post-game, WS se zatvara sa 4409 `upgrade_required`); Premium: glas u kritičnim trenucima + dvosmjerni AI Voice Coach (`{"type":"question","text"}` ili `{"type":"question","audio_b64","mime":"audio/webm"}` → `{"type":"answer",...}`) |
| Post-Game analiza | `POST /api/v1/coach/postgame` `{"match_id": "EUW1_..."}` | svi plaćeni, Premium duboka |

**Paddle Billing** (zamjenjuje LemonSqueezy, koji ne radi u Crnoj Gori). U Paddle → Developer tools → Notifications dodaj destination na `/api/v1/webhooks/paddle` sa `subscription.*` eventovima, a njen secret key upiši u `PADDLE_WEBHOOK_SECRET`. `PADDLE_PRICE_TIERS` mapira price_id na paket. Checkout pravi server (`POST /api/v1/billing/checkout`) i u `custom_data.user_id` stavlja korisnika, pa se uplata veže za nalog; kasniji eventi se nalaze i po subscription id. Potpis: HMAC-SHA256 od `ts:body`, stariji od 5 min se odbija. `active`/`trialing` → paket do kraja `current_billing_period`, zakazano otkazivanje → do kraja perioda, `past_due` → +3 dana grace, `canceled`/`paused` → free. Stariji eventi (po `updated_at`) se ignorišu, a završetak stare pretplate ne gasi novu. Za probu koristi `PADDLE_ENVIRONMENT=sandbox`, za prave uplate `production`. U Paddle → Checkout settings postavi default payment link.

**CORS.** `CORS_ORIGINS` po defaultu dozvoljava RiftSense aplikaciju (`http://localhost:1420`, `tauri://localhost`, `http://tauri.localhost`).

**Scouting.** Čita aktivni meč (spectator-v5), mastery i ranked svakog protivnika, plus kolektivnu bazu (tvoj šampion protiv njihovog, predmeti koji tu pobjeđuju) i vraća 3 kratka saveta rangirana po važnosti. Riot ID → PUUID se kešira na korisniku.

**In-Game Coach.** Klijent šalje `{"type":"snapshot","data":{game_time, champion, current_gold, health_pct, is_dead, enemies[{champion,is_dead,respawn_timer}], events[{name,time}]}}` (polja iz Live Client API-ja). Server vraća kartice samo za kritične trenutke (malo HP-a, brojčana prednost za Zmaja/Barona, objektiv za 30–60 s, povratak sa puno golda) i jednom podsjetnik iz lične memorije. Ista kartica čeka 120 s, obične kartice imaju razmak 15 s, glas (ElevenLabs) samo za kritične, najviše jednom u 45 s. Free/neregistrovan: socket se zatvara sa 4402/4403/4401.

**Post-Game.** Povlači meč i timeline (match-v5), upisuje sažetak u kolektivnu bazu, poredi sa prosjekom pobjednika na istom šampionu i ulozi (ili sa podrazumijevanim vrijednostima dok nema 20 partija) i bira 3 najveće greške: smrti, smrti prije neprijateljskog objektiva, farma, vision, build. Greške idu u Qdrant memoriju igrača (ponovna analiza istog meča ne pravi duplikate). Premium dobija tačna vremena smrti, koji objektiv je izgubljen i CS na 10:00.

Kolone dodate u Fazi 2 se dodaju same pri startu (`app/migrations.py`), postojeća baza iz Faze 1 radi bez brisanja.

## Google Gemini (AI tekst)

U `backend/.env` upiši `GEMINI_API_KEY=...` (opciono `GEMINI_MODEL`, podrazumijevano `gemini-3.6-flash`; Google pozive na `gemini-3.5-flash` već sam preusmjerava na njega; `gemini-2.5-flash` više nije dostupan novim korisnicima). Ključ ostaje na serveru, ide Google-u samo u `x-goog-api-key` headeru i nikad u klijent ili git.

- **Scouting:** Gemini dobija samo prikupljene činjenice (mastery, rank, winrate, matchup iz naše baze, najbolji item) i vraća tačno 3 savjeta.
- **In-Game:** pravila i dalje odlučuju *kada* kartica ide. Gemini samo prepisuje tekst kartica za Zmaja/Barona i podsjetnika iz memorije, sa limitom od 2,5 s (`GEMINI_LIVE_TIMEOUT`). „Malo HP-a" nikad ne čeka Gemini. Glas čita Gemini tekst.
- **Post-Game:** pravila mjere greške (brojevi, vremena), Gemini bira 3 najvažnije od najviše 5 kandidata i piše savjet. Ne može izmisliti kategoriju, vremena ostaju iz pravila.

Odgovor ima `"source": "gemini"` ili `"rules"`. Bez ključa, kad Gemini kasni, vrati grešku (npr. kvota besplatnog ključa) ili loš JSON, coach radi na pravilima kao ranije. Testovi nikad ne zovu pravi Gemini.

## RiftSense mozak: provjerene činjenice za Coach

`app/services/knowledge.py`. Naši podaci odlučuju **šta** Coach kaže, Gemini samo **kako**.

- **Činjenice** iz Challenger/GM uzorka (`meta_games` / `meta_picks`, puni ih `meta_collector`): win rate šampiona po roli, jak early ili late (WR u partijama do 25 min naspram poslije 32 min), matchup protiv lane protivnika (pick druge ekipe u istoj roli istog meča) i core itemi. Svaki WR je Bayes-povučen (prior 20 partija) i nosi veličinu uzorka; ispod `KNOWLEDGE_MIN_GAMES` (20) nema broja.
- **Lična memorija (RAG):** brief dodaje do 2 igračeve ranije greške na tom šampionu iz Qdranta.
- **Provjera brojeva:** `grounded()` odbija Gemini tekst u kome je ijedan broj kojeg nema u ulaznim podacima. Tada ide tekst iz pravila. Važi za brief i za post-game (po grešci).
- `GET /api/v1/coach/brief?champion=Ahri&role=MIDDLE&opponent=Zed` (svi plaćeni paketi): činjenice + lične greške + kratak sažetak (`source`: gemini | rules). Samo za champ select, loading i poslije meča, ne za obavještenja u igri (Riot pravila).
  Brief sada nosi i `lessons`: 2-3 lekcije iz udžbenika (app/services/lessons.py) izabrane po tvojim greškama, ulozi i izmjerenom (jak rano/kasno, težak/lak meč).
- `GET /api/v1/coach/lessons?role=JUNGLE&category=objective&phase=death`: makro/mikro udžbenik (oko 40 ručno pisanih lekcija, bez brojeva; svi brojevi dolaze iz naših podataka). `phase`: champ_select | loading | death | postgame (nikad obavještenje u igri).
- `GET /api/v1/coach/counters?champion=Ahri&role=MIDDLE`: najteži i najlakši protivnici na liniji iz Challenger/GM uzorka (shrunk WR, min `KNOWLEDGE_MIN_GAMES` partija po meču).
- `GET /api/v1/coach/counter-picks?enemy=Zed&role=MIDDLE&pool=Ahri,Syndra`: ocjena SAMO šampiona iz igračevog poola protiv protivnika; bez poola nema prijedloga.
- `GET /api/v1/coach/progress?window=5`: praćenje napretka, svaka kategorija greške u zadnjih N analiziranih mečeva naspram N prethodnih (better | worse | same | new) + lekcije za ono što se ponavlja.
- Post-game: svaka greška dobija `lesson` (šta da vježbaš).
- Matchup znanje: lekcije protiv tipa protivnika (`vs_assassin`, `vs_mage`, `vs_ranged`, `vs_tank`, `vs_fighter`, `vs_marksman`, `vs_engage`, `vs_enchanter`, iz Data Dragon klasa i dometa), roam lekcije, wardovi po ulozi. `GET /coach/lessons?role=BOTTOM&opponent=Thresh` stavlja lekciju za tip protivnika prvu. Brief sa `opponent` dobija i `vs_item:<id>` činjenice: itemi koji se protiv tog protivnika kupuju bar 10 pp češće nego inače (min 20 % partija).
- Aplikacija: brief se prikazuje u postojećoj listi "Why this build" u Live Draftu (samo plaćeni paketi), a lekcija ispod svake greške u post-game panelu. Izgled nije mijenjan.

## LoL Coach v1: baza znanja za pitanja, vježbe odluka i napredak

80 trenerskih lekcija iz paketa LoL Coach v1 (`app/data/lol_coach_v1/`), odvojeno od kratkih lekcija za ekrane (`services/lessons.py`). Samo prije meča i poslije meča, nikad u igri (Riot pravila).

- Uvoz: `python scripts/import_lol_coach.py putanja/LoL-Coach-v1.json`. Uvozi samo `lessons` (ključ `lol-coach-sr:<id>`, verzija, hash). Ponovljen uvoz istog zapisa ne mijenja ništa; različit tekst pod istom oznakom je sukob (izlaz 2), postojeći zapis ostaje, osim uz `--replace-conflicts`. `evals` idu samo u `tests/data/`, `integration_instructions` se ne uvoze.
- `POST /api/v1/coach/ask` `{question, role?, phase: prep|review}`: pretraga vrati najviše 3 lekcije za ulogu i situaciju, Gemini piše odgovor samo iz njih (plus prethodni zadatak igrača za te lekcije). Odgovor se odbacuje ako izabere lekciju koju nismo poslali ili doda broj kojeg nema u ulazu; tada ide tekst lekcije. Bez pogotka: jedno pitanje koje mijenja odluku. Modelu nikad ne ide cijela baza, Riot ID ni chat.
- `GET /coach/knowledge/search?q=&role=`, `GET /coach/knowledge/lessons/{id}`, `GET /coach/knowledge/recommend?role=` (lekcije za kategorije grešaka koje se ponavljaju u memoriji Coacha, bez onih koje igrač već radi dobro).
- `GET /coach/drills?role=` (situacija + 3 izbora, bez ključa), `POST /coach/drills/{id}/answer {choice}` (posljedica, bolja opcija, potpitanje, sljedeća uparena situacija).
- `GET|POST|DELETE /coach/training/progress`: tabela `coach_progress` po igraču, lekciji, kriteriju (`mjera` | `quiz`) i izvoru (`quiz` | `self_report` | `review`). 0 prilika = `rate: null` ("bez prilike"). Kviz se nikad ne miješa s partijama.
- Uloge: TOP/JUNGLE/MIDDLE/BOTTOM/UTILITY ili top/jg/mid/adc/bot/sup.
- Jezik: `lang` = `sr` | `en` (kao za `/tts`), inače prvi `Accept-Language`, inače `sr`. `app/data/lol_coach_v1/i18n.en.json` ima engleski tekst svih 80 lekcija, 10 vježbi, 5 primjera i coach prompta (iste oznake, BCS original netaknut) i dodatne fraze za pretragu na engleskom i BCS. Pretraga radi za pitanje na bilo kom od dva jezika; `lang` bira samo jezik odgovora (i rezervnog teksta kad Gemini nije dostupan). `source_hash` veže prevod za BCS tekst: test pada kad se BCS promijeni, dok se prevod ne provjeri.
- Nastavak razgovora: `/ask` vraća `conversation_id`; pošalji ga uz sljedeće pitanje i pretraga i Gemini dobijaju prvo pitanje i zadnja 3 koraka (Redis, 2 h, po igraču).
- Jezik iz regionalnih oznaka: `en-CA`, `en_AU` -> `en`, `sr-Latn`, `bs-BA`, `hr` -> `sr`. Izričit `lang` igrača ima prednost nad `Accept-Language`; iz zaglavlja se uzima prvi podržan jezik.
- Nastavak razgovora pamti i pitanje koje je trener postavio (`coach_question`), pa "Da"/"Yes" ima smisla. Kad igrač izričito promijeni ulogu, nijedna lekcija stare uloge se ne vraća.
- Slab pogodak (ispod `CONFIDENT_SCORE`): trener ne savjetuje naslijepo, nego pita na koju situaciju igrač misli i nabroji kandidate (`confident: false`, Gemini se tada ne zove).
- Ispravke teksta: `python scripts/apply_lol_coach_corrections.py scripts/corrections/<set>.json [--dry-run]`. Mijenja samo tekst koji je još jednak `before`; svako drugo stanje je sukob i ništa se ne upisuje. Ispravljena BCS lekcija dobija novi hash i verziju; `source_hash` prevoda se pomjera samo ako je isti set pregledao i engleski tekst.
- Isključivanje: `LOL_COACH_KB_ENABLED=false` (rute vraćaju 404, ostatak Coacha radi kao prije).
- Provjere pretrage (bez modela): `tests/test_lol_coach_i18n.py` mjeri odvojeno 20 BCS evals iz paketa, 20 engleskih evals i dva skupa nezavisnih pitanja (`tests/data/lol_coach_v1_holdout*.json`), nikad korištenih za podešavanje.
- Provjera s modelom: `GEMINI_API_KEY=... python -m scripts.eval_lol_coach --set bcs|en` pravi izvještaj za ručnu ocjenu 20 odgovora prema `expect` / `avoid` (20 Gemini poziva po skupu).

## Coach po modu i po serveru (faza 1)

**Mod.** `app/services/game_modes.py` prepoznaje mod iz queue id-a (Match-V5, lobby), Live Client `gameMode` ili broja mape: Summoner's Rift, URF, ARAM, ARAM Mayhem, Arena, TFT. Svaki mod ima listu onoga što u njemu postoji (zmaj, Baron, wardovi, povratak u bazu, farma, tornjevi...). Coach u modu ne pominje ono što tamo ne postoji:
- live coach: nema kartica o zmaju, Baronu ni golda za povratak u ARAM-u i Areni, u TFT-u ništa; podsjetnici iz memorije samo iz mečeva istog moda; Gemini dobija `not_in_mode`, a odgovor koji ipak pomene zmaj u ARAM-u se odbacuje.
- post-game: kategorije grešaka po modu (ARAM: smrti i build, Arena: build); mjerila i itemi samo iz mečeva istog moda; ARAM bez dovoljno podataka ne poredi se sa Rift prosjekom.
- lekcije imaju `modes`; dodato par ARAM i Arena lekcija. `/coach/ask` za druge modove kaže da baza pokriva Rift umjesto da daje Rift savjet.
- rute primaju `mode` (id iz `game_modes`) ili `queue_id`: `/coach/brief`, `/coach/lessons`, `/coach/progress`, `/coach/ask`. Bez toga ostaje Summoner's Rift (starije verzije aplikacije).
- Live snapshot prima `game_mode`, `map_id`, `queue_id`. Aplikacija ih još ne šalje (to je jedna linija u `src/overlay/useCoachLive.ts`, `toSnapshot`, i čeka odobrenje za izmjenu u `src/`).

**Server.** `app/services/regions.py`: statistika (brief, counters, counter-picks) se računa za server igrača (`?platform=`, inače server sa naloga). Kad tamo nema `KNOWLEDGE_MIN_GAMES` partija, uzima se Riot regija (npr. Evropa = EUW, EUNE, TR, RU, ME), pa svi serveri. Odgovor ima `scope` (`platform` | `region` | `global`) i tekst činjenice to kaže ("na NA", "u regiji Evropa", "svi serveri"). Matchup se zasebno širi ako ima premalo partija.

`GET /api/v1/coach/coverage` pokazuje koliko partija ima svaki server po modu i koje servere kolektor sada skuplja. Da bi server imao svoje brojeve, dodaj ga u `META_PLATFORMS` (npr. `["euw1","eun1","na1","kr"]`). Kolektor i dalje šalje jedan zahtjev na `META_REQUEST_INTERVAL` sekundi ukupno, pa više servera ne povećava broj poziva prema Riotu, samo se uzorak dijeli na više servera i sporije raste.

## Coach po diviziji (faza 2)

- Kolektor svaki ciklus uzme i nekoliko igrača jedne divizije (Iron do Diamond, Master; kursor ide kroz sve) i čuva njihove rangirane partije u `division_picks` (K/D/A, CS, vision, zlato; bez imena). Apex partije koje ionako skida idu tu kao `APEX`. Isti pacer: broj zahtjeva prema Riotu po sekundi se ne mijenja, ciklus samo traje duže. Podešavanja: `META_DIVISION_TIERS`, `META_DIVISION_PLAYERS_PER_CYCLE` (0 = isključeno), `META_DIVISION_MATCHES_PER_PLAYER`. Tier igre = tier igrača od kog je uzeta (matchmaking spaja slične rangove, pa je to aproksimacija).
- `GET /api/v1/coach/division?tier=GOLD&role=MIDDLE&champion=Ahri`: tvoje zadnje analizirane partije prema medijani i najboljoj četvrtini iste divizije (server, pa regija, pa svi; tier, pa grupa tiera, nikad šire), fokus i lekcije za taj rang. Bez `tier` rang se čita iz League-V4 (keš 6 h). Samo rangirani Summoner's Rift.
- `GET /api/v1/coach/mistakes/tracking?mode=...&champion=...`: ista greška iz meča u meč po šampionu i modu (`streak`, `fixed`). `/coach/progress?champion=` i `brief.recurring` koriste isto; analizirane partije bez greške se broje kao čiste.

## Matchup: rune, spellovi, counter itemi (faza 3)

`GET /api/v1/coach/matchup?champion=Ahri&role=MIDDLE&opponent=Zed`: keystone + sporedno stablo, par summonera i itemi koje Challenger/GM uzorak uzima protiv tog protivnika, koliko češće nego inače i sa kojim (shrunk) win rate-om. Premalo partija = bez brojeva. Uz to ručne lekcije bez brojeva: tip protivnika, wardovi (kad vodiš / gubiš), kontrola mape i taktike (split push, 1-3-1, opsada, pick, igra iz prednosti i zaostatka).

## Glasovni klipovi za imena (faza 4)

Imena šampiona, itema i objekata se izgovore jednom i čuvaju u Redisu (bez isteka), pa dolaze odmah i uvijek isto zvuče. `GET /api/v1/tts/clips?lang=sr` (spisak), `GET /api/v1/tts/clips/{lang}/{id}` (MP3, npr. `item:3157`), `POST /api/v1/tts/segments` (rečenica isječena na klipove i ostatak koji ide na `/tts`). Admin: `PUT /api/v1/tts/clips/{lang}/{id}` zamijeni klip pravim snimkom, `POST /api/v1/tts/clips/warm?limit=50` napravi nedostajuće. `/tts` linija koja je samo jedno ime ide iz skladišta klipova. Aplikacija još ne koristi klipove (to traži izmjenu u `src/`).

## Live Meta: tier lista i savjeti za patch (javno, bez logina)

Kartica "Live Meta & Patch Highlights" na početnom ekranu koristi ove rute:

- `GET /api/v1/meta/tierlist?role=MIDDLE` tier lista po ulozi (TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY): win rate, pick rate, ban rate i tier (S+, S, A, B) za posljednji patch.
- `GET /api/v1/meta/status` koliko je mečeva prikupljeno po patchu.
- `POST /api/v1/meta/patch-tip` kratak AI savjet za jednu promjenu iz patch notes-a (Gemini, keširano 14 dana po promjeni, najviše `META_TIP_DAILY_LIMIT` Gemini poziva dnevno; bez ključa savjet iz pravila, polje `source` kaže koji).

Podaci su pravi: kad postoji `RIOT_API_KEY`, backend u pozadini uzima Challenger i Grandmaster igrače sa `META_PLATFORMS` (podrazumijevano euw1, eun1), njihove ranked solo mečeve iz posljednjih 4 dana i čuva samo patch, banove i 10 pickova (šampion, uloga, pobjeda). Ništa o igračima se ne čuva. Rangiranje koristi Wilsonovu donju granicu win rate-a. Dok je uzorak mali (`sample_ok: false`, ispod `META_SAMPLE_OK` mečeva), aplikacija to piše. Sa development ključem kolektor šalje jedan zahtjev na 3 sekunde (`META_REQUEST_INTERVAL`), da ostane mjesta za scouting i live coach; isključuje se sa `META_COLLECTOR_ENABLED=false`.

## VALORANT: prave statistike agenata (v2.9.0)

Sa `VALORANT_API_KEY` (Riot production ključ za VALORANT, odvojen od `RIOT_API_KEY`) backend u pozadini svake 2 minute pita `val-match-v1` koji su se competitive mečevi upravo završili u regionima `VALORANT_REGIONS` (podrazumijevano `["eu"]`) i čuva nove: akt, mapu, runde i za 10 igrača agenta, rank, pobjedu i zbir meča (score, K/D/A, štetu, pogotke u glavu/tijelo/noge). Imena, tagovi i PUUID-ovi se ne čuvaju (tabele `val_games`, `val_picks`, brišu se poslije `VALORANT_RETENTION_DAYS`).

- `GET /api/v1/valorant/agents/stats?rank=&map=` daje prave brojke za trenutni akt čim ih ima bar `VALORANT_MIN_MATCHES` (200) za taj filter; do tada `source: "preview"`.
- `GET /api/v1/valorant/status` u polju `collector` pokazuje posljednji ciklus i koliko je mečeva sačuvano.
- Profili igrača ostaju preview: Riot dozvoljava istoriju mečeva igrača tek kad se taj igrač prijavi preko RSO-a.
- Kolektor se gasi sa `VALORANT_COLLECTOR_ENABLED=false`; ako Riot odbije ključ (401/403), sam staje.

## Napomene

- Riot API ključ živi samo na serveru (`RIOT_API_KEY`), nikad u `.exe`.
- Tabele se prave pri startu (`AUTO_CREATE_TABLES=true`). Prije produkcije prelazimo na Alembic migracije.
- Embedding u Fazi 1 je lokalni hashing embedder (radi offline). Zamjenjiv je pravim modelom bez promjene API-ja.

## Deploy na cloud (Render / Railway)

Server čita sve iz okruženja: `PORT` (host ga postavlja sam, lokalno 8000), `RIOT_API_KEY`, `DATABASE_URL`, `REDIS_URL`, `QDRANT_URL`/`QDRANT_API_KEY` i ostalo iz `.env.example`. `postgres://` URL-ovi koje daju hostovi se sami prebacuju na asyncpg. Provjera rada: `GET /health` → `{"status":"ok"}`.

- **Render**: New → Blueprint → ovaj repo. `render.yaml` (u korijenu repoa) pravi web servis iz `backend/Dockerfile`, Postgres i Key Value (Redis). Tajne (`RIOT_API_KEY`, `JWT_SECRET`, Paddle, Qdrant...) upisuješ u dashboardu.
- **Railway**: novi servis iz repoa, Root Directory `backend`; `railway.json` bira Dockerfile i `/health` provjeru. Dodaj Postgres i Redis plugin i poveži `DATABASE_URL` / `REDIS_URL`.
- **Qdrant** nema ni Render ni Railway kao bazu: koristi Qdrant Cloud (besplatni klaster) i postavi `QDRANT_URL` + `QDRANT_API_KEY`. Opciono je: bez `QDRANT_URL` (ili ako Qdrant nije dostupan na startu) server se ipak pokreće, samo lična memorija igrača ne pamti ništa.
- U `CORS_ORIGINS` (JSON lista) dodaj domen sajta da bi tier liste radile sa sajta.
- Aplikacija i sajt dobijaju adresu servera kroz `VITE_API_URL` (u aplikaciji preko GitHub secreta `VITE_API_URL` u release workflow-u).
