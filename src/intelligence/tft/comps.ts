import { z } from 'zod';
import { buyCost, STRATEGIES, type StrategyKind } from './economy.ts';
import { newId, type Hex } from './board.ts';
import { roleClass } from './items.ts';
import { activeTraits, type ActiveTrait, type TftSet } from './sets.ts';
import { text, type SetRules, type Text, type UnitData } from './types.ts';

/**
 * Compositions as data. The library is worked out from the trait table of the set, so it says what fits
 * together, not what wins: no win rates, no play rates and no augment statistics are used or shown.
 */
const id = z.string().min(1).max(80), ids = (max: number) => z.array(id).max(max), note = z.array(z.string().max(300)).max(12);
const Slot = z.strictObject({ unitId: id, row: z.number().int().min(0).max(11), col: z.number().int().min(0).max(13) });
const Stage = z.strictObject({ level: z.number().int().min(1).max(12), units: z.array(Slot).max(14) });
export const Composition = z.strictObject({
  id: z.string().min(1).max(60), name: z.string().min(1).max(80), set: z.number().int().min(1).max(99), patch: z.string().max(20),
  origin: z.enum(['trait_table', 'user']), savedAt: z.string().max(40).nullable(),
  playstyle: z.enum(['standard', 'fast8', 'fast9', 'slow_roll', 'reroll', 'economy', 'tempo']),
  core: ids(14), alternatives: z.array(z.strictObject({ instead: id, units: ids(5) })).max(14),
  mainCarry: id.nullable(), secondCarry: id.nullable(), mainTank: id.nullable(), secondTank: id.nullable(),
  traits: z.strictObject({ required: ids(6), optional: ids(12) }),
  items: z.array(z.strictObject({ unitId: id, priority: ids(3), alternatives: ids(6) })).max(14),
  early: Stage, mid: Stage, late: Stage,
  strengths: note, weaknesses: note,
  /** Rated by the user. The library never claims one. */
  difficulty: z.number().int().min(1).max(3).nullable(),
  /** Gold of the final board with the carry and the tank at two stars. */
  boardGold: z.number().int().min(0).max(2000),
  notes: z.string().max(2000),
});
export type Composition = z.infer<typeof Composition>;
type Slotted = z.infer<typeof Slot>;

const dps = (u: UnitData): boolean => { const r = roleClass(u.role); return r ? r !== 'Tank' : (u.range ?? 1) >= 3; };
const tank = (u: UnitData): boolean => { const r = roleClass(u.role); return r ? r === 'Tank' : (u.range ?? 1) <= 1; };

/** Tanks in the front row from the middle out, short range beside them, long range in the last row from the corner. */
export function arrange(units: UnitData[], rules: Pick<SetRules, 'board'>): Slotted[] {
  const { rows, cols } = rules.board, mid = Math.floor(cols / 2);
  const middle = Array.from({ length: cols }, (_, i) => mid + (i % 2 ? 1 : -1) * Math.ceil(i / 2)).filter((c) => c >= 0 && c < cols);
  const order = (l: UnitData[]) => [...l].sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
  const back = order(units.filter((u) => !tank(u) && (u.range ?? 1) >= 3)), front = order(units.filter(tank)), rest = order(units.filter((u) => !front.includes(u) && !back.includes(u)));
  const used = new Set<string>(), out: Slotted[] = [];
  const put = (u: UnitData, hexes: Hex[]) => { const h = hexes.find((x) => !used.has(`${x.row}:${x.col}`)); if (h) { used.add(`${h.row}:${h.col}`); out.push({ unitId: u.id, ...h }); } };
  const row = (r: number, c: number[]) => c.map((col) => ({ row: r, col }));
  const ends = Array.from({ length: cols }, (_, i) => (i % 2 ? cols - 1 - (i - 1) / 2 : i / 2));
  for (const u of front) put(u, [...row(0, middle), ...row(1, middle)]);
  for (const u of rest) put(u, [...row(0, [...middle].reverse()), ...row(1, middle)]);
  for (const u of back) put(u, [...row(rows - 1, ends), ...row(rows - 2, ends)]);
  return out;
}

/** Adds the champions that wake up most traits, one by one. */
function fill(set: TftSet, start: UnitData[], size: number, pool: UnitData[]): UnitData[] {
  const team = [...start], many = new Set(set.data.traits.filter((t) => set.data.units.filter((u) => u.traits.includes(t.id)).length > 1).map((t) => t.id));
  // A trait that only one champion has is always on, so it says nothing about what fits together.
  const value = (t: UnitData[]) => activeTraits(set, t.map((u) => ({ unitId: u.id, items: [] }))).filter((x) => many.has(x.id)).reduce((a, x) => a + x.level * 10 + (x.next ? x.count / x.next : 1), 0);
  while (team.length < size) {
    let best: UnitData | null = null, score = -1;
    const tanks = team.filter(tank).length, ranged = team.filter((u) => !tank(u) && (u.range ?? 1) >= 3).length;
    for (const u of pool) {
      if (team.includes(u)) continue;
      // At least a third of the team stands in front and a quarter in the back.
      const s = value([...team, u]) + (tank(u) && tanks < Math.ceil(size / 3) ? 12 : 0) + (!tank(u) && (u.range ?? 1) >= 3 && ranged < Math.ceil(size / 4) ? 12 : 0) - u.cost * 0.01;
      if (s > score) { best = u; score = s; }
    }
    if (!best) break;
    team.push(best);
  }
  return team;
}
const styleOf = (carryCost: number): StrategyKind => (carryCost <= 2 ? 'reroll' : carryCost === 3 ? 'slow_roll' : carryCost === 4 ? 'fast8' : 'fast9');

/** Facts about a team, for its strengths and weaknesses. Counts only; nothing about how often it wins. */
export function facts(set: TftSet, unitIds: string[]): { strengths: Text[]; weaknesses: Text[]; active: ActiveTrait[] } {
  const units = unitIds.map((x) => set.unit(x)).filter((x): x is UnitData => x !== null), strengths: Text[] = [], weaknesses: Text[] = [];
  const active = activeTraits(set, units.map((u) => ({ unitId: u.id, items: [] })));
  const top = active.filter((t) => t.level > 1);
  if (top.length) strengths.push(text(`Traits above their first level: ${top.length}.`, `Traitova iznad prvog nivoa: ${top.length}.`));
  const front = units.filter(tank).length, back = units.filter((u) => !tank(u) && (u.range ?? 1) >= 3).length;
  if (front >= 3) strengths.push(text(`Champions for the front line: ${front}.`, `Šampiona za prvu liniju: ${front}.`));
  else weaknesses.push(text(`Champions for the front line: only ${front}.`, `Šampiona za prvu liniju: samo ${front}.`));
  if (!back) weaknesses.push(text('Nobody attacks from range.', 'Niko ne napada iz daljine.'));
  const kinds = new Set(units.filter(dps).flatMap((u) => u.ability?.scales.filter((s) => s === 'AD' || s === 'AP') ?? []));
  if (kinds.size === 2) strengths.push(text('Physical and magic damage, so one resist does not stop it.', 'Fizička i magična šteta, pa jedna otpornost nije dovoljna protiv tima.'));
  if (kinds.size === 1) weaknesses.push(text(`The damage dealers scale only with ${[...kinds][0]}.`, `Nosioci štete rastu samo sa ${[...kinds][0]}.`));
  const dear = units.filter((u) => u.cost >= 4).length;
  if (dear >= Math.ceil(units.length / 2)) weaknesses.push(text(`Champions that cost 4 or more: ${dear}, so the board comes late.`, `Šampiona koji koštaju 4 ili više: ${dear}, pa tabla dolazi kasno.`));
  if (units.length && !dear) strengths.push(text('No champion costs more than 3, so the board comes early.', 'Nijedan šampion ne košta više od 3, pa tabla dolazi rano.'));
  const locked = units.filter((u) => u.unlock).length;
  if (locked) weaknesses.push(text(`Champions that must be unlocked first: ${locked}.`, `Šampiona koji se prvo otključavaju: ${locked}.`));
  return { strengths, weaknesses, active };
}

function build(set: TftSet, rules: SetRules, traitId: string, min: number): Composition | null {
  const members = set.data.units.filter((u) => u.traits.includes(traitId)).sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
  const size = Math.max(8, min), pool = set.data.units.filter((u) => u.cost <= 5 && !u.unlock);
  if (members.length < min || min > 9) return null;
  const core = members.slice(0, min);
  const team = fill(set, core, size, pool);
  const carries = team.filter(dps).sort((a, b) => Number(core.includes(b)) - Number(core.includes(a)) || b.cost - a.cost || (b.range ?? 1) - (a.range ?? 1) || a.name.localeCompare(b.name));
  const tanks = team.filter(tank).sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
  const stage = (level: number, maxCost: number) => {
    const have = team.filter((u) => u.cost <= maxCost).sort((a, b) => Number(core.includes(b)) - Number(core.includes(a)) || a.cost - b.cost).slice(0, level);
    return { level, units: arrange(fill(set, have, level, pool.filter((u) => u.cost <= maxCost)), rules) };
  };
  const swap = (u: UnitData) => pool.filter((x) => !team.includes(x) && x.traits.some((t) => u.traits.includes(t)) && tank(x) === tank(u) && Math.abs(x.cost - u.cost) <= 1).slice(0, 3).map((x) => x.id);
  const f = facts(set, team.map((u) => u.id)), key = [carries[0], tanks[0]];
  const items = [carries[0], carries[1], tanks[0]].filter((u): u is UnitData => u !== undefined).map((u) => { const l = u.role ? (set.data.roleItems[u.role] ?? []) : []; return { unitId: u.id, priority: l.slice(0, 3), alternatives: l.slice(3, 7) }; }).filter((x) => x.priority.length);
  const name = set.trait(traitId)!.name;
  return {
    id: `lib-${set.set}-${traitId}-${min}`, name: `${name} ${min}`, set: set.set, patch: set.data.patch, origin: 'trait_table', savedAt: null, playstyle: styleOf(carries[0]?.cost ?? 3),
    core: core.map((u) => u.id), alternatives: team.map((u) => ({ instead: u.id, units: swap(u) })).filter((x) => x.units.length),
    mainCarry: carries[0]?.id ?? null, secondCarry: carries[1]?.id ?? null, mainTank: tanks[0]?.id ?? null, secondTank: tanks[1]?.id ?? null,
    traits: { required: [traitId], optional: f.active.filter((t) => t.level > 0 && t.id !== traitId).map((t) => t.id).slice(0, 12) },
    items, early: stage(4, 2), mid: stage(6, 3), late: { level: size, units: arrange(team, rules) },
    strengths: [], weaknesses: [], difficulty: null, notes: '',
    boardGold: team.reduce((a, u) => a + buyCost(u.cost, key.includes(u) ? 2 : 1), 0),
  };
}
/** Up to two boards for each trait: its highest level without an emblem and the one before. */
export function library(set: TftSet, rules: SetRules): Composition[] {
  if (set.set !== rules.set) throw new Error('the rules belong to another set');
  const out: Composition[] = [];
  for (const t of set.data.traits) {
    const have = set.data.units.filter((u) => u.traits.includes(t.id)).length;
    for (const l of t.levels.filter((x) => x.min >= 3 && x.min <= have).slice(-2)) { const c = build(set, rules, t.id, l.min); if (c) out.push(c); }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const unitsOf = (c: Composition): string[] => c.late.units.map((u) => u.unitId);
/** Boards that start from the same early champions, so a change of plan costs least. */
export function transitions(c: Composition, all: Composition[], count = 3): { id: string; name: string; shared: string[] }[] {
  const early = new Set([...c.early.units, ...c.mid.units].map((u) => u.unitId)), own = c.traits.required.join();
  return all.filter((x) => x.id !== c.id && x.set === c.set && x.traits.required.join() !== own).map((x) => ({ id: x.id, name: x.name, shared: unitsOf(x).filter((u) => early.has(u)) }))
    .filter((x) => x.shared.length >= 3).sort((a, b) => b.shared.length - a.shared.length || a.name.localeCompare(b.name)).slice(0, count);
}
export interface CompFilter { q: string; styles: StrategyKind[]; maxCost: number | null; favorites: Set<string> | null }
export function search(set: TftSet, all: Composition[], f: CompFilter): Composition[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((c) => {
    if (f.styles.length && !f.styles.includes(c.playstyle)) return false;
    if (f.favorites && !f.favorites.has(c.id)) return false;
    const units = unitsOf(c).map((u) => set.unit(u));
    if (f.maxCost !== null && units.some((u) => (u?.cost ?? 0) > f.maxCost!)) return false;
    const hay = [c.name, ...units.map((u) => u?.name ?? ''), ...[...c.traits.required, ...c.traits.optional].map((t) => set.trait(t)?.name ?? '')].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
export interface CompDiff { shared: string[]; onlyA: string[]; onlyB: string[]; gold: [number, number]; traits: { id: string; a: number; b: number }[] }
export function compareComps(set: TftSet, a: Composition, b: Composition): CompDiff {
  if (a.set !== b.set) throw new Error('these are from different sets');
  const [x, y] = [unitsOf(a), unitsOf(b)], t = [x, y].map((l) => new Map(activeTraits(set, l.map((unitId) => ({ unitId, items: [] }))).filter((z) => z.level).map((z) => [z.id, z.min])));
  return { shared: x.filter((u) => y.includes(u)), onlyA: x.filter((u) => !y.includes(u)), onlyB: y.filter((u) => !x.includes(u)), gold: [a.boardGold, b.boardGold], traits: [...new Set([...t[0]!.keys(), ...t[1]!.keys()])].map((k) => ({ id: k, a: t[0]!.get(k) ?? 0, b: t[1]!.get(k) ?? 0 })) };
}
/** A composition from the user's own team. */
export function fromTeam(set: TftSet, name: string, units: Slotted[], playstyle: StrategyKind, notes = '', now = new Date()): Composition {
  const data = units.map((u) => set.unit(u.unitId)).filter((u): u is UnitData => u !== null), byCost = (l: UnitData[]) => [...l].sort((a, b) => b.cost - a.cost);
  const carries = byCost(data.filter(dps)), tanks = byCost(data.filter(tank)), active = activeTraits(set, units.map((u) => ({ unitId: u.unitId, items: [] }))).filter((t) => t.level);
  const part = (level: number, max: number) => ({ level, units: units.filter((u) => (set.unit(u.unitId)?.cost ?? 9) <= max).slice(0, level) });
  return {
    id: newId('comp'), name, set: set.set, patch: set.data.patch, origin: 'user', savedAt: now.toISOString(), playstyle, core: units.map((u) => u.unitId).slice(0, 14), alternatives: [],
    mainCarry: carries[0]?.id ?? null, secondCarry: carries[1]?.id ?? null, mainTank: tanks[0]?.id ?? null, secondTank: tanks[1]?.id ?? null,
    traits: { required: active.slice(0, 1).map((t) => t.id), optional: active.slice(1, 13).map((t) => t.id) }, items: [], early: part(4, 2), mid: part(6, 3), late: { level: Math.max(1, Math.min(12, units.length)), units: units.slice(0, 14) },
    strengths: [], weaknesses: [], difficulty: null, notes, boardGold: data.reduce((a, u) => a + buyCost(u.cost, u === carries[0] || u === tanks[0] ? 2 : 1), 0),
  };
}
/** Problems of a composition in this set; a saved one can outlive a champion. */
export const compProblems = (set: TftSet, c: Composition): string[] => (c.set !== set.set ? [`set ${c.set}`] : [...new Set([...unitsOf(c), ...c.core])].filter((u) => !set.unit(u)));
export const planOf = (c: Composition) => STRATEGIES[c.playstyle];
