import assert from 'node:assert/strict';
import test from 'node:test';
import { addXp, boardValue, costToLevel, income, interest, lossDamage, project, sellValue, STRATEGIES, streakGold } from '../../src/intelligence/tft/economy.ts';
import { rulesOf } from '../../src/intelligence/tft/rules.ts';
import { shopChance, shopHits, shopProblem, simulateShop, type ShopInput } from '../../src/intelligence/tft/shop.ts';

const R = rulesOf(19)!;
const near = (a: number, b: number, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test('rules: odds of every level add up to 100', () => {
  for (const [level, odds] of Object.entries(R.odds.value)) assert.equal(odds.reduce((a, b) => a + b, 0), 100, `level ${level}`);
  assert.equal(rulesOf(3), null);
});
test('income: interest steps, cap, streak and win gold', () => {
  assert.deepEqual([0, 9, 10, 49, 50, 99].map((g) => interest(R, g)), [0, 0, 1, 4, 5, 5]);
  assert.deepEqual([0, 2, 3, 4, 5, 6, 9, -5].map((s) => streakGold(R, s)), [0, 0, 1, 1, 2, 3, 3, 2]);
  assert.deepEqual(income(R, 32, 3, true), { base: 5, interest: 3, streak: 1, win: 1, total: 10 });
});
test('levels: XP and gold by hand', () => {
  // Level 6 with 10 of 36 XP: 26 missing = 7 packs = 28 gold, 2 XP over.
  assert.deepEqual(costToLevel(R, { level: 6, xp: 10 }, 7), { xp: 26, buys: 7, gold: 28, left: { level: 7, xp: 2 } });
  // 4 -> 6: 10 + 20 XP = 8 packs.
  assert.equal(costToLevel(R, { level: 4, xp: 0 }, 6)!.gold, 32);
  assert.equal(costToLevel(R, { level: 6, xp: 0 }, 99), null);
  assert.deepEqual(addXp(R, { level: 3, xp: 4 }, 2), { level: 4, xp: 0 });
});
test('value: sale prices and stage damage', () => {
  assert.deepEqual([sellValue(1, 3), sellValue(2, 1), sellValue(2, 2), sellValue(4, 2), sellValue(3, 3)], [9, 2, 5, 11, 26]);
  assert.deepEqual(boardValue([{ cost: 4, stars: 2 }, { cost: 1, stars: 2 }]), { cost: 15, sell: 14, lostBySelling: 1 });
  assert.equal(lossDamage(R, 4, 3), R.stageDamage.value[4]! + 3);
});
test('projection: two rounds by hand', () => {
  const p = project(R, { kind: 'standard', floor: 0, levels: [{ level: 4, at: '2-1' }], rolls: [] }, { start: { round: '2-1', gold: 14, level: 3, xp: 2 }, until: '2-2', results: ['win'], unitGold: 0 });
  // 4 XP for 4 gold makes level 4. 10 gold left: 5 + 1 + 0 + 1.
  assert.equal(p.rows[0]!.endGold, 10); assert.equal(p.rows[0]!.level, 4); assert.equal(p.rows[0]!.income.total, 7);
  assert.equal(p.rows[1]!.startGold, 17); assert.equal(p.rows[1]!.xp, 2); assert.equal(p.interest, 2);
  for (const s of Object.values(STRATEGIES)) {
    const x = project(R, s, { start: { round: '2-1', gold: 10, level: 3, xp: 2 }, until: '5-7', results: ['loss', 'win'], unitGold: 2 });
    assert.ok(x.rows.every((r) => r.endGold >= 0 && r.startGold === r.endGold + r.xpGold + r.rollGold + r.unitGold));
  }
});

const base: ShopInput = { level: 7, cost: 4, owned: 0, taken: 0, takenSameCost: 0, extraUnits: 0, budget: 2, want: 1, freeShop: false };
test('shop: one shop equals the direct formula', () => {
  // One slot, one draw: odds times the share of copies.
  near(shopHits(1, 0.1, { copies: 10, tier: 130 })[1]!, 0.1 / 13);
  // Two slots: miss = sum over slots of the cost, without replacement.
  near(shopHits(2, 0.5, { copies: 1, tier: 2 })[0]!, 0.25 + 0.5 * 0.5 + 0.25 * 0);
  near(shopHits(5, 0.3, { copies: 12, tier: 120 }).reduce((a, b) => a + b, 0), 1);
});
test('shop: gold limits both rolls and copies', () => {
  // 5 gold: one roll leaves 3 gold, which buys no 4-cost.
  assert.equal(shopChance(R, { ...base, budget: 5 }).chance.any, 0);
  const one = shopChance(R, { ...base, budget: 6 }).chance.any;
  const p = R.odds.value[7]![3]! / 100, tier = R.poolCopies.value[4]! * R.poolUnits.value[4]!;
  assert.ok(Math.abs(one - (1 - (1 - (p * R.poolCopies.value[4]!) / tier) ** 5)) < 0.002);
  const more = shopChance(R, { ...base, budget: 40 });
  assert.ok(more.chance.any > one);
  near(more.distribution.reduce((a, b) => a + b, 0), 1);
  assert.ok(more.spent <= 40);
});
test('shop: impossible and unpublished cases are refused, not guessed', () => {
  const none = shopChance(R, { ...base, want: 9, owned: 0, taken: 5, budget: 100 });
  assert.equal(none.expected, null); assert.equal(none.chance.three, 0);
  assert.ok(shopProblem(R, { ...base, cost: 7 }));
  assert.throws(() => shopChance(R, { ...base, cost: 7 }));
  assert.equal(shopChance(R, { ...base, level: 3, budget: 100 }).chance.any, 0);
});
test('shop: the simulation agrees with the exact chance and repeats with the same seed', () => {
  const exact = shopChance(R, { ...base, level: 8, owned: 1, taken: 2, takenSameCost: 20, want: 3, budget: 50 });
  const run = (runs: 100 | 1000 | 10000, seed: number) => simulateShop(R, { level: 8, targets: [{ name: 'a', cost: 4, owned: 1, taken: 2, want: 3 }], takenSameCost: { 4: 20 }, extraUnits: {}, budget: 50, freeShop: false, seed, runs });
  const sim = run(10000, 7);
  assert.ok(Math.abs(sim.targets[0]!.chance - exact.chance.two!) < 0.02, `${sim.targets[0]!.chance} vs ${exact.chance.two}`);
  assert.ok(Math.abs(sim.gold.mean - exact.spent) < 0.6);
  assert.deepEqual(run(100, 3), run(100, 3));
  assert.notDeepEqual(run(100, 3), run(100, 4));
  const w = (r: { interval: { low: number; high: number } }) => r.interval.high - r.interval.low;
  assert.ok(w(run(100, 1).all) > w(run(10000, 1).all));
  assert.throws(() => run(50 as 100, 1));
});
test('shop: expected rerolls match a long simulation', () => {
  const e = shopChance(R, { ...base, level: 8, want: 3 }).expected!;
  const s = simulateShop(R, { level: 8, targets: [{ name: 'a', cost: 4, owned: 0, taken: 0, want: 3 }], takenSameCost: {}, extraUnits: {}, budget: 400, freeShop: false, seed: 11, runs: 10000 });
  assert.ok(Math.abs(s.rerolls.mean - e.rerolls) < 0.6, `${s.rerolls.mean} vs ${e.rerolls}`);
});
test('plans: rolling waits for the level of the plan', () => {
  const p = project(R, STRATEGIES.fast8, { start: { round: '2-1', gold: 10, level: 3, xp: 2 }, until: '5-7', results: ['loss', 'win'], unitGold: 3 });
  assert.ok(p.reached[8]);
  for (const r of p.rows) assert.ok(r.rerolls === 0 || r.level >= 8, r.round);
  assert.ok(p.rerolls > 0);
});
