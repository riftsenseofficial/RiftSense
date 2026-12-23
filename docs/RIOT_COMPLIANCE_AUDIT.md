# RiftSense: Riot politike i privatnost

Datum: 2026-12-21. HEAD `main` = `d17a8aa`. Ovo je inženjerski pregled, **nije pravni savjet**. Konačnu ocjenu daje Riot kroz registraciju proizvoda na Developer Portalu.

## Izvori (pročitano 2026-12-21)

| Oznaka | Izvor | Datum na stranici |
|---|---|---|
| [GP] | Riot Developer Portal, General Policies: https://developer.riotgames.com/policies/general | "LAST UPDATED: MAY 29, 2025" |
| [TOS] | Riot API Terms & Conditions: https://developer.riotgames.com/terms | "LAST UPDATED: DECEMBER 9, 2013" |
| [LOL] | League of Legends docs: https://developer.riotgames.com/docs/lol | bez datuma |
| [3PA] | Riot podrška, Third Party Applications: https://support.riotgames.com/en-us/riot/events/third-party-applications | February 10, 2025 |
| [OW] | Overwolf, LoL game compliance (citira Riot zahtjeve): https://dev.overwolf.com/ow-electron/guides/game-compliance/league-of-legends/ | bez datuma; nije Riot dokument |
| [MEM] | Riot podrška, game memory access removed: https://support.riotgames.com/en-us/riot/performance/game-memory-access-removed-for-third-party-apps | September 29, 2026 |

Relevantni citati (doslovno, kratko):
- [LOL] "Apps that dictate player decisions." (na listi nedozvoljenog)
- [LOL] "Products may not provide any game-session-specific information that would be previously unknown to the player."
- [LOL] "Products cannot identify or analyze players who are deliberately hidden by the game."
- [OW] "Notifications that dictate player action based on the current game state" i "Notifications that alert players when a power spike hits"
- [OW] "Tracking of enemy ability cooldowns, or facilitating players tracking these with timers."
- [3PA] "Drawing conclusions for you during gameplay"
- [GP] "You must have a free tier of access for players, which may include advertising"
- [GP] "Your content must be transformative if you are charging players for it"
- [GP] "All products must be registered in, and audited by Riot Games through the Developer Portal"
- [GP] "You must post the following legal boilerplate to your product in a location that is readily visible to players" (tekst: "… isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially …")
- [GP] "Products cannot create alternatives for official skill ranking systems such as the ranked ladder."
- [GP] "Products should use supported services from Riot Games for data ingestion"
- [GP] "Do not use a Production API key to run multiple projects (one product per key)"
- [LOL] "No apps serving as a “data broker” between our API and another third-party company."
- [TOS] "for the purpose of displaying such Game Information to end users of such Applications"
- [TOS] "When Riot Games receives a request from an end user to delete their personal data"
- [TOS] "You must notify Riot and obtain Riot's prior written approval" (za naplatu pristupa Game Information; stariji dokument, u konfliktu sa novijim [GP] pravilima o pretplatama, razjasniti sa Riotom)
- [MEM] od 6. oktobra 2026. memorija igre je blokirana za nepoznate aplikacije; "the only allowed mechanism for retrieving game data" je zvanični API. RiftSense ne čita memoriju (koristi Live Client API i LCU), ali status registracije je bitan.

**AI/ML treniranje:** nijedan pročitani Riot dokument eksplicitno ne pominje treniranje modela. [TOS] dozvoljava korišćenje Game Information "for the purpose of displaying … to end users", a Riot zadržava prava nad "all output" API-ja. Zato: **treniranje modela na Riot podacima nije dozvoljeno dok Riot to pisano ne potvrdi.** Ne pretpostavljati licencu.

## Nalazi

### RC-01. In-game makro naredbe (P0)
- **Dokaz:** `src/engine/coach/macro.ts:65-94`; `backend/app/services/live_coach.py:184-204`.
- **Ponašanje:** "take Baron", "push towers together", "push your side lane", "don't fight", "Uzmite Zmaja", "Vrati se u bazu i kupi item, sad imaš power spike" (`live_coach.py:204`).
- **Pravilo:** [LOL] "Apps that dictate player decisions."; [OW] notifikacije koje diktiraju akciju i "power spike" notifikacije.
- **Fix:** ukloniti ili spojiti PR #29 (facts-only). Zadržati: vlastiti HP/gold, iteme, javne tajmere objektiva koje igra prikazuje. **Složenost:** S-M.
- **Test:** test koji skenira sve in-game tekstove (backend i `src/engine/coach`, `src/overlay/voice.ts`) na zabranjene obrasce.

### RC-02. "Power spike" i "fed enemy" poruke (P0/P1)
- **Dokaz:** `live_coach.py:204` ("sad imaš power spike"); `item_scoring.py:19-22` (iteme prate "enemy who is really fed right now").
- **Pravilo:** [OW] "Notifications that alert players when a power spike hits". Preporuke itema su generalno dozvoljene; notifikacija o spike-u nije.
- **Fix:** izbaciti tekst o spike-u; item preporuke bez notifikacije/glasa koji tjera na akciju. **S.**

### RC-03. LLM odgovara na pitanja tokom meča (P0)
- **Dokaz:** `services/live_coach.py:86-96, 139-167`.
- **Pravilo:** [3PA] "Drawing conclusions for you during gameplay"; [LOL] "Apps that dictate player decisions."
- **Fix:** ugasiti u igri (vidi AI-01). Pitanja dozvoliti van meča. **S.**

### RC-04. Nedostaje "not endorsed by Riot Games" tekst (P0)
- **Dokaz:** `grep -rn endorsed src backend index.html paywall.html overlay.html` ne daje rezultat (2026-12-21).
- **Pravilo:** [GP] obavezni boilerplate "readily visible to players".
- **Fix:** dodati tekst u footer/About/Settings aplikacije i na sajt. **Napomena:** to je promjena UI-ja (`src/`), traži korisnikovu dozvolu jer je dizajn zaključan. **S.**

### RC-05. Registracija proizvoda i production ključ (P0, UNKNOWN)
- **Dokaz:** server koristi `RIOT_API_KEY` (`render.yaml:27-28`); komentari u `config.py:146-150` govore o dev ključu (100 / 2 min). Aplikacija koristi LCU (`src-tauri/src/lcu/*`).
- **Pravilo:** [GP] registracija i audit svih proizvoda; [GP] "If your product utilizes the League Client API" → registracija; [GP] naplata samo dok je status "Approved" ili "Acknowledged".
- **Status:** **UNKNOWN** da li je RiftSense registrovan i odobren. Ako nije, **naplata pretplate (Paddle) nije usklađena**.
- **Fix:** registrovati proizvod sa opisom svih funkcija (overlay, scouting, coach, AI, pretplata); dobiti production ključ; jedan ključ = jedan proizvod (VALORANT ključ je zaseban, `config.py:44-45`, dobro).

### RC-06. Free tier i "transformativan" sadržaj (P1)
- **Dokaz:** besplatno: tier liste, profili (`routers/meta_public.py`, `routers/players.py`), Voice Alerts TTS. Plaćeno: `/api/v1/coach/*` (`config.py` `paywalled_prefixes`).
- **Pravilo:** [GP] free tier obavezan; plaćeni sadržaj mora biti transformativan; bez "gouging".
- **Ocjena:** free tier postoji (VERIFIKOVANO u kodu). Da li je plaćeni sadržaj dovoljno transformativan odlučuje Riot (UNKNOWN). Razjasniti konflikt [TOS] 2013 vs [GP] 2025.

### RC-07. OP.GG nezvanični API kao izvor podataka (P0)
- **Dokaz:** `src-tauri/src/meta.rs:1-17` (`https://lol-api-champion.op.gg/api`).
- **Ponašanje:** aplikacija koristi interni OP.GG endpoint bez dokumentovane licence.
- **Pravila/rizik:** [GP] "Products should use supported services from Riot Games for data ingestion"; uslovi korišćenja OP.GG-a za ovaj endpoint nisu provjereni (**UNKNOWN**) i mogu zabranjivati automatsko korišćenje i redistribuciju. Rizik i od prekida servisa bez najave.
- **Fix:** zamijeniti vlastitim agregatima (već postoje u backendu) ili dobiti pisanu dozvolu OP.GG-a. Do tada ne prikazivati OP.GG brojeve u plaćenim funkcijama. **M.**

### RC-08. Privatnost: nema brisanja naloga, nema politike zadržavanja (P0)
- **Dokaz:** `routers/users.py` ima samo POST/GET/PATCH `/users/me` (`:51, :79, :95`), nema DELETE; `match_summaries.user_id` `SET NULL` ali red ostaje zauvijek (`models.py:79-82`); Qdrant brisanje postoji samo za memoriju (`routers/coach.py:89-91`); u klijentu nije nađena privacy/consent stranica (grep `privacy|consent` u `src/` bez pogodaka).
- **Pravila:** [TOS] obaveza brisanja na zahtjev koji Riot prosledi; GDPR (EU korisnici; Crna Gora ima sličan zakon o zaštiti podataka) traži pravni osnov, informisanje, pravo na brisanje i rokove čuvanja.
- **Fix:** `DELETE /api/v1/users/me` (Postgres + Qdrant + Supabase profil + Paddle veza); proces za Riot zahtjeve za brisanje po PUUID; politika privatnosti (šta, zašto, koliko dugo, kome: Google Gemini, ElevenLabs/Microsoft TTS, Supabase, Paddle, Render/hosting); rokovi: `match_summaries` npr. 12 mjeseci ili anonimizacija. **M.**
- **Test:** nakon DELETE, nema redova sa `user_id`/`riot_puuid` u Postgresu, Qdrantu i Supabaseu; Redis ključevi korisnika obrisani.

### RC-09. Slanje podataka trećim stranama (LLM, TTS) (P1, UNKNOWN)
- **Dokaz:** Gemini dobija Riot ID-eve (skraćene) i statistiku drugih igrača (`player_scout.py:529-535`); glasovni snimak igrača ide Geminiju (`live_coach.py:157-160`); TTS tekst ide ElevenLabs/Microsoft (`services/tts.py`, `services/edge_voice.py`).
- **Rizik:** [LOL] zabrana "data broker" uloge; GDPR (obrada glasa = lični podatak; drugi igrači nisu dali pristanak).
- **Fix:** ne slati Riot ID drugih igrača LLM-u (zamijeniti ulogom); glas samo uz eksplicitan pristanak; provjeriti Gemini uslove (plaćeni tier, bez korišćenja za treniranje). Pitati Riot da li je slanje Game Information LLM provajderu radi generisanja teksta dozvoljeno.

### RC-10. Scouting i oznake igrača (P1)
- **Dokaz:** sakrivena imena u Ranked Solo/Duo champ selectu se ne traže (`src/scouting/local.ts:92-99`) (dobro). Bedževi "tilt", "weak link", "threat 0-100" (`services/player_scout.py:42-46`, `:499-506`), "Lako za gank" (`src/overlay/widgets/TacticalPack.tsx:361`).
- **Pravila:** [LOL] "Products cannot identify or analyze players who are deliberately hidden by the game."; [GP] zabrana alternativa za skill ranking; [OW] Riot sprečava "metagaming and queue dodging".
- **Ocjena:** loading screen (imena vidljiva) je dozvoljeniji od champ selecta. "Threat" ocjena po igraču i "tilt" oznake mogu se tumačiti kao rangiranje/sramoćenje igrača i podsticanje dodge-a: **rizik UNKNOWN**, pitati Riot pri registraciji. Champ select analiza saigrača prije zaključavanja = najveći rizik za dodge.
- **Fix:** u champ selectu samo vlastiti podaci i javni podaci šampiona; ocjene igrača tek na loading ekranu; neutralan jezik.

### RC-11. Izmjena `game.cfg` (P2, UNKNOWN)
- **Dokaz:** `src-tauri/src/gamecfg.rs:1-20` (prebacuje na Borderless, pravi backup, samo dok igra ne radi).
- **Ocjena:** ne mijenja gameplay, ali mijenja fajlove igre. Navesti u registraciji.

### RC-12. Reklame (P2)
- **Dokaz:** `PromoBanner` u `src/pages/Home.tsx:8`, `src/pages/HistoryPage.tsx:2`; nije nađeno u overlay widgetima.
- **Pravilo:** [GP] bez reklama "in-game, loading screens, and the Riot Client". Trenutno usklađeno (VERIFIKOVANO grep-om). Test koji to čuva.

### RC-13. Treniranje modela na Riot podacima (P0 kapija za roadmap)
- Bez pisane potvrde od Riota: **ne trenirati** ML modele ni LLM na Match-V5/Live/LCU podacima za komercijalnu upotrebu. Statistički agregati za prikaz (tier lista) su u okviru "displaying Game Information", ali i to ide kroz registraciju. Vidi `CONTINUOUS_LEARNING_ROADMAP.md` §0.

### RC-14. Win rate itema u Areni (riješeno 2026-12-23)
- **Pravilo:** [LOL] "Products cannot display win rates for Augments or Arena Mode items. This applies to all websites, applications and overlays."
- **Bilo:** kratki pregled prije meča u Areni prikazivao je win rate itema.
- **Fix:** u Areni se prikazuje samo koliko često se item kupuje (`backend/app/services/knowledge.py`), uz test. Win rate šampiona u Areni pravilo ne pominje.

## Šta nije problem (provjereno)
- Riot ključ nije u `.exe` za server funkcije; klijent ima opcionalni lokalni ključ korisnika (`src-tauri/src/riot.rs:1-10`) za dev način.
- Nema praćenja neprijateljskih cooldowna ni ult tajmera (`src/overlay/voice.ts:42` to izričito isključuje; grep bez pogodaka).
- Jungle tajmeri kampova kreću tek na pritisak tastera igrača (`src/overlay/jungle.ts:11-18`), a Live Client nema pozicije.
- Nema čitanja memorije igre.
