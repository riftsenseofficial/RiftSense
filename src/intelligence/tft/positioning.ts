import { copyOf, hexDistance, move, neighbors, type Board, type Hex, type PlacedUnit } from './board.ts';
import { carryOf, simulateFights, type FightReport, type FightRuns } from './combat.ts';
import { coverageOf } from './coverage.ts';
import { roleClass } from './items.ts';
import type { TftSet } from './sets.ts';
import { text, type Text } from './types.ts';

/**
 * Positioning review for boards the user built or copied from a finished recording. Geometry is counted
 * exactly; survival and targets come only from simulated fights against a board the user also typed.
 */
export type CheckId = 'carry_exposure' | 'tank_placement' | 'front_gaps' | 'backline' | 'clustering' | 'aoe' | 'targets' | 'carry_survival' | 'front_survival';
export type Check =
  | { id: CheckId; title: Text; status: 'unavailable'; detail: Text }
  | { id: CheckId; title: Text; status: 'ok' | 'look'; detail: Text; units: string[] };
const TITLES: Record<CheckId, Text> = {
  carry_exposure: text('Carry exposure', 'Izloženost carryja'), tank_placement: text('Tank placement', 'Položaj tenkova'), front_gaps: text('Front line', 'Prva linija'),
  backline: text('Backline protection', 'Zaštita zadnje linije'), clustering: text('Clustering', 'Zbijenost'), aoe: text('Area damage', 'Šteta po površini'), targets: text('First targets', 'Prve mete'),
  carry_survival: text('Carry survival', 'Preživljavanje carryja'), front_survival: text('Front line survival', 'Preživljavanje prve linije'),
};

export interface Geometry {
  carry: PlacedUnit | null;
  /** Fewest hexes an enemy in front has to walk to stand next to the carry, with your units in the way. */
  carrySteps: number | null;
  tanksInFront: number; tanks: number; front: number;
  /** Widest empty stretch between two units of the front row. */
  gap: number;
  /** Back units with no ally in the two rows ahead within one column. */
  open: string[];
  pairs: number;
  /** Most of your units inside one hex and its neighbors, and which. */
  worstArea: string[];
}
const isTank = (set: TftSet, u: PlacedUnit): boolean => roleClass(set.unit(u.unitId)?.role ?? null) === 'Tank';

export function geometry(set: TftSet, b: Board, carryKey: string | null = carryOf(set, b)): Geometry {
  const carry = b.units.find((u) => u.key === carryKey) ?? null, front = b.units.filter((u) => u.row === 0).sort((x, y) => x.col - y.col), tanks = b.units.filter((u) => isTank(set, u));
  let gap = 0;
  for (let i = 1; i < front.length; i++) gap = Math.max(gap, front[i]!.col - front[i - 1]!.col - 1);
  const x = (h: Hex) => h.col + (h.row & 1) / 2;
  const open = b.units.filter((u) => u.row >= 2 && !b.units.some((a) => a.row < u.row && a.row >= u.row - 3 && Math.abs(x(a) - x(u)) <= 1)).map((u) => u.key);
  let pairs = 0;
  b.units.forEach((u, i) => b.units.slice(i + 1).forEach((v) => { if (hexDistance(u, v) === 1) pairs++; }));
  let worstArea: string[] = [];
  for (let row = 0; row < b.rows; row++) for (let col = 0; col < b.cols; col++) { const hit = b.units.filter((u) => hexDistance(u, { row, col }) <= 1).map((u) => u.key); if (hit.length > worstArea.length) worstArea = hit; }
  return { carry, carrySteps: carry && steps(b, carry), tanksInFront: tanks.filter((u) => u.row === 0).length, tanks: tanks.length, front: front.length, gap, open, pairs, worstArea };
}
/** From any hex just in front of the board to a hex next to the unit. */
function steps(b: Board, target: PlacedUnit): number | null {
  const taken = new Set(b.units.map((u) => `${u.row}:${u.col}`)), dist = new Map<string, number>(), queue: Hex[] = [];
  for (let col = 0; col < b.cols; col++) if (!taken.has(`0:${col}`)) { dist.set(`0:${col}`, 1); queue.push({ row: 0, col }); }
  if (target.row === 0) return 0;
  while (queue.length) {
    const h = queue.shift()!, d = dist.get(`${h.row}:${h.col}`)!;
    if (hexDistance(h, target) === 1) return d;
    for (const n of neighbors(h, b.rows, b.cols)) { const k = `${n.row}:${n.col}`; if (!taken.has(k) && !dist.has(k)) { dist.set(k, d + 1); queue.push(n); } }
  }
  return null;
}

/** RiftSense's own limits, not calibrated. */
export const POSITION_LIMITS = { steps: 2, area: 4, gap: 2, carryShare: 0.6, early: 0.5 };
const L = POSITION_LIMITS;

export function checkBoard(set: TftSet, b: Board, sim: FightReport | null): Check[] {
  const g = geometry(set, b), out: Check[] = [], name = (k: string) => set.unit(b.units.find((u) => u.key === k)?.unitId ?? '')?.name ?? '?';
  const add = (id: CheckId, look: boolean, detail: Text, units: string[] = []) => out.push({ id, title: TITLES[id], status: look ? 'look' : 'ok', detail, units });
  const off = (id: CheckId, detail: Text) => out.push({ id, title: TITLES[id], status: 'unavailable', detail });
  const known = b.units.every((u) => roleClass(set.unit(u.unitId)?.role ?? null));
  const NO_ROLES = text('Champion roles of this set are not public, so tanks and carries are not known.', 'Uloge šampiona u ovom setu nijesu javne, pa se ne zna ko je tenk, a ko carry.');
  if (!b.units.length) return (Object.keys(TITLES) as CheckId[]).map((id) => ({ id, title: TITLES[id], status: 'unavailable', detail: text('The board is empty.', 'Tabla je prazna.') }));

  if (!known) off('carry_exposure', NO_ROLES);
  else if (!g.carry) off('carry_exposure', text('No carry on the board.', 'Na tabli nema carryja.'));
  else if (g.carrySteps === null) add('carry_exposure', false, text(`${name(g.carry.key)} cannot be reached on foot until somebody falls.`, `Do ${name(g.carry.key)} se ne može pješke dok neko ne padne.`), [g.carry.key]);
  else add('carry_exposure', g.carrySteps <= L.steps, text(`An enemy reaches ${name(g.carry.key)} after ${g.carrySteps} hexes on your side.`, `Protivnik stiže do ${name(g.carry.key)} nakon ${g.carrySteps} hexa na tvojoj strani.`), [g.carry.key]);
  if (!known) off('tank_placement', NO_ROLES);
  else if (!g.tanks) add('tank_placement', true, text('There is no tank on the board.', 'Na tabli nema tenka.'));
  else add('tank_placement', g.tanksInFront < g.tanks, text(`${g.tanksInFront} of ${g.tanks} tanks stand in the front row.`, `U prvom redu stoji ${g.tanksInFront} od ${g.tanks} tenkova.`), b.units.filter((u) => isTank(set, u) && u.row > 0).map((u) => u.key));
  add('front_gaps', g.front < 2 || g.gap > L.gap, g.front < 2 ? text(`${g.front} units in the front row.`, `Unita u prvom redu: ${g.front}.`) : text(`${g.front} units in the front row, widest gap ${g.gap} hexes.`, `Unita u prvom redu: ${g.front}, najveća praznina ${g.gap} hexa.`));
  add('backline', g.open.length > 0, g.open.length ? text(`No ally stands ahead of: ${g.open.map(name).join(', ')}.`, `Ispred njih nema saveznika: ${g.open.map(name).join(', ')}.`) : text('Every back unit has an ally ahead of it.', 'Svaki unit pozadi ima saveznika ispred sebe.'), g.open);
  add('clustering', g.pairs > b.units.length, text(`${g.pairs} pairs of units stand next to each other.`, `Parova unita koji stoje jedan do drugog: ${g.pairs}.`));
  add('aoe', g.worstArea.length >= L.area, text(`One area of a hex and its neighbors can hit ${g.worstArea.length} units.`, `Jedna površina od hexa i njegovih susjeda može pogoditi ${g.worstArea.length} unita.`), g.worstArea);

  const needs = text('Needs a second board and simulated fights. Only fully simulated champions can fight.', 'Treba druga tabla i simulirane borbe. Mogu se boriti samo potpuno simulirani šampioni.');
  if (!sim) { off('targets', needs); off('carry_survival', needs); off('front_survival', needs); return out; }
  const mine = sim.example.units.filter((u) => u.side === 0), foe = sim.example.units.filter((u) => u.side === 1);
  const carry = sim.carry && `0:${sim.carry.key}`, onCarry = foe.filter((u) => u.firstTarget === carry);
  const label = (k: string | null) => sim.example.units.find((u) => u.key === k)?.name ?? '-';
  add('targets', onCarry.length > 0, text(`In the first fight: ${mine.map((u) => `${u.name} → ${label(u.firstTarget)}`).join(', ')}. ${onCarry.length} enemies go for your carry first.`, `U prvoj borbi: ${mine.map((u) => `${u.name} → ${label(u.firstTarget)}`).join(', ')}. Protivnika koji prvo idu na tvog carryja: ${onCarry.length}.`), onCarry.length && sim.carry ? [sim.carry.key] : []);
  const s = (x: number) => x.toFixed(1), d = sim.duration.mean;
  if (!sim.carry) off('carry_survival', text('No carry on the board.', 'Na tabli nema carryja.'));
  else add('carry_survival', sim.carry.survival < d * L.carryShare, text(`${sim.carry.name} lives ${s(sim.carry.survival)} s of ${s(d)} s on average.`, `${sim.carry.name} u prosjeku preživi ${s(sim.carry.survival)} s od ${s(d)} s.`), [sim.carry.key]);
  if (sim.frontline === null) off('front_survival', text('The front row is empty.', 'Prvi red je prazan.'));
  else add('front_survival', sim.frontline < d * L.early, text(`The front row lives ${s(sim.frontline)} s of ${s(d)} s on average.`, `Prvi red u prosjeku preživi ${s(sim.frontline)} s od ${s(d)} s.`));
  return out;
}

export interface Alternative { board: Board; what: Text; geometry: Geometry; sim: FightReport | null; win: number | null }
export interface PositionReview { original: { board: Board; geometry: Geometry; sim: FightReport | null; checks: Check[] }; alternatives: Alternative[]; tried: number; simulated: boolean }

/** Lower is better: the facts above put in one order, used only to choose which boards to try. */
const penalty = (g: Geometry, n: number): number => (g.carrySteps === null ? 0 : Math.max(0, 6 - g.carrySteps) * 2) + (g.tanks - g.tanksInFront) * 3 + g.open.length * 2 + Math.max(0, g.worstArea.length - 3) * 2 + Math.max(0, g.pairs - n) * 0.5 + (g.front < 2 ? 3 : 0) + Math.max(0, g.gap - L.gap);

/**
 * Tries single changes (carry or one other unit to another hex, mirror, tanks forward), keeps the best by
 * geometry and, when both boards can be simulated, fights each against the same enemy with the same seeds.
 */
export async function reviewPositions(set: TftSet, mine: Board, enemy: Board | null, runs: FightRuns, seed: number, pause: (done: number, of: number) => Promise<boolean> = async () => true, keep = 3): Promise<PositionReview | null> {
  const carry = carryOf(set, mine), base = geometry(set, mine, carry), simulated = enemy !== null && coverageOf(set, [mine, enemy]).blocking.length === 0;
  const label = (u: PlacedUnit) => set.unit(u.unitId)?.name ?? u.unitId;
  const options = new Map<string, { board: Board; what: Text }>();
  const key = (b: Board) => [...b.units].map((u) => `${u.unitId}${u.stars}${u.items.join()}@${u.row}:${u.col}`).sort().join('|');
  const add = (b: Board, what: Text) => { const k = key(b); if (k !== key(mine) && !options.has(k)) options.set(k, { board: copyOf(b), what }); };
  for (const u of mine.units) for (let row = 0; row < mine.rows; row++) for (let col = 0; col < mine.cols; col++) {
    const other = mine.units.find((x) => x.row === row && x.col === col);
    if (other === u) continue;
    add(move(mine, u.key, { row, col }), other ? text(`${label(u)} and ${label(other)} change places.`, `${label(u)} i ${label(other)} mijenjaju mjesta.`) : text(`${label(u)} to row ${row + 1}, hex ${col + 1}.`, `${label(u)} u red ${row + 1}, hex ${col + 1}.`));
  }
  add({ ...mine, units: mine.units.map((u) => ({ ...u, col: mine.cols - 1 - u.col })) }, text('Left and right swapped.', 'Zamijenjene lijeva i desna strana.'));
  const n = mine.units.length;
  const ranked = [...options.values()].map((o) => { const g = geometry(set, o.board, carry); return { ...o, g, p: penalty(g, n) }; }).sort((a, b) => a.p - b.p);
  // Several versions of the same idea say nothing new: at most two for each moved unit.
  const seen = new Map<string, number>(), short = ranked.filter((o) => { const k = o.what.en.split(' ')[0]!, c = seen.get(k) ?? 0; seen.set(k, c + 1); return c < 2; });
  const chosen = simulated ? short.slice(0, 8) : short.filter((o) => o.p < penalty(base, n)).slice(0, keep);
  const total = (chosen.length + 1) * runs;
  const sim = async (b: Board, done: number) => (simulated ? simulateFights(set, [b, enemy!], runs, seed, (d) => pause(done + d, total)) : null);
  const first = await sim(mine, 0);
  if (simulated && !first) return null;
  const alternatives: Alternative[] = [];
  for (const [i, o] of chosen.entries()) {
    const r = await sim(o.board, (i + 1) * runs);
    if (simulated && !r) return null;
    alternatives.push({ board: o.board, what: o.what, geometry: o.g, sim: r, win: r ? r.win.share : null });
  }
  // With fights: only boards whose interval lies above the original count as better.
  const better = simulated ? alternatives.filter((a) => a.sim!.win.interval.low > first!.win.interval.high).sort((a, b) => b.win! - a.win!).slice(0, keep) : alternatives;
  return { original: { board: mine, geometry: base, sim: first, checks: checkBoard(set, mine, first) }, alternatives: better, tried: chosen.length, simulated };
}
