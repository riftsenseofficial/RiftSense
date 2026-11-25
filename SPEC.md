# RiftSense — rangirane preporuke za ban

## 1. Arhitektura i UI

Rust u `src-tauri` prikuplja podatke, upravlja SQLite bazom i računa rezultate. React i TypeScript dobijaju agregate preko Tauri komandi. Integracija s klijentom ide iza feature flaga. Podaci služe za prikaz i ručnu odluku korisnika.

## 2. Rangirana kohorta

Za Ranked Solo/Duo, League-v4 daje tier i diviziju uzorkovanog igrača u trenutku prikupljanja. Sačuvaj i vrijeme presjeka. Za automatski izbor uzorka koristi Challenger, Grandmaster, Master, Diamond i Emerald lige i divizije. Match-v5 daje istoriju mečeva. U statistiku učesnika ulazi samo red uzorkovanog igrača, jednom po igraču i meču. Banove broji po meču koji ima uzorkovanog igrača, jednom po šampionu unutar tog meča. Prikaži oznaku **Sample: Emerald+ at collection time**.

## 3. Matchup

Kad je izabran protivnički šampion, u matchup statistiku ulaze mečevi u kojima je taj šampion igrao isti Match-v5 `teamPosition` na suprotnom timu. Ispod `MIN_GAMES`, koristi globalnu statistiku uloge i prikaži `low sample`.

## 4. Bodovanje

Kao ulaz za win rate koristi donju granicu Wilsonovog intervala. Izračunaj min–max za svaki ulaz po patchu, kohorti i ulozi nakon odbacivanja šampiona ispod `MIN_GAMES`. Težine, podrazumijevani prag i podjela na tierove pripadaju jednom konfiguracionom fajlu.

```text
score = 0.45 × norm(winRate_wilson − 50)
      + 0.35 × norm(pickRate)
      + 0.20 × norm(banRate)
```

`winRate_wilson` u formuli izražava se u procentnim poenima. Prvih pet šampiona po bodovima je tier 1, narednih pet tier 2, a svi ostali kvalifikovani šampioni su tier 3.

## 5. Pilot

Podrazumijevani produkcijski `MIN_GAMES` je 300. Za pilot od oko 200 mečeva na EUW1 ili EUN1 u regiji `europe`, postavi varijablu okruženja `MIN_GAMES=5` i prikaži **PILOT: mali uzorak, prag spušten**. Izvještaj sadrži broj mečeva, broj redova po ulozi, do pet najboljih Mid šampiona po bodovima i trajanje prikupljanja.
