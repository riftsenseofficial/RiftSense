# RiftSense: baza znanja i kontrolisano kontinuirano učenje

Datum: 2026-12-21. HEAD `main` = `d17a8aa`. Ovo je dizajn; ništa nije implementirano ovim PR-om.

## 0. Četiri različite stvari (ne miješati)

| Pojam | Šta se mijenja | Rizik | Primjer u RiftSense |
|---|---|---|---|
| **Ažuriranje znanja** | podaci u bazi (verzionisani zapisi) | nizak, lako se vraća | novi patch, tajmer objektiva, item tagovi |
| **RAG** | koji zapisi se ubacuju u prompt | nizak-srednji | lekcija o wave managementu uz post-game |
| **Mašinsko učenje (statistički modeli)** | parametri modela (CatBoost/LightGBM, logistička regresija) | srednji, traži eval i rollback | vjerovatnoća pobjede po stanju igre, procjena greške |
| **Treniranje LLM-a (fine-tuning)** | težine jezičkog modela | visok (pravni, kvalitet, trošak) | stil trenera na odobrenim primjerima |

**Pravna kapija (P0):** Riot podaci se ne koriste za treniranje modela (ML ni LLM) dok Riot to pisano ne odobri (vidi `RIOT_COMPLIANCE_AUDIT.md` RC-13). Do tada: agregati za prikaz, pravila, RAG nad vlastitim tekstovima.

## 1. Stanje danas (VERIFIKOVANO na `main`)
- Nema baze znanja, nema RAG-a, nema eval skupa, nema feedbacka. Hardkodirano znanje: `item_scoring.py:38-80`, `live_coach.py:28-32`, `JungleTimers.tsx` `OBJ_RESPAWN`, `scouting/local.ts:403`.
- Nespojeni PR-ovi #33-#35 dodaju: činjenice iz `meta_games`, provjeru brojeva, ~56 lekcija bez brojeva, LoL Coach v1 paket (80 lekcija, pretraga, eval skupovi). To je dobar početak za §2 i §5, ali treba ga spojiti, pustiti i izmjeriti.

## 2. Verzionisana baza znanja

### Sadržaj i izvori
| Domen | Izvor | Licenca/uslovi | Ažuriranje |
|---|---|---|---|
| Šampioni, sposobnosti, iteme, rune, spellovi | Riot Data Dragon / Community Dragon (static data) | Riot "Legal Jibber Jabber" / Developer politike; CDragon nezvaničan (UNKNOWN uslovi) | automatski po patchu (`/api/versions.json`) |
| Formule štete | izvedeno iz static data + ručno provjereno | vlastito | po patchu, ručni review |
| Patch promjene | zvanične patch notes (link + datum) | Riot sadržaj: citirati kratko, linkovati | ručno + parser, review |
| Matchup, buildovi, stanja igre | vlastiti agregati (`DATA_COLLECTION_AUDIT.md`) | Riot API uslovi (prikaz) | dnevno |
| Makro, wave, jungle osnove | vlastiti tekstovi (npr. LoL Coach v1 paket) | vlasništvo RiftSense | ručno, sa review-om |
| Provjereni coaching primjeri | pregledani od čovjeka | vlasništvo RiftSense + pristanak igrača | kontinuirano |

Ne kopirati tekstove sa trećih sajtova (wiki, OP.GG, vodiči) bez licence. Wiki sadržaj (CC BY-SA) traži atribuciju i share-alike.

### Šema zapisa
```
knowledge_item(
  id, namespace, type,            -- champion|item|rune|formula|lesson|patch_change|timer
  key, lang,                      -- "Ahri", "sr"/"en"
  body jsonb, text,               -- strukturisano + tekst za RAG
  valid_from_patch, valid_to_patch,
  source_url, source_type, license, retrieved_at,
  confidence,                     -- verified|derived|draft
  reviewed_by, reviewed_at,
  version, content_hash, supersedes_id
)
```
- **Svježina:** zapis sa `valid_to_patch = NULL` i `retrieved_at` starijim od 2 patcha → upozorenje; DDragon zapisi se regenerišu automatski.
- **Konflikti:** prioritet `verified` > `derived` > `draft`; zvanični Riot podatak > vlastiti agregat > vlastiti tekst; isti ključ sa različitim `content_hash` ide u red za review (kao `scripts/import_lol_coach.py` iz PR #35: konflikt = ne piši).
- **Brojevi:** tekstovi lekcija bez brojeva; brojevi samo iz strukturisanih polja (već princip iz PR #34).

### RAG uz postojeći LLM
1. Upit → filteri (šampion, uloga, faza, patch, jezik) → hibridna pretraga (BM25/ključne riječi + vektor) nad `knowledge_item.text` u zasebnoj Qdrant kolekciji (ne `player_memory`).
2. Top-k zapisa + strukturisane činjenice idu u `data` dio prompta sa ID-evima.
3. Model mora vratiti `used_ids`; izlaz prolazi grounding (brojevi i nazivi samo iz ulaza) i provjeru da `used_ids` postoje.
4. Ispod praga pouzdanosti pretrage: pitanje za pojašnjenje ili tekst pravila, ne nagađanje (PR #35 već ima `CONFIDENT_SCORE`).
5. U odgovoru: `knowledge_version`, `prompt_version`, `model`.

## 3. Pipeline podataka i modela

```
Riot → raw (30-90 d) → validacija → feature tabele → agregati → (kapija) modeli → eval → registry → serving
```

### Validacija podataka
- Šema (pydantic) + pravila: 10 učesnika u rankedu, uloge jedinstvene po timu, trajanje > 5 min, nema remake/early surrender (već `meta_collector.py:82-89`), patch parsiran, ID-evi itema postoje u DDragon za taj patch.
- Metrike kvaliteta po batchu: % odbijenih, % bez uloge, distribucija trajanja; alarm na skok.

### Feature engineering (iz timelinea, kad postoji)
- Po učesniku u 10/15/20 min: gold, CS, XP, razlika sa protivnikom iste uloge; prvi back (vrijeme, gold); kill participation; učešće u objektivima; smrti prije objektiva (već računa `postgame.py:123-140`); redoslijed završenih itema.
- Kontekst: patch, rang kanta, platforma, trajanje kanta, strana mape.

### Statistički modeli i CatBoost/LightGBM izvodljivost
- **Prvi korak (bez ML-a):** percentili i Bayes skupljanje po kanti (dovoljno za "tvoj CS@10 je ispod 70 % igrača tvog ranga").
- **CatBoost/LightGBM:** izvodljivo za tabelarne zadatke: P(pobjeda | stanje @15), "uticaj" metrike na ishod (uz oprez: SHAP vrijednosti nisu uzrok). Potrebno ~100k+ mečeva sa timelineom po segmentu da bi bilo stabilno; trening na CPU u minutama. CatBoost dobro radi sa kategorijama (šampion, uloga). **Tek nakon pravne kapije.**
- **Curenje podataka (leakage):** feature-i samo do trenutka t (npr. 15:00); nikad konačni inventar, KDA na kraju ili trajanje za predviđanje u 15. minuti; isti meč nikad u trainu i testu (split po `match_id`, a za lične modele po igraču); patch kao vremenska granica.
- **Vremenski split:** train = patchevi P-3..P-1, test = patch P; dodatno "rolling origin" eval.

### Lični napredak igrača
- Tabela `player_metric(user_id, match_id, played_at, metric, value, percentile_in_bucket)`; trend = posljednjih N vs prethodnih N mečeva (PR #34 `progress` radi slično nad Qdrantom; bolje u Postgresu).
- Prikaz sa intervalom (mali N = široka nesigurnost); bez poređenja sa drugim imenovanim igračima.

## 4. Evaluacija preporuka
- **Offline:** zlatni skup situacija (ulaz → očekivano/zabranjeno u odgovoru), mjeri se: grounding greške (izmišljen broj/item), zabranjene in-game formulacije, pokrivenost, top-1/top-3 pretrage (PR #35 već ima BCS/EN/holdout skupove, nastaviti tim putem, holdout nikad za podešavanje).
- **Online:** palac gore/dolje + razlog; "da li je savjet primijenjen" (npr. sljedećih 5 mečeva metrika se pomjerila), uz oprez: regresija ka prosjeku.
- **Regresioni testovi:** svaki release pokreće eval; pad > X % blokira release.
- **LLM-as-judge** samo kao pomoć, uz ljudsku provjeru uzorka.

## 5. Verzionisanje, rollback, ljudski review
- `model_registry(name, version, trained_on (patchevi, broj mečeva), metrics, created_at, status)`; serving čita "active" verziju; rollback = promjena statusa, bez deploya.
- Promptovi i baza znanja verzionisani isto (`prompt_version`, `knowledge_version`).
- Feature flag po funkciji (in-game, post-game, scouting) i po tieru.
- **Ljudski pregledani primjeri:** red za review (situacija, odgovor pravila, LLM odgovor, ocjena, ispravka); samo `approved` ulaze u eval i eventualni fine-tuning. Pristanak igrača da se njegov anonimizovan slučaj koristi.

## 6. Budući fine-tuning open-weight LLM-a
- Kad ima smisla: tek kad postoji ≥ nekoliko hiljada **odobrenih** primjera, mjereno poboljšanje stila/formata koje RAG + prompt ne daje, i pisana dozvola za sve podatke u primjerima (Riot podaci, tekstovi igrača).
- Šta trenirati: **stil i format** (LoRA na 7-9B modelu), ne činjenice. Činjenice ostaju u bazi znanja i RAG-u.
- Trošak: LoRA trening na jednom iznajmljenom GPU-u je jeftin (desetine EUR po rundi), ali serving vlastitog modela 24/7 je skuplji od Gemini flash za < ~10k korisnika (PRETPOSTAVKA). Preporuka: ostati na API modelu dok obim ne opravda.
- Licenca modela (npr. Llama/Gemma/Qwen/Mistral) provjeriti za komercijalnu upotrebu.

## 7. Faze
1. **Faza A (0-4 sedmice):** spojiti PR #29 i #33-#35 nakon reviewa; grounding svuda; `prompt_version`; feedback endpoint; zlatni skup.
2. **Faza B (1-2 mjeseca):** baza znanja (§2) sa DDragon sinhronizacijom; RAG u post-game i van-meča pitanjima; timeline feature-i za podskup mečeva; percentili po rangu.
3. **Faza C (nakon Riot odgovora):** statistički modeli (CatBoost) sa registry-jem i rollbackom; lični napredak.
4. **Faza D (opciono):** fine-tuning stila na odobrenim primjerima.
