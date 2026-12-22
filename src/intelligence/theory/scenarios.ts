import { evaluate, ranksAt, SKILL_ORDER, type Evaluation } from './evaluate.ts';
import { ITEMS } from './items.ts';
import { buildCost, buildProblems, runeProblems, type Problem } from './legality.ts';
import { optimize, SQUISHY, TANK } from './optimize.ts';
import { itemMechanic } from './coverage.ts';
import { DEFAULT_PROGRESS, text, type Loadout, type Mechanic, type PatchData, type RunePage, type Scenario, type Text } from './types.ts';

/** Rune page of the Nocturne scenario: Lethal Tempo is given, the rest is a legal, common filling and can be changed. */
export const NOCTURNE_RUNES: RunePage = { primary: 8000, keystone: 8008, minors: [9111, 9104, 8299], secondary: 8100, secondaryMinors: [8143, 8106], shards: [5005, 5008, 5001] };
/** Kraken Slayer, Blade of the Ruined King, Navori Flickerblade, Lord Dominik's Regards. */
export const NOCTURNE_PREFERRED = [6672, 3153, 6675, 3036];

export function newLoadout(champion: string, level = 16, o: Partial<Loadout> = {}): Loadout {
  return { champion, level, ranks: ranksAt(level, SKILL_ORDER[champion]), items: [], runes: null, progress: { ...DEFAULT_PROGRESS }, ...o };
}
export function nocturneScenario(): Scenario {
  return {
    attacker: newLoadout('Nocturne', 16, { items: [...NOCTURNE_PREFERRED], runes: NOCTURNE_RUNES }),
    enemy: newLoadout('Volibear', 16, { items: [3078, 3047, 3065] }),
    target: {}, seconds: 10, enemyFights: false, crowdControl: true, uptime: 1, useUltimate: true,
  };
}

export type Style = 'preferred' | 'bruiser' | 'crit' | 'onhit' | 'damage' | 'free';
const STYLE_NAME: Record<Style, Text> = {
  preferred: text('Your build', 'Tvoj build'), bruiser: text('Bruiser', 'Bruiser'), crit: text('Critical strike', 'Kritični udarci'),
  onhit: text('On-hit', 'On-hit'), damage: text('Damage and lethality', 'Šteta i lethality'), free: text('Best found without a style', 'Najbolji bez zadatog stila'),
};
const ON_HIT = new Set([3153, 6672, 3091, 3124, 3302, 3115, 3078, 3748]);
/** What belongs to a style, read from the item's stats on this patch. */
export function fitsStyle(patch: PatchData, id: number, style: Style): boolean {
  const s = patch.items[id]?.stats;
  if (!s) return false;
  if (style === 'bruiser') return (s.hp ?? 0) >= 250 && (s.ad ?? 0) > 0;
  if (style === 'crit') return (s.critChance ?? 0) > 0 || (s.critDamage ?? 0) > 0 || id === 3032;
  if (style === 'onhit') return ON_HIT.has(id) && !!ITEMS[id]?.make;
  if (style === 'damage') return (s.ad ?? 0) >= 45 && !(s.hp ?? 0) && !(s.critChance ?? 0);
  return true;
}
export interface Matchup { id: 'bruiser' | 'tank' | 'squishy' | 'duel'; name: Text }
export const MATCHUPS: Matchup[] = [
  { id: 'bruiser', name: text('Enemy as set, standing still', 'Protivnik kako je podešen, stoji') },
  { id: 'tank', name: text('Tank: 4500 health, 200 armor', 'Tenk: 4500 healtha, 200 armora') },
  { id: 'squishy', name: text('Low health: 2200 health, 70 armor', 'Malo healtha: 2200 healtha, 70 armora') },
  { id: 'duel', name: text('Enemy as set, fighting back', 'Protivnik kako je podešen, uzvraća') },
];
export const inMatchup = (s: Scenario, m: Matchup['id']): Scenario =>
  m === 'tank' ? { ...s, target: TANK, enemyFights: false } : m === 'squishy' ? { ...s, target: SQUISHY, enemyFights: false } : { ...s, enemyFights: m === 'duel' };

export interface StyleRow { style: Style; name: Text; items: number[]; cost: number; results: Record<Matchup['id'], Evaluation> }
export interface StyleComparison {
  patch: string;
  /** Anything illegal stops the comparison before a number is worked out. */
  problems: Problem[];
  mechanics: Mechanic[];
  rows: StyleRow[];
  /** Style with the best number per matchup. */
  winners: Record<Matchup['id'], Style>;
}
/**
 * Checks the given build, then puts it next to the best legal build of every style with the same number of
 * items for the same gold or less. The alternatives are searched, not chosen by hand.
 */
export async function compareStyles(patch: PatchData, s: Scenario, o: { cancelled?: () => boolean } = {}): Promise<StyleComparison> {
  const mine = s.attacker.items;
  const problems = [...buildProblems(patch, mine, s.attacker.champion), ...(s.attacker.runes ? runeProblems(patch, s.attacker.runes) : [])];
  const mechanics = mine.map((i) => itemMechanic(patch, i));
  const empty = { bruiser: 'preferred', tank: 'preferred', squishy: 'preferred', duel: 'preferred' } as StyleComparison['winners'];
  if (problems.length) return { patch: patch.patch, problems, mechanics, rows: [], winners: empty };
  const builds: { style: Style; items: number[] }[] = [{ style: 'preferred', items: mine }];
  for (const style of ['bruiser', 'crit', 'onhit', 'damage', 'free'] as const) {
    if (o.cancelled?.()) break;
    const r = await optimize(patch, { scenario: s, objective: 'balanced', slots: mine.length, goldBudget: buildCost(patch, mine), onlyItems: (id) => fitsStyle(patch, id, style), cancelled: o.cancelled });
    const best = r.options.find((x) => x.items.length === mine.length) ?? r.options[0];
    if (best) builds.push({ style, items: best.items });
  }
  const rows = builds.map(({ style, items }): StyleRow => ({
    style, name: STYLE_NAME[style], items, cost: buildCost(patch, items),
    results: Object.fromEntries(MATCHUPS.map((m) => [m.id, evaluate(patch, { ...inMatchup(s, m.id), attacker: { ...s.attacker, items } })])) as StyleRow['results'],
  }));
  const winners = { ...empty };
  for (const m of MATCHUPS) winners[m.id] = rows.reduce((a, b) => (scoreIn(b, m.id) > scoreIn(a, m.id) ? b : a)).style;
  return { patch: patch.patch, problems, mechanics, rows, winners };
}
/** Standing target: damage per second. Duel: own health left minus the enemy's, as shares. */
export function scoreIn(r: StyleRow, m: Matchup['id']): number {
  const e = r.results[m];
  if (m !== 'duel') return e.dps;
  return e.result.A.hpLeft / e.result.A.hpMax - e.result.B.hpLeft / e.result.B.hpMax;
}
