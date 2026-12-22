import { meanOf, seeded, wilson, type Interval } from './random.ts';
import { text, type SetRules, type Text } from './types.ts';

/**
 * Chance of finding a champion in the shop. Exact for one champion; a seeded simulation for several.
 *
 * Model: a slot first picks a cost by the level's odds, then one of the remaining copies of that cost, each
 * equally likely. The five slots of a shop are drawn without putting copies back. What others hold is a
 * number the user types: nothing is read from a running game.
 */
export interface ShopInput {
  level: number;
  cost: number;
  /** Copies of the champion you already have. */
  owned: number;
  /** Copies of the champion that other players hold (typed estimate). */
  taken: number;
  /** Copies of other champions of the same cost that are out of the pool (typed estimate). */
  takenSameCost: number;
  /** Extra champions of this cost in the pool, e.g. unlocked ones. */
  extraUnits: number;
  /** Gold for rerolls and copies. */
  budget: number;
  /** Copies you want in total: 3 for two stars, 9 for three. */
  want: number;
  /** The shop that is already on screen costs no reroll. */
  freeShop: boolean;
}

export interface Pool { copies: number; tier: number }
export const SHOP_LIMITS = { budget: 400, want: 9 };

export function poolOf(rules: SetRules, i: ShopInput): Pool {
  const per = rules.poolCopies.value[i.cost] ?? 0;
  const units = (rules.poolUnits.value[i.cost] ?? 0) + i.extraUnits;
  const copies = Math.max(0, per - i.owned - i.taken);
  return { copies, tier: Math.max(copies, per * units - i.owned - i.taken - i.takenSameCost) };
}
export function shopProblem(rules: SetRules, i: ShopInput): Text | null {
  const odds = rules.odds.value[i.level];
  if (!odds) return text(`There are no shop odds for level ${i.level}.`, `Za nivo ${i.level} nema vjerovatnoća shopa.`);
  if (rules.poolCopies.value[i.cost] === undefined) return text('Riot has not published shop odds for this cost, so nothing is calculated.', 'Riot nije objavio vjerovatnoće za ovu cijenu, pa se ništa ne računa.');
  if (i.budget > SHOP_LIMITS.budget || i.want > SHOP_LIMITS.want) return text('The numbers are outside the range of the calculator.', 'Brojevi su van opsega kalkulatora.');
  return null;
}
const oddsOf = (rules: SetRules, level: number, cost: number): number => (rules.odds.value[level]?.[cost - 1] ?? 0) / 100;

const choose = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};
/** P(j copies of the champion in one shop), j = 0..slots. */
export function shopHits(slots: number, odds: number, p: Pool): number[] {
  const out = Array<number>(slots + 1).fill(0);
  for (let m = 0; m <= slots; m++) {
    const slotsOfCost = choose(slots, m) * odds ** m * (1 - odds) ** (slots - m);
    if (!slotsOfCost) continue;
    const drawn = Math.min(m, p.tier);
    if (!drawn) { out[0]! += slotsOfCost; continue; }
    for (let j = 0; j <= drawn; j++) out[j]! += (slotsOfCost * choose(p.copies, j) * choose(p.tier - p.copies, drawn - j)) / choose(p.tier, drawn);
  }
  return out;
}

export interface ShopResult {
  method: 'exact' | 'simulated';
  /** Chance of at least k more copies, k = 1..need. */
  atLeast: { copies: number; chance: number; interval: Interval | null }[];
  /** Chance of ending with exactly k more copies, k = 0..need. */
  distribution: number[];
  chance: { any: number; two: number | null; three: number | null };
  /** Average number of rerolls and gold until `want`, with no budget. Null = cannot happen. */
  expected: { rerolls: number; gold: number } | null;
  /** Rerolls the budget pays for when nothing is found. */
  rerolls: number;
  spent: number;
  pool: Pool;
}

/** Exact: a Markov chain over (rerolls paid, copies bought). */
export function shopChance(rules: SetRules, i: ShopInput): ShopResult {
  const problem = shopProblem(rules, i);
  if (problem) throw new Error(problem.en);
  const need = Math.max(0, i.want - i.owned);
  const pool = poolOf(rules, i);
  const odds = oddsOf(rules, i.level, i.cost);
  const hits = Array.from({ length: need + 1 }, (_, n) => shopHits(rules.shopSlots, odds, { copies: Math.max(0, pool.copies - n), tier: Math.max(0, pool.tier - n) }));
  const final = Array<number>(need + 1).fill(0);
  let spent = 0;
  let live = Array<number>(need + 1).fill(0);
  live[0] = 1;
  const visit = (rolls: number) => {
    const next = Array<number>(need + 1).fill(0);
    for (let n = 0; n < need; n++) {
      if (!live[n]) continue;
      const gold = i.budget - rolls * rules.rerollCost - n * i.cost;
      hits[n]!.forEach((p, j) => { next[n + Math.min(j, need - n, Math.floor(gold / i.cost))]! += live[n]! * p; });
    }
    next[need]! += live[need]!;
    live = next;
  };
  /** Moves states that are finished, or cannot pay for another reroll, to the result. */
  const settle = (rolls: number) => {
    for (let n = 0; n <= need; n++) {
      if (!live[n]) continue;
      if (n === need || i.budget - (rolls + 1) * rules.rerollCost - n * i.cost < 0) {
        final[n]! += live[n]!; spent += live[n]! * (rolls * rules.rerollCost + n * i.cost); live[n] = 0;
      }
    }
  };
  if (i.freeShop) visit(0);
  settle(0);
  for (let r = 1; live.some((x) => x > 0); r++) { visit(r); settle(r); }

  // Without a budget: expected number of shops from each count of copies.
  const shops = Array<number>(need + 1).fill(0);
  let possible = true;
  for (let n = need - 1; n >= 0; n--) {
    const h = hits[n]!;
    if (h[0]! >= 1) { possible = false; break; }
    let sum = 1;
    for (let j = 1; j < h.length; j++) sum += h[j]! * shops[Math.min(need, n + j)]!;
    shops[n] = sum / (1 - h[0]!);
  }
  if (need > pool.copies) possible = false;
  const rerolls = Math.max(0, shops[0]! - (i.freeShop && need ? 1 : 0));
  const tail = (k: number) => final.slice(k).reduce((a, b) => a + b, 0);
  const star = (copies: number) => (i.owned >= copies ? 1 : i.want >= copies ? tail(copies - i.owned) : null);
  return {
    method: 'exact', distribution: final, atLeast: Array.from({ length: need }, (_, k) => ({ copies: k + 1, chance: tail(k + 1), interval: null })),
    chance: { any: need ? tail(1) : 0, two: star(3), three: star(9) },
    expected: possible ? { rerolls, gold: rerolls * rules.rerollCost + need * i.cost } : null,
    rerolls: Math.floor(i.budget / rules.rerollCost), spent, pool,
  };
}

// ------------------------------------------------------------------ simulation

export const RUNS = [100, 1000, 10000] as const;
export type Runs = (typeof RUNS)[number];
export interface Target { name: string; cost: number; owned: number; taken: number; want: number }
export interface ShopSimInput { level: number; targets: Target[]; takenSameCost: Record<number, number>; extraUnits: Record<number, number>; budget: number; freeShop: boolean; seed: number; runs: Runs }
export interface ShopSimResult {
  runs: number; seed: number;
  /** Each target: chance to reach `want`, with its 95% interval, and copies found on average. */
  targets: { name: string; chance: number; interval: Interval; copies: number; distribution: number[] }[];
  all: { chance: number; interval: Interval };
  gold: { mean: number } & Interval;
  rerolls: { mean: number } & Interval;
}

/** Same model as the exact calculation, played with seeded random numbers. Works for several champions at once. */
export function simulateShop(rules: SetRules, i: ShopSimInput): ShopSimResult {
  if (!RUNS.includes(i.runs)) throw new Error('unknown number of runs');
  if (!i.targets.length || i.targets.length > 6) throw new Error('choose one to six champions');
  for (const t of i.targets) {
    const p = shopProblem(rules, { ...t, level: i.level, takenSameCost: 0, extraUnits: 0, budget: i.budget, freeShop: i.freeShop });
    if (p) throw new Error(p.en);
  }
  const rnd = seeded(i.seed);
  const odds = rules.odds.value[i.level]!;
  const found: number[][] = i.targets.map(() => []);
  const golds: number[] = [], rolls: number[] = [];
  let allHits = 0;
  // Remaining copies per cost: the targets, and everything else of that cost together.
  const costs = [...new Set(i.targets.map((t) => t.cost))];
  const baseTargets = i.targets.map((t) => Math.max(0, rules.poolCopies.value[t.cost]! - t.owned - t.taken));
  const baseOther = new Map(costs.map((c) => {
    const of = i.targets.filter((t) => t.cost === c).length;
    return [c, Math.max(0, rules.poolCopies.value[c]! * (rules.poolUnits.value[c]! + (i.extraUnits[c] ?? 0) - of) - (i.takenSameCost[c] ?? 0))];
  }));
  for (let run = 0; run < i.runs; run++) {
    const left = [...baseTargets], bought = i.targets.map(() => 0);
    let gold = i.budget, rerolls = 0, shops = i.freeShop ? 1 : 0;
    const done = () => i.targets.every((t, n) => t.owned + bought[n]! >= t.want);
    while (!done()) {
      if (shops > 0) shops--;
      else if (gold >= rules.rerollCost) { gold -= rules.rerollCost; rerolls++; } else break;
      const shown = i.targets.map(() => 0), otherShown = new Map(costs.map((c) => [c, 0]));
      for (let s = 0; s < rules.shopSlots; s++) {
        let x = rnd() * 100, cost = 0;
        for (let c = 0; c < odds.length; c++) { x -= odds[c]!; if (x < 0) { cost = c + 1; break; } }
        if (!baseOther.has(cost)) continue;
        const other = Math.max(0, baseOther.get(cost)! - otherShown.get(cost)!);
        let total = other;
        i.targets.forEach((t, n) => { if (t.cost === cost) total += left[n]! - shown[n]!; });
        if (total <= 0) continue;
        let k = rnd() * total, hit = -1;
        for (let n = 0; n < i.targets.length && hit < 0; n++) if (i.targets[n]!.cost === cost) { k -= left[n]! - shown[n]!; if (k < 0) hit = n; }
        if (hit >= 0) shown[hit]!++;
        else otherShown.set(cost, otherShown.get(cost)! + 1);
      }
      i.targets.forEach((t, n) => {
        const take = Math.min(shown[n]!, t.want - t.owned - bought[n]!, Math.floor(gold / t.cost));
        if (take > 0) { bought[n]! += take; left[n]! -= take; gold -= take * t.cost; }
      });
    }
    if (done()) allHits++;
    bought.forEach((b, n) => found[n]!.push(b));
    golds.push(i.budget - gold); rolls.push(rerolls);
  }
  return {
    runs: i.runs, seed: i.seed,
    targets: i.targets.map((t, n) => {
      const need = Math.max(0, t.want - t.owned), hits = found[n]!.filter((b) => b >= need).length;
      return { name: t.name, chance: hits / i.runs, interval: wilson(hits, i.runs), copies: meanOf(found[n]!).mean, distribution: Array.from({ length: need + 1 }, (_, k) => found[n]!.filter((b) => b === k).length / i.runs) };
    }),
    all: { chance: allHits / i.runs, interval: wilson(allHits, i.runs) }, gold: meanOf(golds), rerolls: meanOf(rolls),
  };
}

export const SHOP_ASSUMPTIONS: Text[] = [
  text('Each slot first picks a cost by your level, then one of the remaining copies of that cost.', 'Svaki slot prvo bira cijenu po tvom nivou, pa jednu od preostalih kopija te cijene.'),
  text('Copies held by others are what you type. Nothing is read from a game.', 'Kopije kod drugih su ono što upišeš. Ništa se ne čita iz igre.'),
  text('You buy every copy you see while you can pay, and stop when you have enough.', 'Kupuješ svaku kopiju koju vidiš dok imaš zlata i staješ kad ih imaš dovoljno.'),
  text('Special shops (augments, unlock slots, duplicators) are not included.', 'Posebni shopovi (augmenti, slot za otključavanje, duplikatori) nijesu uračunati.'),
];
