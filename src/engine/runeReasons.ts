import type { BuildStats } from '../services/metaApi';
import type { EnemyTraits } from './types';

/**
 * "Why this rune" for every rune of the rune page: a short, champion-independent reason per rune
 * (what it gives and the situation it is taken for), in English and Serbian, plus the REAL numbers
 * of the champion it is shown for (share of high-elo games whose page has it, and their win rate).
 * Rune ids are Riot's (runesReforged.json, patch 26.x); unknown ids fall back to Data Dragon's own
 * short description.
 */

type Text = { en: string; sr: string };

export const TREE_WHY: Record<number, Text> = {
  8000: { en: 'Precision: sustained damage, attack speed and healing for long fights.', sr: 'Precision: stalna šteta, attack speed i heal za duge borbe.' },
  8100: { en: 'Domination: burst, extra damage on ganks and faster jungle / vision tempo.', sr: 'Domination: burst, dodatna šteta na gankovima i brži tempo u džungli / vision.' },
  8200: { en: 'Sorcery: ability damage, mana, ability haste and movement.', sr: 'Sorcery: šteta od sposobnosti, mana, ability haste i kretanje.' },
  8300: { en: 'Inspiration: utility, gold, cooldowns and flexible summoner spells.', sr: 'Inspiration: utility, zlato, cooldown-i i fleksibilni summoner spellovi.' },
  8400: { en: 'Resolve: durability, shields, healing and crowd-control resistance.', sr: 'Resolve: izdržljivost, štitovi, heal i otpornost na CC.' },
};

export const RUNE_WHY: Record<number, Text> = {
  // Precision
  8005: { en: 'Three quick hits mark the target for extra damage: strong for champions that trade with fast auto-attack combos.', sr: 'Tri brza udarca markiraju metu za dodatnu štetu: jako za šampione koji trejduju brzim auto-attack kombom.' },
  8008: { en: 'Stacking attack speed in long fights: for auto-attack carries that hit many times per fight.', sr: 'Attack speed koji se slaže u dugim borbama: za auto-attack kerije koji udaraju mnogo puta po borbi.' },
  8021: { en: 'Heal and speed on a charged hit: safe laning against poke and easy disengage.', sr: 'Heal i brzina na napunjenom udarcu: sigurna lajna protiv poke-a i lak izlaz iz borbe.' },
  8010: { en: 'Stacks in extended fights for adaptive damage and healing: the keystone for champions that stay in the fight (bruisers, tank-junglers, skirmishers).', sr: 'Slaže se u dužim borbama za adaptivnu štetu i heal: keystone za šampione koji ostaju u borbi (bruiseri, tank-džunglere, skirmisheri).' },
  9101: { en: 'Heals on kills and on hitting enemies: more sustain in lane and in the jungle.', sr: 'Heal na killovima i udarcima: više održivosti u lajni i džungli.' },
  9111: { en: 'Heal and gold on every takedown: wins close fights and resets for skirmishers.', sr: 'Heal i zlato na svakom takedownu: dobija tijesne borbe i resetuje skirmishere.' },
  8009: { en: 'Mana back on takedowns and in fights: for mana-hungry champions.', sr: 'Mana nazad na takedownima i u borbama: za šampione kojima fali mane.' },
  9104: { en: 'Attack speed that grows with takedowns: for champions that scale on auto-attacks.', sr: 'Attack speed koji raste sa takedownima: za šampione koji skaliraju na auto-attackovima.' },
  9105: { en: 'Tenacity that grows with takedowns: stay in fights through crowd control.', sr: 'Tenacity koji raste sa takedownima: ostaješ u borbi kroz CC.' },
  9103: { en: 'Lifesteal that grows with takedowns: sustain for auto-attack carries.', sr: 'Lifesteal koji raste sa takedownima: održivost za auto-attack kerije.' },
  8014: { en: 'More damage to low-health enemies: finishes kills.', sr: 'Više štete metama sa malo HP-a: dovršava killove.' },
  8017: { en: 'More damage to enemies with more max health than you: answers tanks and bruisers.', sr: 'Više štete metama koje imaju više max HP-a od tebe: odgovor na tenkove i bruisere.' },
  8299: { en: 'More damage while you are low on health: for champions that fight at low HP.', sr: 'Više štete dok imaš malo HP-a: za šampione koji se bore sa malo HP-a.' },
  // Domination
  8112: { en: 'Burst of extra damage after a 3-hit combo: for assassins and burst champions.', sr: 'Dodatni burst posle kombinacije od 3 pogotka: za asasine i burst šampione.' },
  8128: { en: 'Extra damage on low-health enemies that stacks all game: for champions that pick off weak targets.', sr: 'Dodatna šteta na metama sa malo HP-a koja raste cijelu partiju: za šampione koji love slabe mete.' },
  9923: { en: 'Very fast first three attacks: instant all-in on ganks and trades.', sr: 'Veoma brza prva tri napada: trenutni all-in na gankovima i trejdovima.' },
  8126: { en: 'Bonus true damage on enemies you slow or stun: free damage for champions with crowd control.', sr: 'Dodatna true šteta metama koje usporiš ili omamiš: besplatna šteta za šampione sa CC-om.' },
  8139: { en: 'Small heal when you damage a champion: helps early trades and jungle sustain.', sr: 'Mali heal kada oštetiš šampiona: pomaže ranim trejdovima i održivosti u džungli.' },
  8143: { en: 'Extra lethality and magic penetration after a dash, blink or stealth.', sr: 'Dodatna letalnost i magic penetration posle dash-a, blink-a ili stealth-a.' },
  8137: { en: 'Senses nearby hidden wards: safer ganks and invades.', sr: 'Otkriva skrivene wardove u blizini: sigurniji gankovi i invazije.' },
  8140: { en: 'Trinket haste from takedowns: more wards and more vision control.', sr: 'Trinket haste od takedowna: više wardova i bolja kontrola visiona.' },
  8141: { en: 'Tougher, longer-lasting wards in the enemy jungle: vision for invades and objectives.', sr: 'Jači i duži wardovi u protivničkoj džungli: vision za invazije i objektive.' },
  8135: { en: 'Extra gold from bounty hunting: snowballs once you get kills.', sr: 'Dodatno zlato od bounty-ja: snowball čim dobiješ killove.' },
  8105: { en: 'Out-of-combat movement speed from takedowns: faster roams and ganks.', sr: 'Brzina kretanja van borbe od takedowna: brži roam-ovi i gankovi.' },
  8106: { en: 'Ultimate haste from takedowns: the ultimate comes back more often (strong ultimates).', sr: 'Ultimate haste od takedowna: ult se češće vraća (jaki ultovi).' },
  // Sorcery
  8214: { en: 'Aery damages enemies or shields allies with every ability: poke and enchanter supports.', sr: 'Aery oštećuje protivnike ili štiti saigrače svakom sposobnošću: poke i enchanter supporti.' },
  8229: { en: 'A comet follows your damaging abilities: long-range poke.', sr: 'Kometa prati tvoje sposobnosti: poke sa daljine.' },
  8230: { en: 'Burst of movement speed and slow resist after big damage: chase or escape after a combo.', sr: 'Nalet brzine i otpornosti na usporenje posle velike štete: juri ili bježi posle komba.' },
  8992: { en: 'Abilities burn champions over time: for champions that land many abilities.', sr: 'Sposobnosti pale šampione tokom vremena: za šampione koji pogađaju mnogo sposobnosti.' },
  8224: { en: 'Stronger ultimate, and takedowns cut its cooldown: for champions whose ultimate wins fights.', sr: 'Jači ult, a takedowni skraćuju cooldown: za šampione čiji ult dobija borbe.' },
  8226: { en: 'More max mana from hitting champions, then mana regen: solves mana problems.', sr: 'Više max mane od pogodaka po šampionima, pa regen mane: rješava probleme sa manom.' },
  8275: { en: 'Movement speed after using a summoner spell: escape or engage faster.', sr: 'Brzina kretanja posle summoner spella: brži izlaz ili ulaz u borbu.' },
  8210: { en: 'Ability haste at levels 5 and 8, and cooldown refunds on takedowns.', sr: 'Ability haste na nivoima 5 i 8, i vraćanje cooldown-a na takedownima.' },
  8234: { en: 'More value from bonus movement speed: for mobile champions.', sr: 'Više koristi od dodatne brzine kretanja: za pokretne šampione.' },
  8233: { en: 'Extra damage while above 70 % health: for champions that poke safely.', sr: 'Dodatna šteta dok imaš preko 70 % HP-a: za šampione koji sigurno poke-uju.' },
  8237: { en: 'Extra burn damage on your next ability hit: strong early lane poke.', sr: 'Dodatna šteta od paljenja na sledećem pogotku: jak rani poke u lajni.' },
  8232: { en: 'Movement speed and damage in the river: good for junglers and roaming mids.', sr: 'Brzina i šteta u rijeci: dobro za džunglere i midove koji roam-uju.' },
  8236: { en: 'Damage that grows every 10 minutes: for champions that scale into the late game.', sr: 'Šteta koja raste svakih 10 minuta: za šampione koji skaliraju u kasnu igru.' },
  // Inspiration
  8351: { en: 'Slowing zone after immobilizing a champion: peel and lockdown.', sr: 'Zona usporenja posle imobilizacije šampiona: peel i kontrola.' },
  8360: { en: 'Swap summoner spells out of combat: flexible game plan.', sr: 'Zamjena summoner spellova van borbe: fleksibilan plan igre.' },
  8369: { en: 'Bonus damage and gold when you start a fight: for champions that hit first.', sr: 'Dodatna šteta i zlato kada prvi započneš borbu: za šampione koji udaraju prvi.' },
  8306: { en: 'A second blink while Flash is on cooldown.', sr: 'Drugi blink dok je Flash na cooldown-u.' },
  8304: { en: 'Free boots later in the game, saving gold for items.', sr: 'Besplatne čizme kasnije u igri, štedi zlato za iteme.' },
  8321: { en: 'Some gold back on every legendary item: faster item spikes.', sr: 'Dio zlata nazad na svakom legendarnom itemu: brži item spike-ovi.' },
  8313: { en: 'Free elixirs at levels 3, 6 and 9: stronger mid-game fights.', sr: 'Besplatni eliksiri na nivoima 3, 6 i 9: jače borbe u sredini partije.' },
  8352: { en: 'Potions heal part of their value instantly: better early trades.', sr: 'Napici odmah vraćaju dio vrijednosti: bolji rani trejdovi.' },
  8345: { en: 'Free healing biscuits in lane: sustain and mana in long lanes.', sr: 'Besplatni keksi u lajni: održivost i mana u dugim lajnama.' },
  8347: { en: 'Summoner spell and item haste: Flash and actives come back sooner.', sr: 'Haste za summoner spellove i iteme: Flash i aktivni itemi se brže vraćaju.' },
  8410: { en: 'Movement speed towards slowed or immobilized enemies: easier follow-up.', sr: 'Brzina kretanja prema usporenim ili imobilisanim protivnicima: lakši follow-up.' },
  8316: { en: 'Small stats for every different stat your items give.', sr: 'Male statistike za svaku različitu statistiku koju daju tvoji itemi.' },
  // Resolve
  8437: { en: 'Every few seconds in combat, a hit deals bonus damage, heals and permanently adds health: for melee champions that trade often in lane.', sr: 'Svakih nekoliko sekundi u borbi udarac daje dodatnu štetu, heal i trajni HP: za melee šampione koji često trejduju u lajni.' },
  8439: { en: 'After immobilizing a champion you get big resistances, then a burst of damage: the keystone for engage tanks.', sr: 'Posle imobilizacije šampiona dobijaš velike rezistencije, pa nalet štete: keystone za engage tenkove.' },
  8465: { en: 'Shields you and a nearby ally when either takes damage: protective supports.', sr: 'Štiti tebe i saigrača u blizini kada neko primi štetu: zaštitnički supporti.' },
  8446: { en: 'Charged hits on towers deal big damage: split pushing and taking plates.', sr: 'Napunjeni udarci po kulama nanose veliku štetu: split push i uzimanje plata.' },
  8463: { en: 'Enemies you slow or stun heal your allies who hit them.', sr: 'Protivnici koje usporiš ili omamiš liječe saigrače koji ih udare.' },
  8401: { en: 'Your next attack after a shield deals bonus damage: for champions with shields.', sr: 'Sledeći napad posle štita nanosi dodatnu štetu: za šampione sa štitovima.' },
  8429: { en: 'Bonus armor and magic resist after 12 minutes: for durable frontliners.', sr: 'Dodatni armor i magic resist posle 12 minuta: za izdržljive frontlinere.' },
  8444: { en: 'Regenerates health after taking damage from champions: survives poke lanes.', sr: 'Regeneracija HP-a posle štete od šampiona: preživljava poke lajne.' },
  8473: { en: 'Less damage from the next few hits of an enemy combo: survives burst all-ins.', sr: 'Manje štete od sledećih nekoliko udaraca protivničkog komba: preživljava burst all-in.' },
  8451: { en: 'Permanent max health from nearby minion and monster deaths: tank scaling.', sr: 'Trajni max HP od minona i čudovišta koja umru u blizini: skaliranje tenka.' },
  8453: { en: 'Stronger healing and shielding: for champions with heals or shields.', sr: 'Jači heal i štitovi: za šampione sa heal-om ili štitovima.' },
  8242: { en: 'Tenacity and slow resist, more while summoner spells are on cooldown.', sr: 'Tenacity i otpornost na usporenje, više dok su summoner spellovi na cooldown-u.' },
};

export const SHARD_WHY: Record<number, Text> = {
  5008: { en: 'Adaptive force: raw damage early.', sr: 'Adaptive force: čista šteta od starta.' },
  5005: { en: 'Attack speed: smoother clears and auto-attack trades.', sr: 'Attack speed: brži clear i auto-attack trejdovi.' },
  5007: { en: 'Ability haste: abilities come back sooner.', sr: 'Ability haste: sposobnosti se brže vraćaju.' },
  5010: { en: 'Movement speed: better positioning and roaming.', sr: 'Brzina kretanja: bolje pozicioniranje i roam.' },
  5001: { en: 'Health that grows with level: durability for the whole game.', sr: 'HP koji raste sa nivoom: izdržljivost cijelu partiju.' },
  5011: { en: 'Flat health: more durable in early fights.', sr: 'Fiksni HP: izdržljiviji u ranim borbama.' },
  5013: { en: 'Tenacity and slow resist: less time stunned or slowed.', sr: 'Tenacity i otpornost na usporenje: manje vremena pod CC-om.' },
  5002: { en: 'Armor: more durable against physical damage.', sr: 'Armor: izdržljiviji protiv fizičke štete.' },
  5003: { en: 'Magic resist: more durable against magic damage.', sr: 'Magic resist: izdržljiviji protiv magične štete.' },
};

export interface RuneUsage {
  /** Share of the sampled pages (by games) that run this rune, 0-1. */
  share: number;
  /** Win rate of those games, 0-1 (null without games). */
  winRate: number | null;
}

/** Per rune id (and per shard row: key `${row}:${id}`): how often the champion's real pages use it. */
export function runeUsage(stats: BuildStats | null): Map<string, RuneUsage> {
  const out = new Map<string, RuneUsage>();
  if (!stats?.runes.length) return out;
  const total = stats.runes.reduce((n, r) => n + r.games, 0);
  if (!total) return out;
  const acc = new Map<string, { games: number; wins: number }>();
  const add = (k: string, games: number, wins: number) => {
    const a = acc.get(k) ?? { games: 0, wins: 0 };
    a.games += games;
    a.wins += wins;
    acc.set(k, a);
  };
  for (const r of stats.runes) {
    r.perks.slice(0, 6).forEach((id) => add(String(id), r.games, r.wins));
    r.perks.slice(6, 9).forEach((id, row) => add(`${row}:${id}`, r.games, r.wins));
    add(`tree:${r.primary_style}`, r.games, r.wins);
    add(`sub:${r.sub_style}`, r.games, r.wins);
  }
  for (const [k, a] of acc) out.set(k, { share: a.games / total, winRate: a.games ? a.wins / a.games : null });
  return out;
}

/**
 * One short "why this rune page" line for the champion you hover or pick: what the enemy team is
 * (burst / poke / tanks / healing / CC / AP or AD heavy) and, when the page was adapted to it, how.
 * Built only from the draft analysis and the build's own note, so it never claims what isn't there.
 */
export function pageReason(
  enemy: EnemyTraits | null | undefined,
  laneName: string | null | undefined,
  note: string | null | undefined,
): Text {
  const en: string[] = [];
  const sr: string[] = [];
  const add = (e: string, s: string) => {
    en.push(e);
    sr.push(s);
  };
  if (enemy) {
    if (enemy.burstCount >= 2) add(`burst (${enemy.burstCount})`, `burst (${enemy.burstCount})`);
    if (enemy.poke) add('poke', 'poke');
    if (enemy.tankCount >= 2) add(`tanks (${enemy.tankCount})`, `tankove (${enemy.tankCount})`);
    if (enemy.healCount >= 2) add(`healing (${enemy.healCount})`, `heal (${enemy.healCount})`);
    if (enemy.ccCount >= 3) add('heavy CC', 'puno CC-a');
    if (enemy.dive) add('dive', 'dive');
    if (enemy.apHeavy) add('mostly AP damage', 'uglavnom AP štetu');
    else if (enemy.adHeavy) add('mostly AD damage', 'uglavnom AD štetu');
  }
  const adapted = note && note.startsWith('Auto-adjusted: ') ? note.slice('Auto-adjusted: '.length) : null;
  const vs = laneName ? ` (lane: ${laneName})` : '';
  const vsSr = laneName ? ` (lajna: ${laneName})` : '';
  const head = en.length
    ? { en: `Enemy team has ${en.join(', ')}${vs}.`, sr: `Protivnički tim ima ${sr.join(', ')}${vsSr}.` }
    : { en: `No strong enemy threats yet${vs}: the standard page for this champion.`, sr: `Još nema jasnih prijetnji${vsSr}: standardna stranica za ovog šampiona.` };
  return adapted ? { en: `${head.en} Page adapted: ${adapted}.`, sr: `${head.sr} Stranica prilagođena: ${adapted}.` } : head;
}
