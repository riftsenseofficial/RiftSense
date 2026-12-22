import { fight } from './engine.ts';
import { effectiveHealth } from './formula.ts';
import { damageAt, statSheet, TTK_LIMIT, timeToKill } from './evaluate.ts';
import { isFinished, itemMechanic } from './coverage.ts';
import { buildCost, isLegal, MAX_ITEMS } from './legality.ts';
import { text, type PatchData, type Scenario, type TargetStats, type Text } from './types.ts';

export type Objective = 'burst' | 'sustained' | 'duel' | 'survivability' | 'ehp' | 'tanks' | 'squishy' | 'balanced' | 'gold';
export const OBJECTIVES: { id: Objective; name: Text; how: Text }[] = [
  { id: 'burst', name: text('Maximum burst', 'Najveći burst'), how: text('Damage in the first 3 seconds against an enemy that stands still.', 'Šteta u prve 3 sekunde protiv protivnika koji stoji.') },
  { id: 'sustained', name: text('Sustained DPS', 'Stalni DPS'), how: text('Damage per second over the whole fight.', 'Šteta po sekundi kroz cijelu borbu.') },
  { id: 'duel', name: text('Duel', 'Duel'), how: text('Both sides fight: winning with more health left, or losing with less health left on the enemy.', 'Obje strane se bore: pobjeda sa više preostalog healtha, ili poraz sa manje healtha kod protivnika.') },
  { id: 'survivability', name: text('Survival', 'Preživljavanje'), how: text('How long you live while the enemy fights back, healing and shields included.', 'Koliko dugo živiš dok protivnik uzvraća, sa liječenjem i shieldovima.') },
  { id: 'ehp', name: text('Effective health', 'Efektivni health'), how: text('Health with armor and magic resist, half physical and half magic damage.', 'Health sa armorom i magic resistom, pola fizičke i pola magične štete.') },
  { id: 'tanks', name: text('Against tanks', 'Protiv tenkova'), how: text('DPS against 4500 health (2000 bonus), 200 armor, 120 magic resist.', 'DPS protiv 4500 healtha (2000 bonus), 200 armora, 120 magic resista.') },
  { id: 'squishy', name: text('Against low-health targets', 'Protiv meta sa malo healtha'), how: text('Time to kill 2200 health, 70 armor, 45 magic resist.', 'Vrijeme do ubistva 2200 healtha, 70 armora, 45 magic resista.') },
  { id: 'balanced', name: text('Balanced', 'Uravnoteženo'), how: text('DPS, burst and effective health weigh the same, each compared with no items.', 'DPS, burst i efektivni health vrijede isto, svaki u odnosu na stanje bez itema.') },
  { id: 'gold', name: text('Most for the gold', 'Najviše za gold'), how: text('Growth in DPS, burst and effective health per 1000 gold.', 'Rast DPS-a, bursta i efektivnog healtha na 1000 golda.') },
];
export const TANK: TargetStats = { hp: 4500, bonusHp: 2000, armor: 200, mr: 120 };
export const SQUISHY: TargetStats = { hp: 2200, bonusHp: 300, armor: 70, mr: 45 };

export interface OptimizeRequest {
  scenario: Scenario;
  objective: Objective;
  /** Items in the finished build. */
  slots?: number;
  goldBudget?: number;
  /** Always in the build. */
  locked?: number[];
  banned?: number[];
  requireBoots?: boolean;
  /** Also search items of which only the stats are simulated. */
  allowPartial?: boolean;
  /** Only these items, for searching inside one style of build. */
  onlyItems?: (id: number) => boolean;
  /** Search width. More is slower and rarely better. */
  width?: number;
  onProgress?: (share: number) => void;
  cancelled?: () => boolean;
}
export interface Metrics { burst: number; dps: number; ehp: number; cost: number }
export interface Option { items: number[]; score: number; metrics: Metrics; ttk: number | null; reason: Text }
export interface OptimizeResult { options: Option[]; evaluated: number; possible: number; pool: number[]; cancelled: boolean }

const withItems = (s: Scenario, items: number[]): Scenario => ({ ...s, attacker: { ...s.attacker, items } });
const keyOf = (items: number[]) => [...items].sort((a, b) => a - b).join();
const ehpOf = (patch: PatchData, s: Scenario) => { const x = statSheet(patch, s.attacker); return (effectiveHealth(x.hp, x.armor) + effectiveHealth(x.hp, x.mr)) / 2; };

/** Scores builds for one objective. Every build is simulated at most once. */
export function makeScorer(patch: PatchData, scenario: Scenario, objective: Objective) {
  const cache = new Map<string, { score: number; metrics: Metrics }>();
  const measure = (items: number[], s = scenario): Metrics => {
    const x = { ...withItems(s, items), enemyFights: false };
    const r = fight(patch, x, { curves: true, endless: true });
    return { burst: damageAt(r.A, 3), dps: r.A.damage / x.seconds, ehp: ehpOf(patch, x), cost: buildCost(patch, items) };
  };
  let bare: Metrics | null = null;
  const growth = (m: Metrics) => { bare ??= measure([]); return (m.dps / bare.dps + m.burst / bare.burst + m.ehp / bare.ehp) / 3; };
  const score = (items: number[], m: Metrics): number => {
    const x = withItems(scenario, items);
    switch (objective) {
      case 'burst': return m.burst;
      case 'sustained': return m.dps;
      case 'ehp': return m.ehp;
      case 'balanced': return growth(m);
      case 'gold': return m.cost ? ((growth(m) - 1) * 1000) / m.cost : 0;
      case 'tanks': case 'squishy': {
        const dummy = { ...x, enemyFights: false, target: objective === 'tanks' ? TANK : SQUISHY };
        if (objective === 'tanks') return fight(patch, dummy, { endless: true }).A.damage / x.seconds;
        return 1 / (timeToKill(patch, dummy) ?? TTK_LIMIT);
      }
      case 'duel': case 'survivability': {
        const r = fight(patch, { ...x, enemyFights: true, seconds: 30 });
        const own = r.A.hpLeft / r.A.hpMax;
        const enemy = r.B.hpLeft / r.B.hpMax;
        // Equal results are split by the shorter fight.
        if (objective === 'duel') return 1 + own - enemy + (enemy === 0 ? (30 - r.endedAt) / 3000 : 0);
        return r.A.diedAt === null ? 30 + own : r.A.diedAt;
      }
    }
  };
  return {
    cache,
    get(items: number[]) {
      const k = keyOf(items);
      let v = cache.get(k);
      // The order of the items never matters to the simulation, so the sorted build is the key and the input.
      if (!v) { const sorted = [...items].sort((a, b) => a - b); const metrics = measure(sorted); cache.set(k, (v = { metrics, score: score(sorted, metrics) })); }
      return v;
    },
  };
}

/** Finished items worth searching: legal for the champion, bought with gold, effect simulated. */
export function itemPool(patch: PatchData, champion: string, o: { banned?: number[]; allowPartial?: boolean } = {}): number[] {
  return Object.keys(patch.items).map(Number).filter((id) => isFinished(patch, id) && !o.banned?.includes(id) && isLegal(patch, [id], champion)
    && (o.allowPartial || itemMechanic(patch, id).trust !== 'unsupported'));
}
const choose = (n: number, k: number) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return Math.round(r); };

/**
 * Beam search: the best partial builds are extended one item at a time, then the best full builds are
 * improved by swapping single items until nothing gets better. Not a proof of the optimum: the result says
 * how many builds were simulated out of how many exist.
 */
export async function optimize(patch: PatchData, q: OptimizeRequest): Promise<OptimizeResult> {
  const champion = q.scenario.attacker.champion;
  const slots = Math.min(MAX_ITEMS, Math.max(q.slots ?? MAX_ITEMS, q.locked?.length ?? 0));
  const locked = q.locked ?? [];
  const budget = q.goldBudget ?? Infinity;
  const width = q.width ?? 14;
  const scorer = makeScorer(patch, q.scenario, q.objective);
  const all = itemPool(patch, champion, q).filter((i) => !locked.includes(i) && (q.onlyItems?.(i) ?? true));
  const boots = (i: number) => patch.items[i].boots;
  const fits = (items: number[]) => buildCost(patch, items) <= budget && isLegal(patch, items, champion);
  if (!fits(locked)) return { options: [], evaluated: 0, possible: 0, pool: all, cancelled: false };

  let last = 0;
  const pause = async (share: number) => { const now = Date.now(); if (now - last > 24) { q.onProgress?.(share); await new Promise((r) => setTimeout(r, 0)); last = Date.now(); } };
  const stop = () => q.cancelled?.() ?? false;

  // An item that does little on its own and little next to the best items is left out of the search.
  const solo: { id: number; score: number }[] = [];
  for (const id of all) { if (!fits([...locked, id])) continue; solo.push({ id, score: scorer.get([...locked, id]).score }); await pause(0.05); if (stop()) break; }
  solo.sort((a, b) => b.score - a.score);
  const anchor = solo.filter((x) => !boots(x.id)).slice(0, 2).map((x) => x.id);
  const pair: { id: number; score: number }[] = [];
  for (const { id } of solo) { const b = [...locked, ...anchor.filter((x) => x !== id).slice(0, 1), id]; if (b.length <= slots && fits(b)) pair.push({ id, score: scorer.get(b).score }); await pause(0.1); if (stop()) break; }
  pair.sort((a, b) => b.score - a.score);
  const bestBoots = solo.filter((x) => boots(x.id)).slice(0, 3).map((x) => x.id);
  const pool = [...new Set([...solo.filter((x) => !boots(x.id)).slice(0, 18).map((x) => x.id), ...pair.filter((x) => !boots(x.id)).slice(0, 18).map((x) => x.id), ...bestBoots])];

  type Node = { items: number[]; score: number };
  let beam: Node[] = [{ items: locked, score: scorer.get(locked).score }];
  let full: Node[] = locked.length === slots ? beam : [];
  const hasBoots = (items: number[]) => items.some(boots);
  const valid = (items: number[]) => !q.requireBoots || hasBoots(items);
  const steps = slots - locked.length;
  for (let depth = 0; depth < steps && !stop(); depth++) {
    const seen = new Map<string, Node>();
    for (const node of beam) {
      for (const id of pool) {
        if (node.items.includes(id)) continue;
        const items = [...node.items, id];
        // The last free slot must be boots when boots are required.
        if (depth === steps - 1 && !valid(items)) continue;
        const k = keyOf(items);
        if (seen.has(k) || !fits(items)) continue;
        seen.set(k, { items, score: scorer.get(items).score });
      }
      await pause(0.1 + (0.7 * depth) / steps);
      if (stop()) break;
    }
    if (!seen.size) break;
    beam = [...seen.values()].sort((a, b) => b.score - a.score).slice(0, width);
    // With a budget (or for value per gold) a smaller build can be the answer.
    full = [...full, ...beam.filter((n) => valid(n.items))].sort((a, b) => b.score - a.score).slice(0, 40);
  }
  if (budget === Infinity && q.objective !== 'gold') { const max = Math.max(0, ...full.map((n) => n.items.length)); full = full.filter((n) => n.items.length === max); }

  for (const start of full.slice(0, 3)) {
    let node = start;
    for (let better = true; better && !stop();) {
      better = false;
      for (const out of node.items.filter((i) => !locked.includes(i))) for (const id of pool) {
        if (node.items.includes(id)) continue;
        const items = node.items.map((i) => (i === out ? id : i));
        if (!valid(items) || !fits(items)) continue;
        const { score } = scorer.get(items);
        if (score > node.score * (1 + 1e-9)) { node = { items, score }; better = true; break; }
      }
      await pause(0.9);
    }
    full.push(node);
  }

  const wanted = full.reduce((n, x) => Math.max(n, x.items.length), 0);
  // Every build that was simulated anyway is a candidate for a trade-off.
  const seen: Option[] = [...scorer.cache].map(([k, v]) => ({ items: k ? k.split(',').map(Number) : [], ...v, ttk: null, reason: text('', '') }))
    .filter((o) => (budget < Infinity || q.objective === 'gold' ? o.items.length > 0 : o.items.length === wanted) && locked.every((i) => o.items.includes(i)) && valid(o.items));
  seen.sort((a, b) => b.score - a.score);
  const options = tradeOffs(seen);
  for (const o of options) o.ttk = timeToKill(patch, withItems(q.scenario, o.items));
  q.onProgress?.(1);
  return { options, evaluated: scorer.cache.size, possible: choose(all.length, Math.max(0, slots - locked.length)), pool, cancelled: stop() };
}

const pct = (a: number, b: number) => Math.round((a / b - 1) * 100);
/** The best build and builds that give up a little of the goal to win somewhere else. Always says what is won and lost. */
function tradeOffs(seen: Option[]): Option[] {
  const best = seen[0];
  if (!best) return [];
  const say = (o: Option): { en: string; sr: string } => {
    const parts: [string, string, number][] = [['DPS', 'DPS', pct(o.metrics.dps, best.metrics.dps)], ['burst', 'burst', pct(o.metrics.burst, best.metrics.burst)], ['effective health', 'efektivni health', pct(o.metrics.ehp, best.metrics.ehp)]];
    const sign = (n: number) => `${n > 0 ? '+' : ''}${n}%`;
    const list = parts.filter((p) => p[2] !== 0);
    const gold = o.metrics.cost - best.metrics.cost;
    return {
      en: [...list.map((p) => `${p[0]} ${sign(p[2])}`), ...(gold ? [`${gold > 0 ? '+' : ''}${gold} gold`] : [])].join(', '),
      sr: [...list.map((p) => `${p[1]} ${sign(p[2])}`), ...(gold ? [`${gold > 0 ? '+' : ''}${gold} golda`] : [])].join(', '),
    };
  };
  const out: Option[] = [{ ...best, reason: text('Best result for this goal among the simulated builds.', 'Najbolji rezultat za ovaj cilj među simuliranim buildovima.') }];
  const taken = (o: Option) => out.some((x) => keyOf(x.items) === keyOf(o.items));
  // Scores of "duel" can be near zero, so "close to the best" is measured on the spread.
  const worst = seen[seen.length - 1].score;
  const near = (o: Option, share: number) => o.score >= best.score - (best.score - worst) * (1 - share);
  const add = (en: string, sr: string, share: number, value: (o: Option) => number, min: number) => {
    let top: Option | null = null;
    for (const o of seen) if (near(o, share) && !taken(o) && (!top || value(o) > value(top))) top = o;
    if (!top || value(top) < value(best) * min) return;
    const s = say(top);
    out.push({ ...top, reason: text(`${en}: ${s.en}.`, `${sr}: ${s.sr}.`) });
  };
  add('Tougher', 'Otporniji', 0.8, (o) => o.metrics.ehp, 1.05);
  add('More burst', 'Više bursta', 0.8, (o) => o.metrics.burst, 1.03);
  add('More sustained damage', 'Više stalne štete', 0.8, (o) => o.metrics.dps, 1.03);
  add('Cheaper', 'Jeftiniji', 0.85, (o) => 1 / Math.max(1, o.metrics.cost), 1.04);
  // A different way to the same goal: at least three items differ.
  const other = seen.find((o) => near(o, 0.8) && !taken(o) && out.every((x) => o.items.filter((i) => !x.items.includes(i)).length >= Math.min(3, best.items.length)));
  if (other) { const s = say(other); out.push({ ...other, reason: text(`A different build with a close result: ${s.en}.`, `Drugačiji build sa bliskim rezultatom: ${s.sr}.`) }); }
  return out;
}
