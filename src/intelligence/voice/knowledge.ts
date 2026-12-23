import { plainWords } from '../coach/ask.ts';
import type { FactRef } from '../coach/store.ts';
import { text, type Text } from '../lol/model.ts';
import { championMechanics, goldEfficiency, hasKit, isFinished, itemMechanic, runeMechanic } from '../theory/index.ts';
import type { ItemStat, PatchData, SavedSimulation, Slot, Trust } from '../theory/index.ts';
import { STRATEGIES, copiesOf, costToLevel, facts as teamFacts, type Composition, type SetRules, type StrategyKind, type TftSet } from '../tft/index.ts';
import { describe, isSure, untested, warningText, type VisionReport } from '../vision/index.ts';

/**
 * Answers that do not come from the player's matches: game data of the patch, the rules of TFT, saved
 * simulations and finished recordings. Each number is read from data in the app. What the app does not know
 * is said, never filled in.
 */
export const TOPICS = ['champion_mechanics', 'item_comparison', 'rune_comparison', 'simulation_results', 'tft_compositions', 'tft_economy_theory', 'replay_analysis'] as const;
export type Topic = (typeof TOPICS)[number];
export interface Known {
  topic: Topic; status: 'ok' | 'not_enough_data';
  /** Said and shown. */
  lines: Text[];
  /** Only shown: game texts in English, and lists that are tiring to listen to. */
  shown: Text[];
  facts: FactRef[];
}
export interface AbilityInfo { slot: 'P' | Slot; name: string; /** Seconds by rank; empty = none or not known. */ cooldown: number[] }
/** Loaded only when a question needs it. null = could not be loaded. */
export interface KnowledgeSource {
  patch: () => Promise<PatchData | null>;
  /** Ability names and cooldowns of any champion, by its key in the patch data. */
  abilities: (champion: string) => Promise<{ patch: string; list: AbilityInfo[] } | null>;
  saved: () => Promise<SavedSimulation[] | null>;
  tft: () => Promise<{ set: TftSet; rules: SetRules; comps: Composition[] } | null>;
  recording: () => Promise<{ name: string; report: VisionReport } | 'none' | 'not_analysed' | null>;
}

// ------------------------------------------------------------------ names in a sentence

const near = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
};
/** The same word, with a Serbian ending ("Nocturna", "Krakenom") or one misheard letter in a long word. */
const same = (said: string, name: string): boolean => {
  if (said === name) return true;
  if (name.length < 4) return false;
  const stem = name.replace(/[aeiou]$/, '');
  return (said.startsWith(stem) && said.length - stem.length <= 3) || (name.length >= 6 && near(said, name));
};
export interface Named { id: string; name: string; also?: string[] }
/** Which of the names are in the sentence, in the order they were said. A longer name wins over a part of it. */
export function namesIn(sentence: string, all: Named[], short = false): Named[] {
  const said = plainWords(sentence).split(' '), taken = new Set<number>(), hits: { at: number; n: Named }[] = [];
  const first = new Map<string, number>();
  if (short) for (const n of all) { const w = plainWords(n.name).split(' ')[0]!; first.set(w, (first.get(w) ?? 0) + 1); }
  const keys = all.flatMap((n) => {
    const full = plainWords(n.name.replace(/['’]/g, '')), w = full.split(' ');
    // "Kraken" is enough when no other name starts with it.
    return [full, ...(n.also ?? []).map(plainWords), ...(short && w.length > 1 && w[0]!.length >= 5 && first.get(plainWords(n.name).split(' ')[0]!) === 1 ? [w[0]!] : [])].map((k) => ({ n, words: k.split(' ') }));
  }).sort((a, b) => b.words.join('').length - a.words.join('').length);
  for (const { n, words } of keys) {
    // "Vi" is also a Serbian word, and "Ty" could be anything: short names count only as written with a capital, inside the sentence.
    if (words.length === 1 && words[0]!.length < 4 && !(n.also ?? []).some((a) => plainWords(a) === words[0]) && !new RegExp(`\\S\\s+${n.name}\\b`).test(sentence)) continue;
    for (let i = 0; i + words.length <= said.length; i++) {
      if (words.some((w, k) => taken.has(i + k) || !same(said[i + k]!, w))) continue;
      words.forEach((_, k) => taken.add(i + k));
      if (!hits.some((h) => h.n.id === n.id)) hits.push({ at: i, n });
    }
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.n);
}
const ITEM_ALSO: Record<string, string[]> = {
  3153: ['botrk', 'bork', 'blade of ruined king', 'ruined king'], 3031: ['ie'], 3036: ['ldr', 'dominiks', 'lord dominik'], 6672: ['kraken'], 3078: ['triforce', 'tri force'], 3157: ['zhonyas', 'zhonya'],
  3089: ['deathcap', 'rabadons'], 3026: ['ga'], 3071: ['cleaver', 'bc'], 3142: ['ghostblade', 'youmuus'], 3074: ['hydra'], 3072: ['bt', 'bloodthirster'], 3053: ['steraks'], 3068: ['sunfire'],
};
const RUNE_ALSO: Record<string, string[]> = { 8005: ['pta'], 8010: ['konkeror'], 8437: ['grasp'], 8021: ['fleet'], 9923: ['hob'], 8128: ['dh'], 8008: ['lethal tempo', 'letal tempo'] };

// ------------------------------------------------------------------ answers

class Out {
  lines: Text[] = []; shown: Text[] = []; facts: FactRef[] = [];
  private add(t: Text): void { this.facts.push({ id: `f${this.facts.length + 1}`, text: t, matchId: null, tMs: null, round: null }); }
  say(t: Text): void { this.lines.push(t); this.add(t); }
  show(t: Text): void { this.shown.push(t); this.add(t); }
  /** Said, but it is not a fact about the game. */
  note(t: Text): void { this.lines.push(t); }
  done(topic: Topic, status: Known['status'] = 'ok'): Known { return { topic, status, lines: this.lines, shown: this.shown.slice(0, 20), facts: this.facts.slice(0, 24) }; }
}
const no = (topic: Topic, t: Text): Known => ({ topic, status: 'not_enough_data', lines: [t], shown: [], facts: [] });
const num = (n: number, d = 0): string => String(Number(n.toFixed(d)));
const both = (l: Text[], sep = ', '): Text => text(l.map((x) => x.en).join(sep), l.map((x) => x.sr).join(sep));

const STAT: Record<ItemStat, [Text, boolean]> = {
  ad: [text('attack damage', 'attack damage'), false], ap: [text('ability power', 'ability power'), false], as: [text('attack speed', 'brzine napada'), true], hp: [text('health', 'healtha'), false],
  armor: [text('armor', 'armora'), false], mr: [text('magic resist', 'magic resista'), false], critChance: [text('critical strike chance', 'šanse za kritični udarac'), true], critDamage: [text('critical strike damage', 'štete kritičnog udarca'), true],
  haste: [text('ability haste', 'ability hastea'), false], lifesteal: [text('life steal', 'life steala'), true], omnivamp: [text('omnivamp', 'omnivampa'), true], lethality: [text('lethality', 'lethalityja'), false],
  armorPen: [text('armor penetration', 'probijanja armora'), true], magicPenFlat: [text('magic penetration', 'magijskog probijanja'), false], magicPen: [text('magic penetration', 'magijskog probijanja'), true], mana: [text('mana', 'mane'), false],
  hpRegen: [text('base health regeneration', 'osnovne regeneracije healtha'), true], manaRegen: [text('base mana regeneration', 'osnovne regeneracije mane'), true], ms: [text('movement speed', 'brzine kretanja'), false], msPct: [text('movement speed', 'brzine kretanja'), true],
  tenacity: [text('tenacity', 'tenacityja'), true], healPower: [text('heal and shield power', 'jačine liječenja i štitova'), true], slowResist: [text('slow resist', 'otpornosti na usporenje'), true],
};
const stats = (s: Partial<Record<ItemStat, number>>): Text => both((Object.entries(s) as [ItemStat, number][]).map(([k, v]) => {
  const [t, pct] = STAT[k], n = pct ? `${num(v * 100, 1)}%` : num(v, 1);
  return text(`${n} ${t.en}`, `${n} ${t.sr}`);
}));
const TRUST: Record<Trust, Text> = {
  verified: text('Its effect is in the Build Lab.', 'Efekat je uračunat u Build laboratoriji.'),
  assumed: text('Its effect is in the Build Lab with an assumption.', 'Efekat je u Build laboratoriji uračunat uz pretpostavku.'),
  unsupported: text('Its effect is not simulated in the Build Lab.', 'Efekat se ne simulira u Build laboratoriji.'),
};

function items(p: PatchData, ids: string[]): Known {
  const o = new Out();
  for (const id of ids.slice(0, 3)) {
    const it = p.items[id]!, s = stats(it.stats), g = goldEfficiency(p, [Number(id)]);
    o.say(text(`${it.name} costs ${it.total} gold and gives ${s.en || 'no plain stats'}.`, `${it.name} košta ${it.total} golda i daje: ${s.sr || 'nema običnih statova'}.`));
    if (g.statGold > 0 && !g.unpriced.length) o.show(text(`${it.name}: its stats alone would cost ${num(g.statGold)} gold as basic items, which is ${num(g.ratio * 100)}% of its price. The effect is not in this number.`, `${it.name}: njegovi statovi bi kroz osnovne iteme koštali ${num(g.statGold)} golda, što je ${num(g.ratio * 100)}% cijene. Efekat nije u tom broju.`));
    if (it.text) o.show(text(`${it.name}, game text: ${it.text}`, `${it.name}, tekst iz igre (engleski): ${it.text}`));
    const m = itemMechanic(p, Number(id));
    if (it.text) o.show(text(`${it.name}: ${m.trust !== 'verified' && m.note ? m.note.en : TRUST[m.trust].en}`, `${it.name}: ${m.trust !== 'verified' && m.note ? m.note.sr : TRUST[m.trust].sr}`));
  }
  if (ids.length > 1) {
    const [a, b] = [p.items[ids[0]!]!, p.items[ids[1]!]!], d = a.total - b.total;
    if (d) o.say(text(`${(d > 0 ? a : b).name} costs ${Math.abs(d)} gold more.`, `${(d > 0 ? a : b).name} je skuplji za ${Math.abs(d)} golda.`));
    o.note(text('Which one does more depends on your champion, the rest of the build and the enemy. Put both into the Build Lab to see it in numbers.', 'Koji daje više zavisi od šampiona, ostatka builda i protivnika. Stavi oba u Build laboratoriju da vidiš brojke.'));
  }
  o.show(text(`Item data: patch ${p.patch}.`, `Podaci o itemima: patch ${p.patch}.`));
  return o.done('item_comparison');
}
function runes(p: PatchData, ids: string[]): Known {
  const o = new Out();
  const styleOf = (id: number) => p.styles.find((s) => s.keystones.includes(id) || s.rows.flat().includes(id));
  for (const id of ids.slice(0, 3)) {
    const r = p.runes[id]!, s = styleOf(Number(id)), key = s?.keystones.includes(Number(id));
    if (s) o.say(text(`${r.name} is a ${key ? 'keystone' : 'smaller rune'} of ${s.name}.`, `${r.name} je ${key ? 'glavna runa' : 'manja runa'} iz stabla ${s.name}.`));
    if (r.text) o.show(text(`${r.name}, game text: ${r.text}`, `${r.name}, tekst iz igre (engleski): ${r.text}`));
    const m = runeMechanic(p, Number(id));
    o.show(text(`${r.name}: ${m.trust !== 'verified' && m.note ? m.note.en : TRUST[m.trust].en}`, `${r.name}: ${m.trust !== 'verified' && m.note ? m.note.sr : TRUST[m.trust].sr}`));
  }
  if (ids.length > 1) {
    const [a, b] = [styleOf(Number(ids[0])), styleOf(Number(ids[1]))], keys = ids.slice(0, 2).every((i) => styleOf(Number(i))?.keystones.includes(Number(i)));
    if (keys) o.say(text('You can take only one keystone, so this is a choice between the two.', 'Možeš uzeti samo jednu glavnu runu, pa biraš između njih.'));
    else if (a && b && a.id !== b.id) o.say(text('They are in different trees, so you can take both when one tree is your second.', 'Nalaze se u različitim stablima, pa možeš uzeti obje kad ti je jedno stablo drugo.'));
    o.note(text('What each does is written below. The Build Lab compares them on your champion and against a chosen enemy.', 'Šta svaka radi piše ispod. Build laboratorija ih poredi na tvom šampionu i protiv izabranog protivnika.'));
  } else o.note(text('What it does is written below.', 'Šta radi piše ispod.'));
  o.show(text(`Rune data: patch ${p.patch}.`, `Podaci o runama: patch ${p.patch}.`));
  return o.done('rune_comparison');
}

const SLOT: [AbilityInfo['slot'], RegExp][] = [['P', /\b(passive|pasiv\w*)\b/], ['R', /\b(r|ult|ultimate|ulti|ultimejt\w*|ultimativ\w*)\b/], ['Q', /\b(q|kju)\b/], ['W', /\b(w|dablju|duplo ve)\b/], ['E', /\be\b/]];
async function champion(k: KnowledgeSource, p: PatchData, id: string, q: string): Promise<Known> {
  const c = p.champions[id]!, kit = hasKit(id) ? p.kits[id] : undefined, o = new Out(), net = await k.abilities(id).catch(() => null);
  const list: AbilityInfo[] | null = net?.list ?? (kit ? [{ slot: 'P' as const, name: kit.passive.name, cooldown: [] }, ...(Object.entries(kit.slots) as [Slot, (typeof kit.slots)[Slot]][]).map(([slot, s]) => ({ slot, name: s.name, cooldown: s.spell ? (kit.spells[s.spell]?.cd ?? []).slice(1, s.maxRank + 1) : [] }))] : null);
  const wanted = SLOT.filter(([, r]) => r.test(plainWords(q))).map(([s]) => s);
  // "e" is also a word of its own in both languages, so it counts only next to another sign that an ability is meant.
  const slots = wanted.length ? wanted : (['P', 'Q', 'W', 'E', 'R'] as const);
  for (const a of list?.filter((x) => slots.includes(x.slot)) ?? []) {
    const cd = a.cooldown.filter((x) => x > 0), flat = new Set(cd).size === 1 ? [cd[0]!] : cd;
    const name = a.slot === 'P' ? text(`Passive, ${a.name}`, `Pasivna, ${a.name}`) : text(`${a.slot}, ${a.name}`, `${a.slot}, ${a.name}`);
    const t = a.slot === 'P' || !cd.length ? text(`${name.en}.`, `${name.sr}.`) : text(`${name.en}: cooldown ${flat.map((x) => num(x, 2)).join(', ')} seconds${flat.length > 1 ? ' by rank' : ''}, before ability haste.`, `${name.sr}: cooldown ${flat.map((x) => num(x, 2)).join(', ')} sekundi${flat.length > 1 ? ' po nivou sposobnosti' : ''}, bez ability hastea.`);
    if (wanted.length) o.say(t); else o.show(t);
  }
  if (wanted.length && list) o.note(text('The app has the name and the cooldown of each ability, not its full description.', 'Aplikacija ima ime i cooldown svake sposobnosti, ali ne i njen puni opis.'));
  if (!wanted.length) {
    o.say(text(`${c.name} has ${num(c.hp)} health and ${num(c.ad)} attack damage at level 1, and gains ${num(c.hpG)} health and ${num(c.adG, 1)} attack damage per level. Attack range is ${num(c.range)}.`, `${c.name} na nivou 1 ima ${num(c.hp)} healtha i ${num(c.ad)} attack damagea, a po nivou dobija ${num(c.hpG)} healtha i ${num(c.adG, 1)} attack damagea. Domet napada je ${num(c.range)}.`));
    if (list) o.note(text('The abilities are listed below. Ask about one of them for more.', 'Sposobnosti su navedene ispod. Pitaj za jednu od njih za više.'));
  }
  if (!list) o.note(text(`The abilities of ${c.name} could not be loaded.`, `Sposobnosti šampiona ${c.name} nisu mogle da se učitaju.`));
  for (const m of championMechanics(p, id)) {
    const part = m.id.split(':')[2] ?? '';
    if (m.note?.en && (!wanted.length || wanted.some((s) => part.toUpperCase().startsWith(s)))) o.show(text(`In the Build Lab, ${part}: ${m.note.en}`, `U Build laboratoriji, ${part}: ${m.note.sr}`));
  }
  if (!kit) o.show(text(`${c.name} is not simulated in the Build Lab yet.`, `${c.name} se još ne simulira u Build laboratoriji.`));
  o.show(text(`Champion data: patch ${net?.patch ?? p.patch}.`, `Podaci o šampionu: patch ${net?.patch ?? p.patch}.`));
  return o.done('champion_mechanics', list || !wanted.length ? 'ok' : 'not_enough_data');
}

const key = (s: SavedSimulation['scenario']): string => JSON.stringify({ ...s, attacker: { champion: s.attacker.champion, level: s.attacker.level } });
/** Two saved results: numbers are set side by side only when the enemy, the fight and the patch are the same. */
export function compareSaved(list: SavedSimulation[], question = ''): Known {
  const named = namesIn(question, list.map((x) => ({ id: x.id, name: x.name }))).map((n) => list.find((x) => x.id === n.id)!);
  const pick = (named.length >= 2 ? named : [...named, ...list.filter((x) => !named.includes(x))]).slice(0, 2);
  if (!pick.length) return no('simulation_results', text('You have no saved simulations. Save one in the Build Lab first.', 'Nemaš sačuvanih simulacija. Prvo sačuvaj neku u Build laboratoriji.'));
  const o = new Out();
  for (const x of pick) {
    const n = x.numbers, ttk = n.ttk === null ? text('the enemy does not die in the simulated time', 'protivnik ne umire u simuliranom vremenu') : text(`the enemy dies after ${num(n.ttk, 2)} seconds`, `protivnik umire poslije ${num(n.ttk, 2)} sekundi`);
    o.say(text(`${x.name}: ${num(n.dps)} damage per second, ${num(n.burst)} burst, ${ttk.en}, cost ${num(n.cost)} gold.`, `${x.name}: ${num(n.dps)} štete u sekundi, ${num(n.burst)} burst, ${ttk.sr}, cijena ${num(n.cost)} golda.`));
    o.show(text(`${x.name}: effective health ${num(n.ehpPhysical)} against physical and ${num(n.ehpMagic)} against magic damage, patch ${x.patch}.`, `${x.name}: efektivni health ${num(n.ehpPhysical)} protiv fizičke i ${num(n.ehpMagic)} protiv magijske štete, patch ${x.patch}.`));
  }
  const [a, b] = pick;
  if (a && b) {
    if (a.patch !== b.patch || key(a.scenario) !== key(b.scenario) || a.engine !== b.engine) o.say(text('They were simulated against different enemies, settings or patches, so these numbers do not say which build is better.', 'Simulirani su protiv različitih protivnika, sa različitim podešavanjima ili na različitim patchevima, pa ovi brojevi ne govore koji je build bolji.'));
    else {
      const d = a.numbers.dps - b.numbers.dps, base = Math.min(a.numbers.dps, b.numbers.dps);
      o.say(Math.abs(d) < base * 0.02 ? text('Their damage per second is within 2%, which is no real difference.', 'Šteta u sekundi se razlikuje manje od 2%, što nije stvarna razlika.')
        : text(`${(d > 0 ? a : b).name} does ${num(Math.abs(d))} more damage per second in this scenario${base ? `, which is ${num((Math.abs(d) / base) * 100)}%` : ''}.`, `${(d > 0 ? a : b).name} daje ${num(Math.abs(d))} više štete u sekundi u ovom scenariju${base ? `, što je ${num((Math.abs(d) / base) * 100)}%` : ''}.`));
    }
  } else o.note(text('There is only one saved simulation, so there is nothing to compare it with.', 'Sačuvana je samo jedna simulacija, pa nema sa čim da se poredi.'));
  o.note(text('These are results of the model, not a promise for a real match.', 'Ovo su rezultati modela, a ne obećanje za pravi meč.'));
  return o.done('simulation_results');
}

const PLAN: Record<StrategyKind, Text> = { standard: text('standard levels', 'standardni nivoi'), fast8: text('fast 8', 'brzi nivo 8'), fast9: text('fast 9', 'brzi nivo 9'), slow_roll: text('slow roll', 'slow roll'), reroll: text('reroll', 'reroll'), economy: text('economy', 'ekonomija'), tempo: text('tempo', 'tempo') };
const NO_RATES = text('RiftSense has no win rates for compositions, so it does not say which one is the strongest.', 'RiftSense nema procente pobjeda za kompozicije, pa ne kaže koja je najjača.');
function compositions(t: { set: TftSet; rules: SetRules; comps: Composition[] }, q: string): Known {
  const { set, comps } = t, o = new Out(), trait = namesIn(q, set.data.traits)[0], unit = namesIn(q, set.data.units)[0];
  const hits = comps.filter((c) => (!trait || c.traits.required.includes(trait.id)) && (!unit || c.late.units.some((u) => u.unitId === unit.id)));
  if (!trait && !unit) {
    o.say(text(`Set ${set.set} has ${comps.length} example boards in the Training Lab, built from the trait table.`, `Set ${set.set} ima ${comps.length} primjera tabli u Trening laboratoriji, napravljenih iz tabele traitova.`));
    o.note(NO_RATES); o.note(text('Name a trait or a champion and I will describe its board.', 'Reci trait ili šampiona pa ću opisati tablu.'));
    return o.done('tft_compositions');
  }
  const c = trait ? hits[hits.length - 1] : hits[0];
  if (!c) return no('tft_compositions', text(`There is no example board with ${(trait ?? unit)!.name} in set ${set.set}.`, `Nema primjera table sa ${(trait ?? unit)!.name} u setu ${set.set}.`));
  const names = c.late.units.map((u) => set.unit(u.unitId)?.name ?? u.unitId), f = teamFacts(set, c.late.units.map((u) => u.unitId));
  o.say(text(`${c.name}, ${PLAN[c.playstyle].en}: ${names.join(', ')}.`, `${c.name}, ${PLAN[c.playstyle].sr}: ${names.join(', ')}.`));
  const n = (id: string | null) => (id ? set.unit(id)?.name ?? null : null);
  if (n(c.mainCarry)) o.say(text(`Main damage: ${n(c.mainCarry)}.${n(c.mainTank) ? ` Main front line: ${n(c.mainTank)}.` : ''}`, `Glavna šteta: ${n(c.mainCarry)}.${n(c.mainTank) ? ` Glavna prva linija: ${n(c.mainTank)}.` : ''}`));
  for (const x of [...f.strengths.slice(0, 1), ...f.weaknesses.slice(0, 2)]) o.say(x);
  const early = c.early.units.map((u) => set.unit(u.unitId)?.name ?? u.unitId).join(', ');
  o.show(text(`Early board: ${early}.`, `Rana tabla: ${early}.`));
  o.note(text('This board is an example from the trait table of the set, without win rates.', 'Ova tabla je primjer iz tabele traitova ovog seta, bez procenata pobjeda.'));
  return o.done('tft_compositions');
}

const ASSUMED = text('This number comes from community sources, not from the game files.', 'Ovaj broj je iz izvora zajednice, a ne iz fajlova igre.');
/** Rules of the economy of the current set. */
export function economyTheory(r: SetRules, question: string): Known {
  const q = plainWords(question), o = new Out(), level = Number(/\b(?:level|nivo\w*|lvl)\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:level|nivo\w*)\b/.exec(q)?.slice(1).find(Boolean) ?? NaN), known = level >= 2 && level <= r.maxLevel;
  const step = r.interestStep, max = step * r.maxInterest;
  const interestLine = text(`At the start of each round you get 1 extra gold for every ${step} gold you hold, up to ${r.maxInterest}. Gold above ${max} earns nothing more.`, `Na početku svake runde dobijaš 1 gold više za svakih ${step} golda koje imaš, najviše ${r.maxInterest}. Gold iznad ${max} ne donosi više ništa.`);
  let hit = false;
  const part = (re: RegExp, f: () => void) => { if (re.test(q)) { hit = true; f(); } };
  part(/\b(interest|kamat\w*)\b/, () => o.say(interestLine));
  part(/\b(streaks?|win streak|lo(s|ss|sing) streak|niz\w*|strik\w*)\b/, () => {
    o.say(text(`A streak of wins or losses pays: ${r.streak.value.map((s) => `${s.gold} gold from ${s.from} in a row`).join(', ')}. A single loss or win ends it.`, `Niz pobjeda ili poraza donosi: ${r.streak.value.map((s) => `${s.gold} golda od ${s.from} zaredom`).join(', ')}. Jedan suprotan rezultat ga prekida.`));
    if (r.streak.trust === 'assumed') o.note(r.streak.note ?? ASSUMED);
  });
  part(/\b(odds|chances?|sans\w*|procen\w*)\b/, () => {
    if (!known) return o.note(text(`Say a level, for example the odds at level 8.`, `Reci nivo, na primjer šanse na nivou 8.`));
    const row = r.odds.value[level]!;
    o.say(text(`At level ${level}, one shop slot shows: ${row.map((x, i) => `${x}% a ${i + 1}-cost`).join(', ')}.`, `Na nivou ${level} jedno mjesto u shopu daje: ${row.map((x, i) => `${x}% cijena ${i + 1}`).join(', ')}.`));
    if (r.odds.trust === 'assumed') o.note(r.odds.note ?? ASSUMED);
  });
  part(/\b(xp|experience|iskustv\w*|level\w*|lvl|nivo\w*)\b/, () => {
    if (/\b(odds|chances?|sans\w*)\b/.test(q)) return;
    if (!known) return o.say(text(`${r.xpPerBuy} XP cost ${r.xpBuyCost} gold, and every round gives ${r.passiveXp} XP for free.`, `${r.xpPerBuy} XP košta ${r.xpBuyCost} golda, a svaka runda daje ${r.passiveXp} XP besplatno.`));
    const c = costToLevel(r, { level: level - 1, xp: 0 }, level)!;
    o.say(text(`From level ${level - 1} to ${level} you need ${c.xp} XP. Bought from zero, that is ${c.gold} gold. Every round gives ${r.passiveXp} XP for free.`, `Od nivoa ${level - 1} do ${level} treba ${c.xp} XP. Kupljeno od nule, to je ${c.gold} golda. Svaka runda daje ${r.passiveXp} XP besplatno.`));
    if (r.xpToNext.trust === 'assumed') o.note(ASSUMED);
  });
  const plan = ([['fast9', /\bfast (9|nine)\b|\bbrz\w* (9|devet\w*)\b/], ['fast8', /\bfast (8|eight)\b|\bbrz\w* (8|osam|osmic\w*)\b/], ['slow_roll', /\bslow ?roll\w*\b/], ['reroll', /\b(reroll\w*|hyper ?roll\w*)\b/], ['tempo', /\btempo\b/]] as [StrategyKind, RegExp][]).find(([, re]) => re.test(q))?.[0];
  if (plan) {
    hit = true;
    const s = STRATEGIES[plan], roll = s.rolls[s.rolls.length - 1], lv = s.levels.map((x) => text(`level ${x.level} at ${x.at}`, `nivo ${x.level} na ${x.at}`));
    o.say(text(`${PLAN[plan].en}, as a common plan: ${both(lv).en}.${roll ? ` Then you roll from ${roll.from}${roll.keep ? ` and keep ${roll.keep} gold` : ''}.` : ''}`, `${PLAN[plan].sr}, kao uobičajen plan: ${both(lv).sr}.${roll ? ` Zatim roluješ od ${roll.from}${roll.keep ? ` i čuvaš ${roll.keep} golda` : ''}.` : ''}`));
    o.note(text('This is a template to start from, not advice for this patch. You can change it in the Training Lab.', 'Ovo je šablon za početak, a ne savjet za ovaj patch. Možeš ga mijenjati u Trening laboratoriji.'));
  }
  part(/\b(damage|health|hp|stet\w*|lose a round|izgub\w* rund\w*)\b/, () => {
    o.say(text(`A lost round costs a base for its stage plus one for each enemy unit that survives. The bases are ${Object.entries(r.stageDamage.value).slice(1, 7).map(([s, d]) => `${d} in stage ${s}`).join(', ')}.`, `Izgubljena runda košta osnovu za taj stage plus jedan za svaku preživjelu jedinicu protivnika. Osnove su: ${Object.entries(r.stageDamage.value).slice(1, 7).map(([s, d]) => `${d} u stageu ${s}`).join(', ')}.`));
    if (r.stageDamage.trust === 'assumed') o.note(ASSUMED);
  });
  part(/\b(three star|3 star|two star|2 star|copies|kopij\w*|tri zvjezdic\w*|3 zvjezdic\w*)\b/, () => o.say(text(`A two-star champion takes ${copiesOf(2)} copies and a three-star one takes ${copiesOf(3)}.`, `Za dvije zvjezdice trebaju ${copiesOf(2)} kopije, a za tri zvjezdice ${copiesOf(3)}.`)));
  if (!hit) {
    o.say(text(`Every round pays ${r.baseIncome} gold, 1 more for a win against a player, interest, and a streak bonus.`, `Svaka runda donosi ${r.baseIncome} golda, još 1 za pobjedu protiv igrača, kamatu i bonus za niz.`)); o.say(interestLine);
    o.say(text(`Rolling costs ${r.rerollCost} gold and ${r.xpPerBuy} XP cost ${r.xpBuyCost} gold.`, `Rolovanje košta ${r.rerollCost} golda, a ${r.xpPerBuy} XP košta ${r.xpBuyCost} golda.`));
  }
  o.show(text(`Rules of set ${r.set}, ${r.patch}.`, `Pravila seta ${r.set}, ${r.patch}.`));
  return o.done('tft_economy_theory');
}

function recording(r: { name: string; report: VisionReport }): Known {
  const { report } = r, o = new Out(), sure = report.events.filter(isSure), count = (k: string) => sure.filter((e) => e.kind === k).length;
  const n = (k: string, en: string, sr: string) => { const c = count(k); return c ? [text(`${en}: ${c}`, `${sr}: ${c}`)] : []; };
  const sums = report.game === 'lol' ? [...n('kill', 'kills', 'ubistva'), ...n('death', 'deaths', 'smrti'), ...n('purchase', 'shop visits', 'kupovine'), ...n('recall', 'returns to base', 'povratci u bazu')]
    : [...n('health_loss', 'lost rounds with a health loss', 'izgubljene runde sa gubitkom healtha'), ...n('level_up', 'level ups', 'novi nivoi'), ...n('board_change', 'board changes', 'promjene table')];
  if (!sure.length) return no('replay_analysis', text('The analysis of your newest recording has no event it is sure about.', 'Analiza tvog najnovijeg snimka nema događaja u koji je sigurna.'));
  o.say(text(`Your newest recording, ${r.name}. Read from the picture: ${both(sums).en || `${sure.length} events`}.`, `Tvoj najnoviji snimak, ${r.name}. Pročitano sa slike: ${both(sums).sr || `događaja: ${sure.length}`}.`));
  const min = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const heavy = sure.filter((e) => ['death', 'elimination', 'health_loss', 'health_drop', 'fight'].includes(e.kind)).slice(0, 12);
  for (const e of heavy) { const d = describe(e), at = e.stage ?? (e.game_clock !== null ? min(e.game_clock) : null); o.show(text(`${at ? `${at}, ` : ''}video ${min(e.t)}: ${d.en}`, `${at ? `${at}, ` : ''}video ${min(e.t)}: ${d.sr}`)); }
  if (heavy.length) o.note(text('The moments are listed below. Open Video Review to watch them.', 'Trenuci su navedeni ispod. Otvori Pregled snimka da ih pogledaš.'));
  if (untested(report)) o.note(text('Reading of this game was checked only on drawn pictures so far, so treat it as probable.', 'Čitanje ove igre je do sada provjereno samo na nacrtanim slikama, pa ga uzmi kao vjerovatno.'));
  for (const w of report.warnings.slice(0, 3)) o.show(warningText(w));
  return o.done('replay_analysis');
}

// ------------------------------------------------------------------ which of them a question is about

const ABOUT_ABILITY = /\b(abilit\w*|passive|cooldowns?|mechanics?|ult|ultimate|ulti|spells?|how does|what does|base stats?|stats|explain|sposobnost\w*|pasiv\w*|kuldaun\w*|mehanik\w*|kako radi|sta radi|objasni|osnovn\w* stat\w*|[qwr])\b/;
/** "Why did I lose..." and "do I..." are about the player's matches, not about the game. */
const OWN = /\b(why did i|do i|did i|am i|have i|my (last|recent|previous|matches|games)|zasto sam|jesam li|da li sam|moj\w* (mec\w*|igr\w*|partij\w*)|u mojim)\b/;
const pairs = (x: Record<string, { name: string }>, also: Record<string, string[]> = {}): Named[] => Object.entries(x).map(([id, v]) => ({ id, name: v.name, also: also[id] }));

/** null = not a question of this kind; the coach then looks into the player's matches. */
export async function knowledge(question: string, k: KnowledgeSource, game: 'lol' | 'tft'): Promise<Known | null> {
  const q = plainWords(question), broken = text('The game data could not be loaded.', 'Podaci igre nisu mogli da se učitaju.');
  const gone = (topic: Topic) => no(topic, broken);
  if (/\b(recording|video|replay|vod|snim(ak|ka|ku|kom|ci|ke))\b/.test(q)) {
    const r = await k.recording().catch(() => null);
    return r === null ? no('replay_analysis', text('The recording could not be read.', 'Snimak nije mogao da se pročita.')) : r === 'none' ? no('replay_analysis', text('There is no recording yet. Add one in Video Review.', 'Još nema snimaka. Dodaj snimak u Pregledu snimka.'))
      : r === 'not_analysed' ? no('replay_analysis', text('Your newest recording is not analysed yet. Start the analysis in Video Review.', 'Tvoj najnoviji snimak još nije analiziran. Pokreni analizu u Pregledu snimka.')) : recording(r);
  }
  if (OWN.test(q)) return null;
  if (/\b(simulat\w*|simulacij\w*|(saved|sacuvan\w*) (build\w*|bild\w*))\b/.test(q)) {
    const l = await k.saved().catch(() => null);
    return l ? compareSaved(l, question) : no('simulation_results', text('The saved simulations could not be read.', 'Sačuvane simulacije nisu mogle da se pročitaju.'));
  }
  const tft = game === 'tft' || /\b(tft|teamfight)\b/.test(q);
  if (tft) {
    if (/\b(interest|kamat\w*|streaks?|strik\w*|xp|experience|slow ?roll\w*|hyper ?roll\w*|fast (8|9|eight|nine)|shop odds|odds|sans[ea]\w*)\b/.test(q) || (/\b(how|what|explain|kako|sta|koliko|objasni)\b/.test(q) && /\b(level \d+|nivo\w* \d+|gold per round|economy work|ekonomija (radi|funkcion\w*)|(radi|funkcion\w*) ekonomija|stage damage)\b/.test(q))) {
      const t = await k.tft().catch(() => null);
      return t ? economyTheory(t.rules, question) : gone('tft_economy_theory');
    }
    if (/\b(comps?|compositions?|boards?|teams?|kompozicij\w*|tabl\w*|tim\w*)\b/.test(q) && !/\b(suits?|my|odgovara|moj\w*)\b/.test(q)) {
      const t = await k.tft().catch(() => null);
      return t ? compositions(t, question) : gone('tft_compositions');
    }
    return null;
  }
  const p = await k.patch().catch(() => null);
  if (!p) return null;
  const rune = namesIn(question, pairs(p.runes, RUNE_ALSO)).map((x) => x.id), asked = /\b(items?|item\w*|better|or|vs|versus|compare|difference|what does|how much|cost|bolj\w*|ili|uporedi\w*|razlik\w*|sta daje|sta radi|kosta)\b/.test(q);
  const item = namesIn(question, pairs(Object.fromEntries(Object.entries(p.items).filter(([id]) => isFinished(p, Number(id)) || p.items[id]!.total >= 300)), ITEM_ALSO), asked).map((x) => x.id);
  if (item.length && asked && item.length >= rune.length) return items(p, item);
  if (rune.length) return runes(p, rune);
  if (item.length) return items(p, item);
  const champ = ABOUT_ABILITY.test(q) ? namesIn(question, pairs(p.champions))[0] : undefined;
  return champ ? champion(k, p, champ.id, question) : null;
}
