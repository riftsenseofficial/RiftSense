import type { SetRules } from './types.ts';

/** Gold, XP and value arithmetic of one set. Every function gets the rules, none knows a number itself. */

export interface Round { stage: number; round: number }
export const roundKey = (r: Round): string => `${r.stage}-${r.round}`;
export const parseRound = (s: string): Round | null => {
  const m = /^([1-9])-([1-7])$/.exec(s.trim());
  return m ? { stage: Number(m[1]), round: Number(m[2]) } : null;
};
export const compareRounds = (a: Round, b: Round): number => a.stage - b.stage || a.round - b.round;
/** Stage 1 is shorter; the plans start at 2-1, where the first real decisions are. */
export const nextRound = (rules: SetRules, r: Round): Round => (r.round >= (r.stage === 1 ? 4 : rules.roundsPerStage) ? { stage: r.stage + 1, round: 1 } : { stage: r.stage, round: r.round + 1 });

export const interest = (rules: SetRules, gold: number): number => Math.min(rules.maxInterest, Math.max(0, Math.floor(gold / rules.interestStep)));
/** `streak`: rounds won (positive) or lost (negative) in a row. */
export const streakGold = (rules: SetRules, streak: number): number => rules.streak.value.filter((s) => Math.abs(streak) >= s.from).reduce((a, s) => Math.max(a, s.gold), 0);
export interface Income { base: number; interest: number; streak: number; win: number; total: number }
export function income(rules: SetRules, gold: number, streak: number, won: boolean): Income {
  const x = { base: rules.baseIncome, interest: interest(rules, gold), streak: streakGold(rules, streak), win: won ? rules.winGold : 0 };
  return { ...x, total: x.base + x.interest + x.streak + x.win };
}

export interface LevelState { level: number; xp: number }
export function addXp(rules: SetRules, s: LevelState, xp: number): LevelState {
  let { level, xp: have } = s;
  have += xp;
  while (level < rules.maxLevel && have >= rules.xpToNext.value[level]!) { have -= rules.xpToNext.value[level]!; level++; }
  return { level, xp: level >= rules.maxLevel ? 0 : have };
}
export interface LevelCost { xp: number; buys: number; gold: number; left: LevelState }
/** Gold for a level, bought in the game's packs. Null above the highest level. */
export function costToLevel(rules: SetRules, from: LevelState, level: number): LevelCost | null {
  if (level > rules.maxLevel) return null;
  let xp = -from.xp;
  for (let l = from.level; l < level; l++) xp += rules.xpToNext.value[l]!;
  xp = Math.max(0, xp);
  if (from.level >= level) xp = 0;
  const buys = Math.ceil(xp / rules.xpPerBuy);
  return { xp, buys, gold: buys * rules.xpBuyCost, left: addXp(rules, from, buys * rules.xpPerBuy) };
}

export const copiesOf = (stars: number): number => 3 ** (stars - 1);
export const buyCost = (cost: number, stars = 1): number => cost * copiesOf(stars);
/** One-cost units and one-star units give everything back, the others one gold less. */
export const sellValue = (cost: number, stars: number): number => buyCost(cost, stars) - (cost > 1 && stars > 1 ? 1 : 0);
export interface OwnedUnit { cost: number; stars: number }
export function boardValue(units: OwnedUnit[]): { cost: number; sell: number; lostBySelling: number } {
  const cost = units.reduce((a, u) => a + buyCost(u.cost, u.stars), 0);
  const sell = units.reduce((a, u) => a + sellValue(u.cost, u.stars), 0);
  return { cost, sell, lostBySelling: cost - sell };
}

/** Health lost in one lost round; null when the stage is not in the rules. */
export const lossDamage = (rules: SetRules, stage: number, unitsLeft: number): number | null => {
  const base = rules.stageDamage.value[stage];
  return base === undefined ? null : base + unitsLeft;
};

// ------------------------------------------------------------------ strategies

export type StrategyKind = 'standard' | 'fast8' | 'fast9' | 'slow_roll' | 'reroll' | 'economy' | 'tempo';
export interface Strategy {
  kind: StrategyKind;
  /** First round at which a level is bought, if gold allows. Missing level = only passive XP. */
  levels: { level: number; at: string }[];
  /** Rolls gold above `keep` each round from `from` on, while at `level` or higher. */
  rolls: { from: string; to: string | null; keep: number }[];
  /** Never goes under this gold for levels before the roll-down. */
  floor: number;
}
/**
 * Editable templates, not advice for a patch: common timings written down as a starting point.
 * They hold for every set until the user (or a later set) gives its own.
 */
export const STRATEGIES: Record<StrategyKind, Strategy> = {
  standard: { kind: 'standard', floor: 0, levels: [{ level: 4, at: '2-1' }, { level: 5, at: '2-5' }, { level: 6, at: '3-2' }, { level: 7, at: '4-1' }, { level: 8, at: '4-5' }], rolls: [{ from: '4-5', to: null, keep: 10 }] },
  fast8: { kind: 'fast8', floor: 20, levels: [{ level: 4, at: '2-1' }, { level: 5, at: '2-5' }, { level: 6, at: '3-2' }, { level: 7, at: '3-5' }, { level: 8, at: '4-2' }], rolls: [{ from: '4-2', to: null, keep: 0 }] },
  fast9: { kind: 'fast9', floor: 10, levels: [{ level: 4, at: '2-1' }, { level: 6, at: '3-2' }, { level: 7, at: '3-5' }, { level: 8, at: '4-2' }, { level: 9, at: '5-1' }], rolls: [{ from: '5-1', to: null, keep: 0 }] },
  slow_roll: { kind: 'slow_roll', floor: 50, levels: [{ level: 4, at: '2-1' }, { level: 5, at: '2-5' }, { level: 6, at: '3-2' }], rolls: [{ from: '3-2', to: null, keep: 50 }] },
  reroll: { kind: 'reroll', floor: 0, levels: [{ level: 4, at: '2-1' }, { level: 5, at: '2-5' }], rolls: [{ from: '3-1', to: '3-1', keep: 10 }, { from: '3-2', to: null, keep: 50 }] },
  economy: { kind: 'economy', floor: 50, levels: [{ level: 6, at: '3-2' }, { level: 7, at: '4-1' }, { level: 8, at: '4-2' }], rolls: [{ from: '4-5', to: null, keep: 50 }] },
  tempo: { kind: 'tempo', floor: 0, levels: [{ level: 4, at: '2-1' }, { level: 5, at: '2-3' }, { level: 6, at: '2-5' }, { level: 7, at: '3-3' }], rolls: [{ from: '3-2', to: '3-5', keep: 20 }] },
};

export interface ProjectionInput {
  start: { round: string; gold: number; level: number; xp: number };
  until: string;
  /** Assumed result of each round; the last one repeats. */
  results: ('win' | 'loss')[];
  /** Gold spent on units each round, on average. */
  unitGold: number;
  /** Enemy units left after a lost round, for the health line. */
  enemyLeft?: number;
}
export interface ProjectionRow {
  round: string; startGold: number; xpGold: number; rollGold: number; unitGold: number; endGold: number;
  level: number; xp: number; xpToNext: number | null; income: Income; rerolls: number;
  /** Health after the round under the assumed results. */
  health: number;
}
export interface Projection { rows: ProjectionRow[]; rerolls: number; interest: number; missedInterest: number; spent: number; reached: Record<number, string> }

/**
 * Plays a plan forward: spend, then the fight, then income and passive XP. The results of the fights are
 * the user's assumption, so this compares plans with each other; it does not predict a match.
 */
export function project(rules: SetRules, s: Strategy, i: ProjectionInput): Projection {
  let r = parseRound(i.start.round);
  const end = parseRound(i.until);
  if (!r || !end || compareRounds(r, end) > 0) throw new Error('the rounds of the plan are not valid');
  let gold = i.start.gold, state: LevelState = { level: i.start.level, xp: i.start.xp }, streak = 0, health = rules.playerHealth;
  const rows: ProjectionRow[] = [], reached: Record<number, string> = {};
  const levels = s.levels.map((l) => ({ level: l.level, at: parseRound(l.at)! }));
  for (let n = 0; compareRounds(r, end) <= 0; n++) {
    const startGold = gold;
    const unitGold = Math.min(gold, i.unitGold);
    gold -= unitGold;
    let xpGold = 0;
    for (const l of levels.filter((x) => compareRounds(x.at, r!) <= 0 && x.level > state.level).sort((a, b) => a.level - b.level)) {
      const c = costToLevel(rules, state, l.level);
      // The floor protects interest until the plan's last level.
      const floor = l.level === levels[levels.length - 1]!.level ? 0 : s.floor;
      if (!c || gold - c.gold < floor) break;
      gold -= c.gold; xpGold += c.gold; state = c.left;
    }
    const roll = s.rolls.find((x) => compareRounds(parseRound(x.from)!, r!) <= 0 && (x.to === null || compareRounds(parseRound(x.to)!, r!) >= 0));
    // A plan that rolls at a level saves until it has that level.
    const behind = roll !== undefined && levels.some((l) => l.level > state.level && compareRounds(l.at, parseRound(roll.from)!) <= 0);
    const rerolls = roll && !behind ? Math.max(0, Math.floor((gold - roll.keep) / rules.rerollCost)) : 0;
    const rollGold = rerolls * rules.rerollCost;
    gold -= rollGold;
    if (!reached[state.level]) reached[state.level] = roundKey(r);
    const won = (i.results[Math.min(n, i.results.length - 1)] ?? 'loss') === 'win';
    streak = won ? Math.max(1, streak + 1) : Math.min(-1, streak - 1);
    if (!won) health = Math.max(0, health - (lossDamage(rules, r.stage, i.enemyLeft ?? 3) ?? 0));
    const inc = income(rules, gold, streak, won);
    rows.push({ round: roundKey(r), startGold, xpGold, rollGold, unitGold, endGold: gold, level: state.level, xp: state.xp, xpToNext: state.level < rules.maxLevel ? rules.xpToNext.value[state.level]! : null, income: inc, rerolls, health });
    gold += inc.total;
    state = addXp(rules, state, rules.passiveXp);
    r = nextRound(rules, r);
  }
  const got = rows.reduce((a, x) => a + x.income.interest, 0);
  return { rows, reached, rerolls: rows.reduce((a, x) => a + x.rerolls, 0), interest: got, missedInterest: rows.length * rules.maxInterest - got, spent: rows.reduce((a, x) => a + x.xpGold + x.rollGold + x.unitGold, 0) };
}
