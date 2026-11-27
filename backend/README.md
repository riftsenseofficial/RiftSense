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

## Paywall odgovori

| Kod | `detail` | Kad |
|---|---|---|
| 401 | `missing_token` / `invalid_token` | nema ili loš Supabase token |
| 403 | `user_not_registered` | token je validan, ali korisnik nije registrovan |
| 402 | `subscription_required` | free, ili plaćeni paket kome je istekao rok (`expired: true`) |

Status paketa se kešira u Redisu 60 s, ali se rok isteka provjerava na svakom zahtjevu. Promjena paketa briše keš odmah.

## Rute

- `POST /api/v1/users/me` – registracija (`{"riot_id": "Ime#TAG"}`), počinje na free
- `GET /api/v1/users/me`
- `PUT /api/v1/admin/users/{user_id}/subscription` – header `X-Admin-Key` (kasnije ide preko payment webhook-a)
- `POST /api/v1/matches` – sažetak partije (svi registrovani korisnici doprinose, i free)
- `GET /api/v1/coach/meta/champions?patch=&role=&min_games=` (paywall)
- `GET /api/v1/coach/meta/champions/{champion}?opponent=&patch=` (paywall)
- `POST|GET|DELETE /api/v1/coach/memory/mistakes`, `GET /api/v1/coach/memory/search?q=` (paywall)

## Faza 2: Coach Engine, glas i naplata

| Funkcija | Ruta | Paket |
|---|---|---|
| LemonSqueezy webhook | `POST /api/v1/webhooks/lemonsqueezy` | – (potpis `X-Signature`) |
| Pre-Game Scouting | `GET /api/v1/coach/scouting?platform=euw1` | Standard, Premium |
| In-Game Coach | `WS /api/v1/coach/live?token=...` | kartice Basic+, glas Standard+ |
| Post-Game analiza | `POST /api/v1/coach/postgame` `{"match_id": "EUW1_..."}` | svi plaćeni, Premium duboka |

**LemonSqueezy.** U LemonSqueezy dashboardu dodaj webhook na `/api/v1/webhooks/lemonsqueezy` sa `subscription_*` eventovima i signing secretom (`LEMONSQUEEZY_SIGNING_SECRET`). `LEMONSQUEEZY_VARIANT_TIERS` mapira variant_id na paket. Klijent otvara checkout sa `checkout[custom][user_id]=<Supabase user id>`, tako se prva uplata veže za nalog; kasniji eventi se nalaze i po subscription id. `active`/`on_trial` → paket do `renews_at`, `cancelled` → paket do `ends_at`, `past_due` → +3 dana grace, `expired`/`unpaid`/`paused` → free. Stariji eventi (po `updated_at`) se ignorišu. Odgovor je uvijek 200 za potpisan event, da LemonSqueezy ne ponavlja one koje namjerno ignorišemo.

**Scouting.** Čita aktivni meč (spectator-v5), mastery i ranked svakog protivnika, plus kolektivnu bazu (tvoj šampion protiv njihovog, predmeti koji tu pobjeđuju) i vraća 3 kratka saveta rangirana po važnosti. Riot ID → PUUID se kešira na korisniku.

**In-Game Coach.** Klijent šalje `{"type":"snapshot","data":{game_time, champion, current_gold, health_pct, is_dead, enemies[{champion,is_dead,respawn_timer}], events[{name,time}]}}` (polja iz Live Client API-ja). Server vraća kartice samo za kritične trenutke (malo HP-a, brojčana prednost za Zmaja/Barona, objektiv za 30–60 s, povratak sa puno golda) i jednom podsjetnik iz lične memorije. Ista kartica čeka 120 s, obične kartice imaju razmak 15 s, glas (ElevenLabs) samo za kritične, najviše jednom u 45 s. Free/neregistrovan: socket se zatvara sa 4402/4403/4401.

**Post-Game.** Povlači meč i timeline (match-v5), upisuje sažetak u kolektivnu bazu, poredi sa prosjekom pobjednika na istom šampionu i ulozi (ili sa podrazumijevanim vrijednostima dok nema 20 partija) i bira 3 najveće greške: smrti, smrti prije neprijateljskog objektiva, farma, vision, build. Greške idu u Qdrant memoriju igrača (ponovna analiza istog meča ne pravi duplikate). Premium dobija tačna vremena smrti, koji objektiv je izgubljen i CS na 10:00.

Kolone dodate u Fazi 2 se dodaju same pri startu (`app/migrations.py`), postojeća baza iz Faze 1 radi bez brisanja.

## Google Gemini (AI tekst)

U `backend/.env` upiši `GEMINI_API_KEY=...` (opciono `GEMINI_MODEL`, podrazumijevano `gemini-2.5-flash`). Ključ ostaje na serveru, ide Google-u samo u `x-goog-api-key` headeru i nikad u klijent ili git.

- **Scouting:** Gemini dobija samo prikupljene činjenice (mastery, rank, winrate, matchup iz naše baze, najbolji item) i vraća tačno 3 savjeta.
- **In-Game:** pravila i dalje odlučuju *kada* kartica ide. Gemini samo prepisuje tekst kartica za Zmaja/Barona i podsjetnika iz memorije, sa limitom od 2,5 s (`GEMINI_LIVE_TIMEOUT`). „Malo HP-a" nikad ne čeka Gemini. Glas čita Gemini tekst.
- **Post-Game:** pravila mjere greške (brojevi, vremena), Gemini bira 3 najvažnije od najviše 5 kandidata i piše savjet. Ne može izmisliti kategoriju, vremena ostaju iz pravila.

Odgovor ima `"source": "gemini"` ili `"rules"`. Bez ključa, kad Gemini kasni, vrati grešku (npr. kvota besplatnog ključa) ili loš JSON, coach radi na pravilima kao ranije. Testovi nikad ne zovu pravi Gemini.

## Napomene

- Riot API ključ živi samo na serveru (`RIOT_API_KEY`), nikad u `.exe`.
- Tabele se prave pri startu (`AUTO_CREATE_TABLES=true`). Prije produkcije prelazimo na Alembic migracije.
- Embedding u Fazi 1 je lokalni hashing embedder (radi offline). Zamjenjiv je pravim modelom bez promjene API-ja.
