# RiftSense: audit AI sistema

Datum: 2026-12-21. Pregledani kod: `riftsenseofficial/RiftSense`, grana `main`, HEAD `d17a8aa9f9bbc86c3676c5a4f3051afb09555e78` ("Merge pull request #28 … coach-v291-no-random-talk").

## Obim i ograničenja

- Audit je rađen isključivo nad gornjim commitom. **Lokalne nekomitovane izmjene iz Faza 1 i 2 na korisnikovom računaru nisu dostupne** i nisu pregledane.
- Otvoreni, nespojeni PR-ovi (#29, #30, #31, #32, #33, #34, #35, #11, #12, #13) **nisu dio `main`**. Gdje neki od njih rješava nalaz, to je navedeno kao "postoji nespojen PR", ali nalaz ostaje otvoren dok se PR ne spoji i ne pusti u produkciju.
- Produkciona konfiguracija (Render dashboard, stvarne env varijable, stanje baze, Qdrant Cloud, Riot ključ) nije vidljiva iz ovog okruženja. Sve što zavisi od nje je označeno **UNKNOWN**.
- Nijedan produkcioni fajl nije mijenjan. Tajne nisu čitane ni ispisivane, `.env` nije diran.

Oznake: **VERIFIKOVANO** = viđeno u kodu ili testom; **UNKNOWN** = ne može se provjeriti odavde; **PRETPOSTAVKA** = procjena bez direktnog dokaza.

## Rezultati automatskih testova (pokrenuto 2026-12-21 nad d17a8aa)

| Provjera | Rezultat |
|---|---|
| Backend `pytest` (Postgres 16 lokalno, fakeredis, Qdrant `:memory:`) | **248 passed**, 0 failed, 5 upozorenja |
| Frontend `tsc --noEmit` | prošlo (0 grešaka) |
| `npm run test:coach` (node --test) | **34/34** |
| `vite build` | prošlo |
| Rust `cargo test --no-run` (src-tauri) | **nije izvršeno**: Linux kontejner nema `gdk-3.0` (GTK) biblioteke koje Tauri traži. Nije greška u kodu; CI (`.github/workflows/release.yml`) builda samo na Windowsu. Rust testovi ostaju neprovjereni ovim auditom. |

Napomena: testovi koriste Qdrant `:memory:`, gdje payload indeksi nemaju efekta (upozorenje iz `app/services/memory.py:69`), pa izolacija po `user_id` u pravom Qdrant serveru nije testirana pod opterećenjem.

## 1. Kako AI stvarno radi danas (tok podataka)

```
Riot Match-V5 / League / Mastery (server ključ)      LCU + Live Client API (lokalno, PC igrača)
        │                                                  │
        ▼                                                  ▼
 FastAPI backend (Render)                         Tauri app (Rust + React)
  ├─ pravila (Python) ── odlučuju ŠTA ──┐            ├─ lokalni coach (src/engine/coach/*): makro pozivi, iteme, glas
  ├─ Gemini (opciono) ── prepisuje KAKO ┤            ├─ lokalni post-match engine (src/engine/postMatchEngine.ts)
  ├─ Postgres: meta_games/meta_picks,   │            └─ OP.GG nezvanični API (src-tauri/src/meta.rs) za tier/build
  │   match_summaries, users            │
  └─ Qdrant: player_memory (hash vektori)
        ▼
 Kartice / tekst / glas korisniku
```

Gemini se zove na 6 mjesta (VERIFIKOVANO, `grep generate_json`):

| # | Mjesto | Šta model radi | Fallback |
|---|---|---|---|
| 1 | `services/live_coach.py:78-83, 229-241` (`LIVE_TASK`) | prepisuje tekst in-game kartice (zmaj/baron/brojevi/podsjetnik), timeout 2.5 s | tekst pravila |
| 2 | `services/live_coach.py:86-96, 139-167` (`QUESTION_TASK`) | **slobodno odgovara na pitanje igrača tokom meča** (tekst ili audio) | fiksna rečenica |
| 3 | `services/postgame.py:83-88, 169-194` | bira 3 od 5 kandidata grešaka i piše savjet | tekst pravila |
| 4 | `services/scouting.py:69-75, 99-110` | 3 taktička savjeta sa loading ekrana | pravila |
| 5 | `services/player_scout.py:499-551` (`ADVICE_TASK`) | 3-5 savjeta za svih 10 igrača | pravila |
| 6 | `services/patch_tips.py:20-26, 61-95` | savjet za jednu promjenu iz patch notes-a | pravila |

Zajednička sistemska instrukcija: `services/llm.py:27-33` (`BASE_RULES`), JSON šema, `temperature 0.4`, `maxOutputTokens 1024`, za "flash" modele `thinkingBudget 0` (`llm.py:57-65`). Model: `gemini-3.5-flash` (`config.py:133`). Stvarni model u produkciji: **UNKNOWN** (memorija projekta bilježi da je korisnikov `.env` imao `gemini-2.5-flash`).

Nema treniranja, fine-tuninga, RAG-a nad bazom znanja ni evaluacije LLM izlaza na `main`. "Učenje" se svodi na: (a) agregaciju meta mečeva, (b) upis 3 greške po meču u Qdrant. PR #33/#34/#35 dodaju činjenice, lekcije, provjeru brojeva i bazu znanja, ali nisu spojeni.

## 2. Nalazi

Format svakog nalaza: Dokaz, Trenutno ponašanje, Ozbiljnost, Preporuka, Složenost (S/M/L), Zavisnosti, Testovi prihvatanja.

### AI-01. Gemini slobodno savjetuje tokom meča (pitanje igrača)
- **Dokaz:** `backend/app/services/live_coach.py:86-91` ("odgovori kao trener… konkretna radnja… Oslanjaj se na stanje meča"), `:139-167`; `backend/app/routers/live.py:52-55`; klijent `src/overlay/useCoachLive.ts:304`.
- **Ponašanje:** Premium igrač pita, model dobija stanje meča i vraća "konkretnu radnju" dok igra traje. Ništa ne provjerava sadržaj (brojevi, imena, preporuke).
- **Ozbiljnost:** **P0** (Riot politika: "Drawing conclusions for you during gameplay", "Apps that dictate player decisions"; vidi `RIOT_COMPLIANCE_AUDIT.md` RC-03) i rizik halucinacije.
- **Preporuka:** Ugasiti in-game slobodna pitanja (feature flag, default off) dok Riot ne odobri; pitanja prebaciti na death screen/post-game, sa odgovorom samo iz provjerenih činjenica.
- **Složenost:** S. **Zavisnosti:** odluka korisnika o funkciji; RC-03.
- **Testovi:** WS poruka `{"type":"question"}` tokom `game_time>0` vraća `{"type":"error","detail":"disabled_in_game"}`; test da `QUESTION_TASK` nije pozvan.

### AI-02. Pravila i lokalni coach izdaju makro naredbe ("uzmite Barona", "guraj lane")
- **Dokaz:** backend `services/live_coach.py:184-204` (`numbers_baron`, `numbers_dragon`, `back` sa "Uzmite Barona", "Vrati se u bazu"); klijent `src/engine/coach/macro.ts:65-94` ("take Baron", "push your side lane", "don't fight", "go back and buy it").
- **Ponašanje:** Na osnovu stanja meča aplikacija govori igraču šta da uradi.
- **Ozbiljnost:** **P0** (politika). Korisnik je 2026-12-16 odlučio "samo činjenice u igri"; PR #29 to radi, ali **nije spojen**.
- **Preporuka:** Spojiti/rebase-ovati PR #29 ili ukloniti ove pravilne pozive; zadržati samo činjenice (vlastiti HP/gold, iteme, javne tajmere objektiva).
- **Složenost:** S-M. **Zavisnosti:** PR #29, #31.
- **Testovi:** jedinični test koji prolazi kroz sve izlazne tekstove in-game pravila i pada ako sadrži imperativ iz liste (uzmite, guraj, vrati se, ne ulazi, take, push, go back…).

### AI-03. Nema provjere da LLM ne izmišlja brojeve i činjenice
- **Dokaz:** `services/llm.py:27-33` samo instrukcija "ništa ne izmišljaj"; `postgame.py:184-194` prihvata bilo koji tekst ako je kategorija ispravna; `scouting.py:99-110`, `player_scout.py:539-551`, `patch_tips.py:86-88` isto.
- **Ponašanje:** Ako Gemini napiše pogrešan broj, vrijeme ili item, to ide korisniku i (za post-game) **trajno u Qdrant memoriju** (`postgame.py:272-278`), pa se kasnije vraća kao "podsjetnik" (AI-06).
- **Ozbiljnost:** **P0** za post-game (trajni pogrešni podaci), P1 za ostalo.
- **Preporuka:** Grounding filter: svaki broj/vrijeme/ime šampiona/itema u izlazu mora postojati u ulazu, inače fallback na tekst pravila. Memoriju puniti **tekstom pravila**, ne LLM tekstom. (PR #33 ima `grounded()` za post-game; nije spojen.)
- **Složenost:** M. **Zavisnosti:** PR #33.
- **Testovi:** lažni LLM koji vraća "Umro si 9 puta" kad je ulaz 5 → odgovor `source="rules"`; Qdrant payload uvijek jednak tekstu pravila.

### AI-04. "Embeddingi" su feature hashing, ne semantika
- **Dokaz:** `services/memory.py:36-53` (`HashingEmbedder`, 256 dim), `main.py:53`; `config.py:90`.
- **Ponašanje:** Sličnost = preklapanje riječi/bigrama. Upit "zmaj baron objektiv vision smrt" (`live_coach.py:256`) pogađa samo greške sa istim riječima; sinonimi, engleski tekst i flektivni oblici se ne podudaraju. Prag `score < 0.15` (`live_coach.py:223`) nije kalibrisan.
- **Ozbiljnost:** P1. Tačnost pretrage: **UNKNOWN** (nema eval skupa).
- **Preporuka:** (1) napraviti mali označeni skup (upit → očekivane greške), izmjeriti recall@k; (2) za strukturisane greške koristiti filtere (`category`, `champion`, `role`) umjesto vektora; vektor samo za slobodan tekst, sa višejezičnim modelom (npr. lokalni MiniLM ili Gemini embedding) i novom kolekcijom (dimenzija se mijenja).
- **Složenost:** M. **Zavisnosti:** ML-03 (eval skup).
- **Testovi:** recall@3 ≥ 0.8 na označenom skupu; regresioni test da prelazak na novi embedder ne miješa kolekcije.

### AI-05. `recent()` ne vraća najnovije greške
- **Dokaz:** `services/memory.py:111-117`: `scroll(limit=limit)` pa sortiranje u Pythonu.
- **Ponašanje:** Qdrant scroll ide po ID-u (UUID), ne po vremenu; za igrača sa >20 grešaka vraća proizvoljnih 20 pa ih sortira. "Najnovije" je netačno.
- **Ozbiljnost:** P1. **Preporuka:** payload indeks na `created_at` i `order_by` u scroll-u (Qdrant ≥1.8) ili upis i u Postgres. **Složenost:** S.
- **Testovi:** 50 upisa sa rastućim `created_at`, `recent(limit=5)` vraća posljednjih 5.

### AI-06. Memorija igrača i podsjetnici zavise od kvaliteta AI-03/AI-04
- **Dokaz:** `live_coach.py:216-227, 252-257`; `postgame.py:272-278`.
- **Ponašanje:** U igri se prikazuje tekst iz prošlog meča (moguće LLM tekst). Ako je pogrešan, ponavlja se.
- **Ozbiljnost:** P1. **Preporuka:** podsjetnik = kategorija + činjenica iz pravila; pokazati ga na loading/death ekranu, ne usred igre. **Složenost:** S.

### AI-07. Benchmarkovi su pristrasni i djelimično izmišljeni
- **Dokaz:** `services/postgame.py:30-31` (fiksno `cs_per_min 7.0`, `deaths 4.5`, `vision 0.9`), `:148-162` (prosjek **samo pobjednika**, bez patcha, ranka i trajanja meča), `:233-236` ("build ne prati ono što pobjeđuje" iz `item_stats(patch=None)`, `:266`).
- **Ponašanje:** Dok RiftSense korisnici ne odigraju ≥20 pobjeda na šampionu, igrač se poredi sa fiksnim brojevima bez izvora. Kad ih ima, poredi se sa pobjednicima među RiftSense korisnicima (selekciona pristrasnost: pobjednici imaju manje smrti djelimično *zato što* su pobijedili). Savjet o buildu iz poraza je korelacija prikazana kao uzrok.
- **Ozbiljnost:** P1 (kvalitet savjeta). **Preporuka:** benchmark iz `meta_games` po (patch, rang, uloga, šampion, kanta trajanja), sa svim mečevima (ne samo pobjedama) i percentilima; prikazati izvor i veličinu uzorka; fiksne brojeve zamijeniti porukom "nedovoljno podataka".
- **Složenost:** M. **Zavisnosti:** DC-03 (rang u podacima), DC-05 (timeline metrike).
- **Testovi:** za uzorak < N vraća `source="insufficient"`; benchmark filtrira po patchu i ulozi.

### AI-08. Dupli i suprotstavljeni izvori preporuka
- **Dokaz:** klijent koristi OP.GG (`src-tauri/src/meta.rs:1-17`) za tier listu/build; backend ima svoj uzorak (`services/tierlist.py`, `routers/meta_public.py:217-246`); lokalni `src/engine/postMatchEngine.ts` i backend `services/postgame.py` rade post-game paralelno; item savjeti postoje u `src/engine/coach/itemCoach.ts`, `src/engine/dynamicBuild.ts` i backend `services/item_scoring.py`.
- **Ponašanje:** Isti ekran može dobiti različit "najbolji item" ili tier zavisno od izvora; nema jednog pravila koje odlučuje.
- **Ozbiljnost:** P1. **Preporuka:** jedan "recommendation service" po domenu (build, tier, post-game) sa jasnim izvorom i verzijom podataka; klijent samo prikazuje. Prvo dokumentovati koji ekran koristi koji izvor.
- **Složenost:** L. **Zavisnosti:** RC-07 (OP.GG licenca).

### AI-09. `smart-items` rangira iteme i sa 1 mečom, i tvrdi "stvarni doprinos pobjedi"
- **Dokaz:** `routers/meta_public.py:222` (`min_games=1`), `:70`, `services/item_scoring.py:1-26`.
- **Ponašanje:** Shrinkage (k=600) ublažava male uzorke (dobro), ali konačni inventar je jako korelisan sa trajanjem meča i pobjedom (pobjednici kupe više). "Real contribution to winning" je uzročna tvrdnja koju podaci ne podržavaju.
- **Ozbiljnost:** P1. **Preporuka:** uslovljavanje na trajanje/broj itema, purchase order iz timelinea (DC-05), tekst "povezano sa pobjedom" umjesto "doprinosi". **Složenost:** M.

### AI-10. Hardkodirani savjeti i tabele koje zastarijevaju
- **Dokaz:** `services/item_scoring.py:38-80` (ručne oznake itema "patch 16.x"); `live_coach.py:28-32` (tajmeri zmaja/barona); `src/overlay/widgets/JungleTimers.tsx` `OBJ_RESPAWN`; `src/scouting/local.ts:403` ("Prvi gank obično stiže oko 3:00").
- **Ozbiljnost:** P1. **Preporuka:** ove vrijednosti u verzionisanu bazu znanja (`CONTINUOUS_LEARNING_ROADMAP.md` §2) sa izvorom i datumom provjere; test koji pada kad je zapis stariji od 2 patcha bez potvrde.

### AI-11. Prompt injection i jezik
- **Dokaz:** `llm.py:38-42` (`clean` samo uklanja kontrolne znakove i skraćuje); Riot ID drugih igrača ide u prompt (`scouting.py:81`, `player_scout.py:529`). `BASE_RULES` traži srpski, dok aplikacija ima EN (`src/i18n`).
- **Ozbiljnost:** P2 (Riot ID je kratak, šema JSON ograničava štetu). Jezik: P1 za EN korisnike.
- **Preporuka:** jezik kao parametar zahtjeva; ime igrača u prompt zamijeniti oznakom ("enemy_jungler"). **Složenost:** S.

### AI-12. Javni `patch-tip` troši Gemini kvotu bez prijave
- **Dokaz:** `routers/meta_public.py:164-180` (bez auth i bez IP limita); `patch_tips.py:69-75` (globalni dnevni limit 400).
- **Ponašanje:** Bilo ko može potrošiti 400 poziva dnevno; onda svi dobijaju tekst pravila.
- **Ozbiljnost:** P1. **Preporuka:** IP/rate limit + keširanje po (patch, šampion) koje generiše server, ne klijent. **Složenost:** S.

### AI-13. Nema evaluacije, povratne informacije ni verzionisanja promptova
- **Dokaz:** nema testova kvaliteta LLM izlaza (`tests/test_gemini.py` testira samo tok i fallback); nema thumbs up/down; promptovi su konstante u kodu bez verzije u odgovoru (samo `source: gemini|rules`).
- **Ozbiljnost:** P1. **Preporuka:** `prompt_version` i `model` u svakom odgovoru i logu; zlatni skup ulaza sa očekivanim/zabranjenim sadržajem; feedback endpoint. Detalji u `CONTINUOUS_LEARNING_ROADMAP.md`.

## 3. Lokalno naspram backend logike

| Funkcija | Lokalno (PC) | Backend | Komentar |
|---|---|---|---|
| In-game glas i kartice | `src/engine/coach/*`, `src/overlay/voice.ts` | `services/live_coach.py` preko WS | dvije paralelne logike; v2.9.1 `kind` pokušava izbjeći dupli glas (`live_coach.py:271`) |
| Scouting | `src/scouting/local.ts` (LCU) | `services/player_scout.py` (Riot API) | dva izvora, različiti savjeti (AI-08) |
| Tier/build | OP.GG (`src-tauri/src/meta.rs`) | `meta_games` uzorak | različiti uzorci |
| Post-game | `src/engine/postMatchEngine.ts` | `services/postgame.py` | backend upisuje u memoriju, lokalni ne |

## 4. Iskrena procjena

Na `main` RiftSense je **sistem pravila sa LLM-om koji prepisuje tekst**, plus jedan meta sampler. To je razuman i jeftin temelj: pravila odlučuju, Gemini samo formuliše, i sve ima fallback (VERIFIKOVANO testovima). Ali još nije "AI platforma koja uči": nema mjerenja kvaliteta, embeddingi nisu semantički, benchmarkovi nisu statistički ispravni, i nekoliko in-game funkcija krši Riot pravila. Najveći rizik nije tehnički nego politika (P0 u `RIOT_COMPLIANCE_AUDIT.md`).
