# RiftSense AI Coach – backend (Faza 1)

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
| Paywall | `app/paywall.py` | sve pod `/api/v1/coach/*` traži aktivan plaćeni paket |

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

## Napomene

- Riot API ključ živi samo na serveru (`RIOT_API_KEY`), nikad u `.exe`.
- Tabele se prave pri startu (`AUTO_CREATE_TABLES=true`). Prije produkcije prelazimo na Alembic migracije.
- Embedding u Fazi 1 je lokalni hashing embedder (radi offline). Zamjenjiv je pravim modelom bez promjene API-ja.
