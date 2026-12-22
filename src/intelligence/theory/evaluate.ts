import { fight, fixedStats, Sim, type CritMode, type FightResult, type SideResult } from './engine.ts';
import { effectiveHealth, attackSpeed } from './formula.ts';
import { buildCost } from './legality.ts';
import type { ItemStat, Loadout, PatchData, Scenario, Slot } from './types.ts';

/** Fight lengths every simulation is read at. */
export const CHECKPOINTS = [1, 3, 5, 10, 15];
/** A target that lives longer than this counts as "not killed". */
export const TTK_LIMIT = 60;

export interface Checkpoint { t: number; damage: number; healing: number }
export interface Evaluation {
  /**
   * Damage numbers against an enemy that stands still are measured without an end: when the enemy dies the same one
   * stands there again, so a stronger build never looks weaker because the target ran out of health.
   * Against an enemy that fights back they are the real fight, until one side dies.
   * `expected` = average critical strikes, `min` = no critical strike, `max` = every possible one.
   */
  damage: { expected: number; min: number; max: number };
  /** Per second, over the time the fight lasted. */
  dps: number; hps: number;
  /** Damage minus what the enemy shielded and healed back. */
  effective: number;
  /** Damage in the first 3 seconds. */
  burst: number;
  at: Checkpoint[];
  /** Seconds until the enemy dies; null = not within a minute. */
  ttk: { expected: number | null; fastest: number | null; slowest: number | null };
  survival: {
    hp: number; armor: number; mr: number;
    /** Health multiplied by the resistance: what an enemy must deal before armor / magic resist. */
    ehpPhysical: number; ehpMagic: number;
    /** Only when the enemy fights back. */
    diedAt: number | null; hpLeft: number; damageTaken: number;
  };
  result: FightResult;
  cost: number;
}

const valueAt = (curve: [number, number][], t: number) => {
  let v = 0;
  for (const [x, y] of curve) { if (x > t + 1e-9) break; v = y; }
  return v;
};
export const damageAt = (s: SideResult, t: number) => valueAt(s.damageCurve, t);

/** Seconds until B dies, looking further than the length of the fight when needed. */
export function timeToKill(patch: PatchData, s: Scenario, crit: CritMode = 'expected', seed?: number): number | null {
  const r = fight(patch, { ...s, seconds: TTK_LIMIT }, { crit, seed });
  return r.B.diedAt;
}

export function evaluate(patch: PatchData, s: Scenario, o: { log?: boolean } = {}): Evaluation {
  const endless = !s.enemyFights;
  const real = fight(patch, s);
  const result = fight(patch, s, { curves: true, log: o.log, endless });
  const length = Math.max(...CHECKPOINTS, s.seconds);
  const long = length > s.seconds ? fight(patch, { ...s, seconds: length }, { curves: true, endless }) : result;
  const [min, max] = (['min', 'max'] as const).map((crit) => fight(patch, s, { crit, endless }).A.damage);
  const { A, B } = result;
  const time = Math.max(0.001, result.endedAt);
  const fresh = new Sim(patch, s).A;
  const l = fresh.live();
  const hp = fresh.maxHp(l);
  const armor = l.baseArmor + l.bonusArmor;
  const mr = l.baseMr + l.bonusMr;
  return {
    damage: { expected: A.damage, min, max },
    dps: A.damage / time, hps: A.healing / time,
    effective: A.damage - B.healing - B.shielding,
    burst: damageAt(long.A, 3),
    at: CHECKPOINTS.map((t) => ({ t, damage: valueAt(long.A.damageCurve, t), healing: valueAt(long.A.healCurve, t) })),
    ttk: { expected: timeToKill(patch, s), fastest: timeToKill(patch, s, 'max'), slowest: timeToKill(patch, s, 'min') },
    survival: { hp, armor, mr, ehpPhysical: effectiveHealth(hp, armor), ehpMagic: effectiveHealth(hp, mr), diedAt: real.A.diedAt, hpLeft: real.A.hpLeft, damageTaken: real.B.damage },
    result, cost: buildCost(patch, s.attacker.items),
  };
}

// ------------------------------------------------------------------ Monte Carlo

export interface MonteCarlo { runs: number; seed: number; mean: number; sd: number; p5: number; p50: number; p95: number; ttk: { mean: number; p5: number; p95: number } | null; killRate: number }
const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
/** Rolls every critical strike. The same seed always gives the same answer. */
export function monteCarlo(patch: PatchData, s: Scenario, runs = 500, seed = 1): MonteCarlo {
  const damage: number[] = [];
  const kills: number[] = [];
  for (let i = 0; i < runs; i++) {
    const o = { crit: 'random' as const, seed: (seed + Math.imul(i, 0x9e3779b1)) >>> 0 };
    const r = fight(patch, s, o);
    damage.push(s.enemyFights ? r.A.damage : fight(patch, s, { ...o, endless: true }).A.damage);
    if (r.B.diedAt !== null) kills.push(r.B.diedAt);
  }
  damage.sort((a, b) => a - b);
  kills.sort((a, b) => a - b);
  const m = mean(damage);
  return {
    runs, seed, mean: m, sd: Math.sqrt(mean(damage.map((x) => (x - m) ** 2))), p5: quantile(damage, 0.05), p50: quantile(damage, 0.5), p95: quantile(damage, 0.95),
    ttk: kills.length ? { mean: mean(kills), p5: quantile(kills, 0.05), p95: quantile(kills, 0.95) } : null, killRate: kills.length / runs,
  };
}

// ------------------------------------------------------------------ gold

/** The basic item that sets the gold price of a stat. */
const PRICE_FROM: Partial<Record<ItemStat, number>> = { ad: 1036, ap: 1052, as: 1042, hp: 1028, armor: 1029, mr: 1033, critChance: 1018, haste: 2022 };
export interface GoldEfficiency { cost: number; statGold: number; ratio: number; unpriced: ItemStat[] }
/** What the stats of a build would cost as basic items. Effects and unpriced stats are not in the number. */
export function goldEfficiency(patch: PatchData, items: number[]): GoldEfficiency {
  const unpriced = new Set<ItemStat>();
  let statGold = 0;
  for (const id of items) for (const [k, v] of Object.entries(patch.items[id]?.stats ?? {}) as [ItemStat, number][]) {
    const base = patch.items[PRICE_FROM[k] ?? -1];
    const amount = base?.stats[k];
    if (!base || !amount) { unpriced.add(k); continue; }
    statGold += (v / amount) * base.total;
  }
  const cost = buildCost(patch, items);
  return { cost, statGold, ratio: cost ? statGold / cost : 0, unpriced: [...unpriced] };
}

// ------------------------------------------------------------------ power spikes

/** Order in which abilities are raised when the user did not set ranks (last ability gets the rest). */
export const SKILL_ORDER: Record<string, [Slot, Slot, Slot]> = { Nocturne: ['Q', 'E', 'W'], Volibear: ['W', 'E', 'Q'], Kayn: ['Q', 'W', 'E'], MasterYi: ['Q', 'E', 'W'], Naafiri: ['Q', 'E', 'W'], Warwick: ['Q', 'W', 'E'], Jax: ['Q', 'W', 'E'], Diana: ['Q', 'W', 'E'], Viego: ['Q', 'E', 'W'], JarvanIV: ['Q', 'E', 'W'], Trundle: ['Q', 'W', 'E'], XinZhao: ['Q', 'W', 'E'], Vi: ['Q', 'E', 'W'] };
/** Legal ranks at a level: R at 6/11/16, basic abilities by the order, never above half the level. */
export function ranksAt(level: number, order: [Slot, Slot, Slot] = ['Q', 'E', 'W']): Record<Slot, number> {
  const r: Record<Slot, number> = { Q: 0, W: 0, E: 0, R: 0 };
  for (let l = 1; l <= Math.min(18, level); l++) {
    if (l === 6 || l === 11 || l === 16) { r.R++; continue; }
    if (l <= 3) { r[order[l - 1]]++; continue; }
    const next = order.find((s) => r[s] < Math.min(5, Math.ceil(l / 2)));
    if (next) r[next]++;
  }
  return r;
}
export function rankProblem(level: number, r: Record<Slot, number>): boolean {
  const cap = Math.min(5, Math.ceil(level / 2));
  const ult = level >= 16 ? 3 : level >= 11 ? 2 : level >= 6 ? 1 : 0;
  return r.Q > cap || r.W > cap || r.E > cap || r.R > ult || r.Q + r.W + r.E + r.R > level;
}

export interface Spike { label: string; items: number; level: number; cost: number; /** Damage per second. */ damage: number; ttk: number | null; /** Growth over the step before (0.2 = 20% more damage). */ gain: number; per1000Gold: number | null }
/** The build finished item by item, at the same level. The enemy stands still: who dies first would only add noise. */
export function itemSpikes(patch: PatchData, scenario: Scenario): Spike[] {
  const s = { ...scenario, enemyFights: false };
  const out: Spike[] = [];
  for (let n = 0; n <= s.attacker.items.length; n++) {
    const items = s.attacker.items.slice(0, n);
    const x = { ...s, attacker: { ...s.attacker, items } };
    const r = fight(patch, x, { endless: true });
    const dps = r.A.damage / Math.max(0.001, r.endedAt);
    const cost = buildCost(patch, items);
    const prev = out[n - 1];
    out.push({ label: n ? patch.items[items[n - 1]].name : '', items: n, level: s.attacker.level, cost, damage: dps, ttk: timeToKill(patch, x), gain: prev ? dps / prev.damage - 1 : 0, per1000Gold: prev ? ((dps - prev.damage) * 1000) / Math.max(1, cost - prev.cost) : null });
  }
  return out;
}
/** Same items, every level against an enemy of the same level. */
export function levelSpikes(patch: PatchData, scenario: Scenario): Spike[] {
  const s = { ...scenario, enemyFights: false };
  const out: Spike[] = [];
  const at = (lo: Loadout, level: number): Loadout => ({ ...lo, level, ranks: ranksAt(level, SKILL_ORDER[lo.champion]) });
  for (let level = 1; level <= 18; level++) {
    const x = { ...s, attacker: at(s.attacker, level), enemy: at(s.enemy, level) };
    const r = fight(patch, x, { endless: true });
    const dps = r.A.damage / Math.max(0.001, r.endedAt);
    const prev = out[level - 2];
    out.push({ label: String(level), items: s.attacker.items.length, level, cost: buildCost(patch, s.attacker.items), damage: dps, ttk: timeToKill(patch, x), gain: prev ? dps / prev.damage - 1 : 0, per1000Gold: null });
  }
  return out;
}

/** Stats shown in the build panel, before anything happens in the fight. */
export function statSheet(patch: PatchData, lo: Loadout) {
  const l = fixedStats(patch, lo);
  const c = patch.champions[lo.champion];
  return {
    ad: l.baseAd + l.bonusAd, ap: l.ap, hp: l.baseHp + l.bonusHp, armor: l.baseArmor + l.bonusArmor, mr: l.baseMr + l.bonusMr,
    attackSpeed: attackSpeed(c.as, c.asRatio, l.bonusAs), critChance: Math.min(1, l.critChance), critDamage: l.critDamage, haste: l.haste, lifesteal: l.lifesteal, omnivamp: l.omnivamp, lethality: l.lethality,
    armorPen: 1 - l.armorPen.reduce((s, p) => s * (1 - p), 1),
  };
}
