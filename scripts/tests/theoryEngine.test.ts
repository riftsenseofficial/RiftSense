import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fight, type FightResult, type LogEntry, type SimOptions } from '../../src/intelligence/theory/engine.ts';
import { atLevel, attackSpeed, critAverage, effectiveHealth, effectiveResist, growth, mitigation, stackPercent, withHaste } from '../../src/intelligence/theory/formula.ts';
import { ITEMS } from '../../src/intelligence/theory/items.ts';
import { RUNES } from '../../src/intelligence/theory/runes.ts';
import { KITS } from '../../src/intelligence/theory/champions.ts';
import { DEFAULT_PROGRESS, type Loadout, type PatchData, type RunePage, type Scenario } from '../../src/intelligence/theory/types.ts';

/*
 * Reference calculations, worked out by hand from the numbers in the game (patch 16.24).
 * The target has 100 armor and 100 magic resist, so physical and magic damage is halved; true damage is not.
 * Garen has no kit here: he only does basic attacks, which isolates items and runes.
 * Garen level 1: 69 AD. Level 18: 69 + 17 x 4.5 = 145.5 AD.
 */
const load = (v: string): PatchData => JSON.parse(fs.readFileSync(new URL(`../../src/intelligence/theory/patches/${v}.json`, import.meta.url), 'utf8'));
const P = load('16.24');
const near = (a: number, b: number, msg = '', eps = 0.02) => assert.ok(Math.abs(a - b) <= eps, `${msg}: got ${a}, expected ${b}`);

const page = (...ids: number[]): RunePage => ({ primary: 8000, keystone: ids[0] ?? 0, minors: ids.slice(1), secondary: 0, secondaryMinors: [], shards: [] });
const lo = (champion: string, level: number, o: Partial<Loadout> = {}): Loadout => ({ champion, level, ranks: { Q: 0, W: 0, E: 0, R: 0 }, items: [], runes: null, progress: DEFAULT_PROGRESS, ...o });
const T = { hp: 10000, bonusHp: 0, armor: 100, mr: 100 };
interface O extends Partial<Omit<Scenario, 'attacker' | 'enemy'>> { enemy?: Loadout }
const scene = (attacker: Loadout, o: O = {}): Scenario => ({ enemy: lo('Garen', 1), target: T, seconds: 10, enemyFights: false, crowdControl: true, uptime: 1, useUltimate: true, ...o, attacker });
const run = (attacker: Loadout, o: O = {}, sim: SimOptions = {}): FightResult => fight(P, scene(attacker, o), { log: true, ...sim });
const garen = (items: number[] = [], level = 1, o: Partial<Loadout> = {}) => lo('Garen', level, { items, ...o });
const hits = (r: FightResult, label: string, side = 'A', kind?: string): LogEntry[] => r.log.filter((l) => l.side === side && l.label === label && l.kind !== 'cast' && l.kind !== 'control' && (!kind || l.kind === kind));
const amounts = (r: FightResult, label: string, side = 'A', kind?: string) => hits(r, label, side, kind).map((l) => l.amount);

// ------------------------------------------------------------------ formulas
test('growth: 0 at level 1, 17 at level 18, 0.72 for the first level', () => {
  near(growth(1), 0); near(growth(2), 0.72); near(growth(18), 17);
  near(atLevel(62, 3, 11), 62 + 3 * 10 * (0.7025 + 0.175), 'Nocturne AD at 11');
});
test('resistances: positive, negative and zero', () => {
  near(mitigation(100), 0.5); near(mitigation(0), 1); near(mitigation(50), 2 / 3); near(mitigation(-50), 2 - 100 / 150);
});
test('order: flat reduction, % reduction, % penetration, lethality', () => {
  // 200 - 20 = 180; x0.7 = 126; x0.65 = 81.9; -18 = 63.9
  near(effectiveResist(200, { flatReduction: 20, percentReduction: 0.3, percentPen: 0.35, flatPen: 18 }), 63.9);
  near(effectiveResist(10, { flatPen: 18 }), 0, 'lethality stops at 0');
  near(effectiveResist(-20, { percentPen: 0.5, flatPen: 10 }), -20, 'penetration does nothing below 0');
  near(effectiveResist(10, { flatReduction: 30 }), -20, 'reduction can go below 0');
  near(stackPercent([0.35, 0.3]), 0.545);
});
test('attack speed, cap, slow and haste', () => {
  near(attackSpeed(0.721, 0.721, 0.5), 1.0815); near(attackSpeed(0.625, 0.7, 1), 1.325, 'ratio differs from base');
  near(attackSpeed(0.7, 0.7, 10), 3.003); near(attackSpeed(0.7, 0.7, 0, 0.9), 0.2); near(attackSpeed(1, 1, 0, 0.2), 0.8);
  near(withHaste(10, 100), 5); near(withHaste(12, 20), 10);
});
test('critical strikes on average and effective health', () => { near(critAverage(0.5, 2.3), 1.65); near(critAverage(1.4, 2), 2); near(effectiveHealth(2000, 100), 4000); });

// ------------------------------------------------------------------ basic attacks
test('basic attack: 69 AD into 100 armor is 34.5, windup and interval from attack speed', () => {
  const r = run(garen());
  const a = hits(r, 'attack');
  near(a[0].amount, 34.5);
  const c = P.champions.Garen;
  near(a[0].t, c.windup! / c.as, 'first hit after the windup', 0.001);
  near(a[1].t - a[0].t, 1 / c.as, 'interval', 0.001);
});
test('uptime lowers the number of attacks', () => { const full = run(garen()).A.attacks; const half = run(garen(), { uptime: 0.5 }).A.attacks; assert.ok(half <= full / 2 + 1 && half < full); });
test('Infinity Edge: 25% chance and 230% damage; average, lowest and highest', () => {
  const ad = 69 + P.items[3031].stats.ad!;
  near(P.items[3031].stats.critDamage!, 0.3);
  near(amounts(run(garen([3031])), 'attack')[0], (ad * (1 + 0.25 * 1.3)) / 2, 'average');
  near(amounts(run(garen([3031]), {}, { crit: 'min' }), 'attack')[0], ad / 2, 'min');
  near(amounts(run(garen([3031]), {}, { crit: 'max' }), 'attack')[0], (ad * 2.3) / 2, 'max');
});
test('random critical strikes: same seed same fight, the long run meets the average', () => {
  const one = run(garen([3031]), {}, { crit: 'random', seed: 7 });
  assert.deepEqual(one.log, run(garen([3031]), {}, { crit: 'random', seed: 7 }).log);
  let sum = 0;
  for (let i = 1; i <= 400; i++) sum += run(garen([3031]), {}, { crit: 'random', seed: i * 7919 }).A.damage;
  const mean = run(garen([3031])).A.damage;
  assert.ok(Math.abs(sum / 400 / mean - 1) < 0.02, `${sum / 400} vs ${mean}`);
});
test('lethality and percent penetration in a fight', () => {
  // Youmuu: +55 AD, 18 lethality. 100 - 18 = 82 armor.
  near(amounts(run(garen([3142])), 'attack')[0], (124 * 100) / 182);
  // Serylda (35%) with Youmuu: 100 x 0.65 - 18 = 47. AD 69 + 55 + 45.
  near(amounts(run(garen([3142, 6694])), 'attack')[0], (169 * 100) / 147);
});
test('lifesteal heals from damage after armor; Grievous Wounds cut it by 40%', () => {
  // Bloodthirster: 149 AD, 15%: 74.5 x 0.15 = 11.175. The attacker must be hurt first, so the enemy fights.
  const enemy = lo('Garen', 18);
  const r = run(garen([3072], 18), { enemy, enemyFights: true });
  const first = hits(r, 'lifesteal').find((l) => l.t > hits(r, 'attack', 'B')[0].t)!;
  const dealt = hits(r, 'attack').find((l) => l.t === first.t)!;
  near(first.amount, dealt.amount * 0.15);
  const w = run(garen([3072], 18), { enemy: { ...enemy, items: [3033] }, enemyFights: true });
  const h = hits(w, 'lifesteal').find((l) => l.t > hits(w, 'attack', 'B')[0].t)!;
  near(h.amount, hits(w, 'attack').find((l) => l.t === h.t)!.amount * 0.15 * 0.6);
});

// ------------------------------------------------------------------ items: one hand calculation each
const item = (id: number) => P.items[id].stats;
const G18 = 145.5;
const ITEM_CASES: Record<number, () => void> = {
  3153: () => { near(amounts(run(garen([3153])), 'Blade of the Ruined King')[0], (10000 * 0.09) / 2, '9% of 10000 current health'); },
  6672: () => {
    const r = run(garen([6672]));
    const third = hits(r, 'attack')[2].t;
    const k = hits(r, 'Kraken Slayer');
    near(k[0].t, third, 'third attack');
    const lost = 1 - (10000 - 3 * ((69 + 45) / 2)) / 10000;
    near(k[0].amount, (150 * (1 + 0.75 * lost)) / 2);
  },
  6675: () => {
    // Kayn Q rank 1: 7 s cooldown. Attacks take off 15% of what is left.
    const q = (items: number[]) => { const r = run(lo('Kayn', 9, { items, ranks: { Q: 1, W: 0, E: 0, R: 0 } }), { seconds: 12 }); return { casts: r.log.filter((l) => l.kind === 'cast' && l.label === 'Q').map((l) => l.t), hits: hits(r, 'attack').map((l) => l.t) }; };
    const x = q([6675]);
    let ready = 7;
    for (const t of x.hits) if (t < ready) ready = t + (ready - t) * 0.85;
    assert.ok(x.casts[1] - 0.15 >= ready - 1e-6 && x.casts[1] < ready + 1.2, `${x.casts[1]} vs ${ready}`);
    assert.ok(q([3046]).casts[1] > x.casts[1] + 1);
  },
  3036: () => { near(amounts(run(garen([3036]), { target: { ...T, bonusHp: 750 } }, { crit: 'min' }), 'attack')[0], (104 * 1.075 * 100) / 165, 'half of 15%, 100 x 0.65 armor'); },
  3071: () => {
    const a = amounts(run(garen([3071])), 'attack');
    near(a[0], 114 / 2, 'first hit without its own stack'); near(a[1], (114 * 100) / 194); near(a[2], (114 * 100) / 188);
    near(amounts(run(garen([3071]), { seconds: 14 }), 'attack')[6], (114 * 100) / 170, '5 stacks = 30%');
  },
  3033: () => assert.ok(run(garen([3033], 18), { enemy: lo('Garen', 18, { items: [3072] }), target: {}, enemyFights: true }).B.healing < run(garen([3046], 18), { enemy: lo('Garen', 18, { items: [3072] }), target: {}, enemyFights: true }).B.healing),
  6609: () => assert.ok(run(garen([6609], 18), { enemy: lo('Garen', 18, { items: [3072] }), target: {}, enemyFights: true }).B.healing < run(garen([3046], 18), { enemy: lo('Garen', 18, { items: [3072] }), target: {}, enemyFights: true }).B.healing),
  3075: () => { const r = run(garen(), { enemy: lo('Garen', 1, { items: [3075] }), target: {} }); near(amounts(r, 'Thornmail', 'B')[0], (20 + 7.5) * mitigation(32), '20 + 10% of 75 bonus armor', 0.3); },
  3053: () => {
    near(amounts(run(garen([3053])), 'attack')[0], (69 * 1.5) / 2, 'half of base AD');
    const r = run(garen([], 18), { enemy: lo('Garen', 1, { items: [3053] }), target: {}, seconds: 40 });
    near(amounts(r, "Sterak's Gage", 'B', 'shield')[0], 240, '60% of 400 bonus health');
  },
  3156: () => { const r = run(lo('Volibear', 18, { ranks: { Q: 0, W: 0, E: 5, R: 0 }, items: [3115, 3165, 3089] }), { enemy: lo('Garen', 1, { items: [3156] }), target: {}, seconds: 20 }); near(amounts(r, 'Maw of Malmortius', 'B', 'shield')[0], 200 + 1.5 * 60); },
  6673: () => { const r = run(garen([], 18), { enemy: lo('Garen', 1, { items: [6673] }), target: {}, seconds: 20 }); near(amounts(r, 'Immortal Shieldbow', 'B', 'shield')[0], 400); },
  3748: () => { const r = run(garen([3748])); const hp = P.champions.Garen.hp + 600; const a = amounts(r, 'Titanic Hydra'); near(a[0], (hp * 0.01) / 2); near(a[1], (hp * 0.05) / 2, 'active added'); near(hits(r, 'attack')[1].t - hits(r, 'attack')[0].t, P.champions.Garen.windup! / P.champions.Garen.as, 'attack reset', 0.001); },
  3074: () => { const r = run(garen([3074]), { seconds: 9 }); near(amounts(r, 'Ravenous Hydra')[0], (134 * 0.8) / 2); near(hits(r, 'Ravenous Hydra').length, 1, 'cooldown 10 s'); },
  6698: () => near(amounts(run(garen([6698])), 'Profane Hydra')[0], (124 * 0.8 * 100) / 182),
  6631: () => near(amounts(run(garen([6631])), 'Stridebreaker')[0], (109 * 0.8) / 2),
  6610: () => { const a = amounts(run(garen([6610])), 'attack'); near(a[0], (109 * 1.6) / 2, 'critical strike at 80%'); near(a[1], 109 / 2); },
  3078: () => { const r = run(lo('Kayn', 1, { items: [3078], ranks: { Q: 1, W: 0, E: 0, R: 0 } }), { seconds: 3 }); near(amounts(r, 'Trinity Force')[0], (68 * 2) / 2, '200% base AD'); near(hits(r, 'Trinity Force').length, 1, 'once per cast'); },
  6662: () => near(amounts(run(lo('Kayn', 1, { items: [6662], ranks: { Q: 1, W: 0, E: 0, R: 0 } }), { seconds: 3 }), 'Iceborn Gauntlet')[0], (68 * 1.5) / 2),
  3508: () => near(amounts(run(lo('Kayn', 1, { items: [3508], ranks: { Q: 1, W: 0, E: 0, R: 0 } }), { seconds: 3 }), 'Essence Reaver')[0], (68 * 1.25 + 12.5) / 2, '125% base AD + 50 x 25%'),
  3091: () => near(amounts(run(garen([3091])), "Wit's End")[0], 22.5),
  3115: () => near(amounts(run(garen([3115])), "Nashor's Tooth")[0], (15 + 0.15 * 80) / 2),
  3124: () => {
    const r = run(garen([3124]), { seconds: 12 });
    near(amounts(r, "Guinsoo's Rageblade")[0], 15);
    const t = hits(r, 'attack').map((l) => l.t);
    const c = P.champions.Garen;
    near(t[5] - t[4], 1 / (c.as + c.asRatio * (0.25 + 0.32)), '4 stacks', 0.06);
    const perHit = t.map((x) => hits(r, "Guinsoo's Rageblade").filter((l) => l.t === x).length);
    assert.deepEqual(perHit.slice(0, 8), [1, 1, 1, 1, 1, 1, 2, 1], 'every third attack at full stacks');
  },
  3302: () => { const a = run(garen([3302])); near(amounts(a, 'Terminus')[0], (30 + 3) / 2); near(amounts(a, 'attack')[1], 99 / 2, 'Light first'); near(amounts(a, 'attack')[2], (99 * 100) / 190, 'one Dark stack: 10%'); },
  6333: () => { const r = run(garen(), { enemy: lo('Garen', 1, { items: [6333] }), seconds: 0.6 }); near(amounts(r, 'attack')[0], 34.5 * 0.7); const long = run(garen(), { enemy: lo('Garen', 1, { items: [6333] }), seconds: 1.4 }); near(hits(long, 'attack', 'A', 'dot')[0].amount, (34.5 * 0.3) / 3); },
  6692: () => { const r = run(garen([6692])); near(hits(r, 'Eclipse', 'A', 'proc')[0].t, hits(r, 'attack')[1].t, 'second attack'); near(amounts(r, 'Eclipse', 'A', 'proc')[0], 400); near(amounts(r, 'Eclipse', 'A', 'shield')[0], 150 + 0.4 * 60); },
  3072: () => { const r = run(garen([3072])); assert.equal(hits(r, 'lifesteal').length, 0, 'full health'); const e = run(garen([3072], 18), { enemy: lo('Garen', 18), enemyFights: true, seconds: 20 }); assert.ok(e.A.shielding >= 0); const f = run(garen([3072], 18), { enemy: lo('Garen', 1, { items: [3047] }), enemyFights: true, seconds: 10 }); assert.ok(f.A.shielding > 0, 'overheal became a shield'); },
  3073: () => { const v = (items: number[]) => hits(run(lo('Volibear', 6, { items, ranks: { Q: 0, W: 0, E: 0, R: 1 } }), { seconds: 5 }), 'attack').length; assert.ok(v([3073]) > v([2501])); },
  2512: () => {
    const N = (o: SimOptions) => run(lo('Volibear', 6, { items: [2512], ranks: { Q: 0, W: 0, E: 0, R: 1 } }), { seconds: 6 }, o);
    const ad = atLevel(65, 3.5, 6);
    near(amounts(N({ crit: 'min' }), 'attack')[0], (ad * 1.6) / 2, 'forced critical strike at 80%'); near(amounts(N({ crit: 'min' }), 'attack')[3], ad / 2, 'only three attacks');
    near(amounts(N({ crit: 'max' }), 'attack')[0], (ad * 2) / 2); near(amounts(N({ crit: 'max' }), 'Fiendhunter Bolts')[0], ad * 2 * 0.15);
  },
  3032: () => { near(amounts(run(garen([3032])), 'attack')[0], (119 * 1.25) / 2, '25% chance when fully stacked'); near(amounts(run(garen([3032], 1, { progress: { ...DEFAULT_PROGRESS, yunTal: 0 } })), 'attack')[0], 119 / 2); const t = hits(run(garen([3032])), 'attack').map((l) => l.t); const c = P.champions.Garen; near(t[2] - t[1], 1 / (c.as + c.asRatio * 0.75), 'Flurry', 0.001); },
  2520: () => { const r = run(lo('Kayn', 1, { items: [2520], ranks: { Q: 1, W: 0, E: 0, R: 0 } })); near(amounts(r, 'Bastionbreaker')[0], 40 + 1.5 * 18); near(hits(r, 'Bastionbreaker').length, 1); },
  3095: () => { near(amounts(run(garen([3095])), 'Stormrazor')[0], 50); near(hits(run(garen([3095])), 'Stormrazor').length, 1); },
  3094: () => near(amounts(run(garen([3094])), 'Rapid Firecannon')[0], 20),
  3087: () => near(amounts(run(garen([3087])), 'Statikk Shiv')[0], 30),
  6699: () => { const r = run(garen([6699])); near(amounts(r, 'attack')[0], (124 * 100) / 190); near(amounts(r, 'Voltaic Cyclosword')[0], (800 * 100) / 175, '8%, already with 25 lethality'); near(amounts(r, 'attack')[1], (124 * 100) / 175); },
  3161: () => {
    // Kayn Q: 75 + 0.85 x 45 twice; the second hit of the same cast already has one stack.
    const q = amounts(run(lo('Kayn', 1, { items: [3161], ranks: { Q: 1, W: 0, E: 0, R: 0 } })), 'Reaping Slash');
    near(q[0], (75 + 38.25) / 2); near(q[1], ((75 + 38.25) * 1.03) / 2);
  },
  3814: () => { const r = run(lo('Kayn', 1, { ranks: { Q: 1, W: 0, E: 0, R: 0 } }), { enemy: lo('Garen', 1, { items: [3814] }), seconds: 9 }); assert.ok(hits(r, 'Reaping Slash')[0].t > 6, 'first ability blocked'); },
  6695: () => { const s = (items: number[]) => run(garen(items, 18), { enemy: lo('Garen', 1, { items: [6673] }), target: {}, seconds: 20 }); near(amounts(s([6695]), 'Immortal Shieldbow', 'B', 'shield')[0], 200, 'halved'); },
  3110: () => { const t = hits(run(garen(), { enemy: lo('Garen', 1, { items: [3110] }) }), 'attack').map((l) => l.t); near(t[1] - t[0], 1 / (P.champions.Garen.as * 0.8), '20% slower', 0.001); },
  8020: () => near(amounts(run(garen([8020, 3091])), "Wit's End")[0], (45 * 1.12) / 2),
  3143: () => near(amounts(run(garen([3031]), { enemy: lo('Garen', 1, { items: [3143] }) }, { crit: 'max' }), 'attack')[0], ((69 + item(3031).ad!) * 2.3 * 0.7) / 2),
  3047: () => near(amounts(run(garen(), { enemy: lo('Garen', 1, { items: [3047] }) }), 'attack')[0], 34.5 * 0.9),
  6665: () => { const r = run(garen(), { enemy: lo('Garen', 1, { items: [6665] }), target: {}, seconds: 8 }); const armor = P.champions.Garen.armor; const a = hits(r, 'attack'); near(a[0].amount, 69 * mitigation(armor + 45)); near(a.at(-1)!.amount, 69 * mitigation(armor + 45 * 1.3)); },
  3065: () => { const heal = (items: number[]) => { const r = run(lo('Garen', 18, { items: [3072, ...items] }), { enemy: lo('Garen', 18), enemyFights: true }); const h = hits(r, 'lifesteal').find((l) => l.t > 2)!; return h.amount / hits(r, 'attack').find((l) => l.t === h.t)!.amount; }; near(heal([3065]), 0.15 * 1.25, '', 0.001); },
  3068: () => { const r = run(garen([3068])); near(amounts(r, 'Immolate')[0], (20 + 0.015 * 350) / 2); near(hits(r, 'Immolate')[1].t - hits(r, 'Immolate')[0].t, 1); },
  6664: () => near(amounts(run(garen([6664])), 'Immolate')[0], (15 + 0.01 * 400) / 2),
  2504: () => near(amounts(run(garen([2504])), 'Kaenic Rookern', 'A', 'shield')[0], (P.champions.Garen.hp + 400) * 0.15),
  2501: () => near(amounts(run(garen([2501])), 'attack')[0], (109 + 0.025 * 550) / 2, 'full health'),
  2502: () => { const r = run(garen([2502])); near(amounts(r, 'Unending Despair', 'A', 'proc')[0], (0.03 * 400) / 2); near(hits(r, 'Unending Despair', 'A', 'proc')[0].t, 4); },
  3084: () => { const r = run(garen([3084])); const h = hits(r, 'Heartsteel'); assert.ok(h[0].t >= 3); near(h[0].amount, (70 + 0.06 * (P.champions.Garen.hp + 900)) / 2); near(r.A.hpMax, P.champions.Garen.hp + 900 + h[0].amount * 2 * 0.1); },
  3083: () => near(run(garen([3083])).A.hpMax, P.champions.Garen.hp + 1120),
  3181: () => { const r = run(garen([3181]), { seconds: 12 }); near(hits(r, 'Hullbreaker')[0].t, hits(r, 'attack')[4].t, 'fifth attack'); near(amounts(r, 'Hullbreaker')[0], (1.2 * 69 + 0.05 * (P.champions.Garen.hp + 500)) / 2); },
  6676: () => { const r = run(garen([6676]), { target: { ...T, hp: 1000 }, seconds: 60 }, { crit: 'min' }); assert.ok(r.B.diedAt! > 0); assert.ok(hits(r, 'The Collector')[0].amount < 50, 'only the last 5%'); },
  3742: () => { const r = run(garen([3742])); near(amounts(r, "Dead Man's Plate")[0], (69 + 40) / 2); near(hits(r, "Dead Man's Plate").length, 1); },
  3146: () => near(amounts(run(garen([3146])), 'Hextech Gunblade')[0], (175 + 0.3 * 80) / 2),
};
for (const [id, check] of Object.entries(ITEM_CASES)) test(`item ${P.items[id].name}`, check);

// ------------------------------------------------------------------ runes
const withRunes = (ids: number[], level = 1, o: Partial<Loadout> = {}) => garen([], level, { runes: page(...ids), ...o });
const RUNE_CASES: Record<number, () => void> = {
  8005: () => { const r = run(withRunes([8005])); near(hits(r, 'Press the Attack')[0].t, hits(r, 'attack')[2].t); near(amounts(r, 'Press the Attack')[0], 20); near(amounts(r, 'attack')[3], 34.5 * 1.08); near(amounts(r, 'attack')[2], 34.5, 'the third hit itself is not raised'); },
  8008: () => {
    const r = run(withRunes([8008]), { seconds: 14 });
    const t = hits(r, 'attack').map((l) => l.t);
    const c = P.champions.Garen;
    near(t[7] - t[6], 1 / (c.as + c.asRatio * 0.36), '6 x 6%', 0.001);
    near(hits(r, 'Lethal Tempo')[0].t, t[6], 'seventh attack'); near(amounts(r, 'Lethal Tempo')[0], (9 * 1.36) / 2);
  },
  8010: () => { const a = amounts(run(withRunes([8010]), { seconds: 14 }), 'attack'); near(a[1], (69 + 2 * 1.8 * 0.6) / 2); near(a[6], (69 + 12 * 1.8 * 0.6) / 2, '12 stacks'); near(a[8], a[6], 'no more'); },
  9923: () => { const r = run(withRunes([9923])); near(amounts(r, 'Hail of Blades')[0], 2); near(hits(r, 'Hail of Blades').length, 3); const t = hits(r, 'attack').map((l) => l.t); const c = P.champions.Garen; near(t[1] - t[0], 1 / (c.as + c.asRatio * 0.9), '', 0.001); },
  8112: () => { const r = run(withRunes([8112], 18), { seconds: 15 }); near(hits(r, 'Electrocute').length, 1); near(amounts(r, 'Electrocute')[0], 120, '240 at level 18'); },
  8128: () => { const r = run(withRunes([8128], 1, { progress: { ...DEFAULT_PROGRESS, darkHarvestSouls: 10 } }), { target: { ...T, hp: 190 } }); near(amounts(r, 'Dark Harvest')[0], (30 + 110) / 2); near(hits(r, 'Dark Harvest')[0].t, hits(r, 'attack')[2].t, 'first hit that leaves less than half'); },
  8021: () => { const r = run(withRunes([8021], 18), { enemy: lo('Caitlyn', 18, { items: [3031, 3110, 3032, 3036] }), enemyFights: true, seconds: 25 }); assert.ok(hits(r, 'attack', 'B')[0].t < hits(r, 'attack')[0].t, 'hurt before the first attack'); near(amounts(r, 'Fleet Footwork')[0], 160); near(hits(r, 'Fleet Footwork').length, 1); },
  8437: () => { const r = run(withRunes([8437])); near(amounts(r, 'Grasp of the Undying', 'A', 'proc')[0], (0.035 * P.champions.Garen.hp) / 2); assert.ok(hits(r, 'Grasp of the Undying', 'A', 'proc')[0].t >= 4); },
  8439: () => { const r = run(lo('Volibear', 18, { ranks: { Q: 1, W: 0, E: 0, R: 0 }, runes: page(8439) }), { seconds: 5 }); near(amounts(r, 'Aftershock')[0], 60, '120 at level 18'); const q = r.log.find((l) => l.kind === 'control')!; near(hits(r, 'Aftershock')[0].t - q.t, 2.5); },
  8369: () => { const a = hits(run(withRunes([8369])), 'attack'); near(a[0].amount, 34.5 * 1.07); near(a.find((l) => l.t > 3)!.amount, 34.5); },
  9104: () => { const t = hits(run(withRunes([0, 9104])), 'attack').map((l) => l.t); const c = P.champions.Garen; near(t[1] - t[0], 1 / (c.as + c.asRatio * 0.18), '3% + 10 x 1.5%', 0.001); },
  9105: () => { const casts = (ids: number[]) => run(lo('Kayn', 1, { ranks: { Q: 1, W: 0, E: 0, R: 0 }, runes: page(...ids) })).log.filter((l) => l.kind === 'cast').map((l) => l.t); assert.ok(casts([0, 9105])[1] >= 700 / 115 && casts([0, 9105])[1] < casts([0])[1]); },
  9103: () => { near(run(withRunes([0, 9103])).A.hpMax, P.champions.Garen.hp + 85); const r = run(withRunes([0, 9103], 18), { enemy: lo('Garen', 18), enemyFights: true }); const h = hits(r, 'lifesteal').find((l) => l.t > 2)!; near(h.amount / hits(r, 'attack').find((l) => l.t === h.t)!.amount, 0.0675, '', 0.0001); },
  8014: () => { const b = amounts(run(withRunes([0, 8014], 1), { target: { ...T, hp: 180 } }), 'attack'); near(b[3], 34.5, 'above 40%'); const c = amounts(run(withRunes([0, 8014], 1), { target: { ...T, hp: 300 }, seconds: 30 }), 'attack'); near(c.at(-2)!, 34.5 * 1.08, 'below 40%'); },
  8017: () => { const a = amounts(run(withRunes([0, 8017]), { target: { ...T, hp: 200 } }), 'attack'); near(a[0], 34.5 * 1.08); near(a[2], 34.5 * 1.08, '62.7% left'); near(a[3], 34.5, 'under 60%'); },
  8299: () => { const r = run(withRunes([0, 8299], 18), { enemy: lo('Garen', 18, { items: [3031, 3072] }), enemyFights: true, seconds: 30 }); const a = amounts(r, 'attack'); assert.ok(a.at(-1)! / a[0] > 1.05 && a.at(-1)! / a[0] <= 1.1101); },
  8126: () => { const r = run(lo('Volibear', 18, { ranks: { Q: 1, W: 0, E: 0, R: 0 }, runes: page(0, 8126) }), { seconds: 3 }); near(amounts(r, 'Cheap Shot')[0], 45, 'true damage'); near(hits(r, 'Cheap Shot').length, 1); },
  8139: () => { const r = run(withRunes([0, 8139], 18), { enemy: lo('Caitlyn', 18, { items: [3031, 3110, 3032, 3036] }), enemyFights: true, seconds: 25 }); near(amounts(r, 'Taste of Blood')[0], 40); },
  8143: () => { const r = run(lo('Kayn', 18, { ranks: { Q: 1, W: 0, E: 0, R: 0 }, runes: page(0, 8143) }), { seconds: 5 }); near(amounts(r, 'Sudden Impact')[0], 80); near(hits(r, 'Sudden Impact').length, 1); near(hits(run(withRunes([0, 8143], 18)), 'Sudden Impact').length, 0, 'needs a dash'); },
  8106: () => { const casts = (ids: number[]) => run(lo('Kayn', 16, { ranks: { Q: 0, W: 0, E: 0, R: 3 }, runes: page(...ids) }), { seconds: 90 }).log.filter((l) => l.kind === 'cast').map((l) => l.t); near(casts([0, 8106])[1] - casts([0, 8106])[0], 80 / 1.06, 'R cooldown with 6 haste', 1.5); },
  8210: () => { const casts = run(lo('Kayn', 8, { ranks: { Q: 1, W: 0, E: 0, R: 0 }, runes: page(0, 8210) })).log.filter((l) => l.kind === 'cast').map((l) => l.t); assert.ok(casts[1] - 0.15 >= 7 / 1.1 - 1e-6 && casts[1] < 7 + 0.15); },
  8233: () => near(amounts(run(withRunes([0, 8233], 18)), 'attack')[0], (G18 + 18) / 2),
  8236: () => near(amounts(run(withRunes([0, 8236], 1, { progress: { ...DEFAULT_PROGRESS, minute: 25 } })), 'attack')[0], (69 + 24 * 0.6) / 2, '20 minutes: 24 force'),
  8237: () => { const r = run(lo('Kayn', 18, { ranks: { Q: 1, W: 0, E: 0, R: 0 }, runes: page(0, 8237) }), { seconds: 5 }); near(amounts(r, 'Scorch')[0], 20); near(hits(r, 'Scorch')[0].t - hits(r, 'Reaping Slash')[0].t, 1); },
  8429: () => { const armor = P.champions.Garen.armor; const a = (minute: number) => amounts(run(garen(), { enemy: lo('Garen', 1, { runes: page(0, 8429), progress: { ...DEFAULT_PROGRESS, minute } }), target: {} }), 'attack')[0]; near(a(12), 69 * mitigation((armor + 8) * 1.03)); near(a(11), 69 * mitigation(armor)); },
  8444: () => { const r = run(garen(), { enemy: lo('Garen', 1, { runes: page(0, 8444) }), seconds: 1.9, target: {} }); const first = hits(r, 'attack')[0]; near(amounts(r, 'Second Wind', 'B')[0], (first.amount * 0.04) / 10, 'a tenth of 4% of the missing health', 0.01); },
  8473: () => { const a = amounts(run(garen([], 18), { enemy: lo('Garen', 1, { runes: page(0, 8473) }) }), 'attack'); near(a[0], G18 / 2); near(a[1], G18 / 2 - 30); },
  8453: () => { const r = run(garen([3072], 18, { runes: page(0, 8453) }), { enemy: lo('Garen', 18), enemyFights: true, seconds: 5 }); const h = hits(r, 'lifesteal').find((l) => l.t > 2)!; near(h.amount / hits(r, 'attack').find((l) => l.t === h.t)!.amount, 0.15 * 1.05, '', 0.0001); },
  8463: () => { const r = run(lo('Volibear', 18, { ranks: { Q: 1, W: 0, E: 0, R: 0 }, runes: page(0, 8463) }), { enemy: lo('Caitlyn', 18, { items: [3031, 3110, 3032, 3036] }), enemyFights: true, seconds: 25 }); near(amounts(r, 'Font of Life')[0], 50); },
  8242: () => { const e = lo('Garen', 1, { runes: page(0, 8242) }); const r = run(lo('Volibear', 1, { ranks: { Q: 1, W: 0, E: 0, R: 0 } }), { enemy: e, seconds: 2.5 }); near(amounts(r, 'attack')[1], (65 * 100) / 210, '10 armor while stunned'); },
};
for (const [id, check] of Object.entries(RUNE_CASES)) test(`rune ${P.runes[id].name}`, check);

// ------------------------------------------------------------------ champions
const only = (champion: string, slot: 'Q' | 'W' | 'E' | 'R' | null, rank = 1, level = 18, o: Partial<Loadout> = {}) => lo(champion, level, { ranks: { Q: 0, W: 0, E: 0, R: 0, ...(slot ? { [slot]: rank } : {}) }, ...o });
const LONG = 3142; // +55 bonus AD and 18 lethality: 100 armor becomes 82
const PEN = 100 / 182;
const ROD = 1058; // +65 AP and nothing else
const AP = 65;
const CHAMPION_CASES: Record<string, () => void> = {
  'Nocturne P': () => {
    const ad = 62 + 17 * 3;
    const a = amounts(run(only('Nocturne', null)), 'attack');
    near(a[0], (ad * 1.2) / 2, '120% AD'); near(a[1], ad / 2);
    near(amounts(run(only('Nocturne', null, 1, 18, { items: [3031] }), {}, { crit: 'max' }), 'attack')[0], ((ad + 75) * 2.3 * 1.1) / 2, 'critical strike x 1.1');
    // 12 s cooldown, 3 s off per attack: ready again after a handful of attacks.
    const r = run(only('Nocturne', null), { seconds: 12 });
    const big = hits(r, 'attack').filter((l) => l.amount > ad / 2 + 1).map((l) => hits(r, 'attack').indexOf(l));
    assert.equal(big[0], 0); assert.ok(big[1] === 4 || big[1] === 3, `next at attack ${big[1]}`);
  },
  'Nocturne Q': () => { const r = run(only('Nocturne', 'Q', 5, 18, { items: [LONG] })); near(amounts(r, 'Duskbringer')[0], (225 + 0.85 * 55) * PEN); near(amounts(r, 'attack')[0], (113 + 55 + 55) * 1.2 * PEN, 'trail gives 55 AD'); },
  'Nocturne W': () => { const c = P.champions.Nocturne; const t = hits(run(only('Nocturne', 'W', 5)), 'attack').map((l) => l.t); near(t[1] - t[0], 1 / (c.as + c.asRatio * (0.027 * 17 + 0.5)), 'passive 50%', 0.001); const v = run(only('Nocturne', 'W', 5), { enemy: only('Kayn', 'Q'), enemyFights: true, seconds: 3 }); near(hits(v, 'Reaping Slash', 'B').length, 0, 'blocked', 0.5); },
  'Nocturne E': () => { const r = run(only('Nocturne', 'E', 5)); near(amounts(r, 'Unspeakable Horror').length, 4); near(amounts(r, 'Unspeakable Horror').reduce((a, b) => a + b, 0), 130); const f = r.log.find((l) => l.kind === 'control')!; near(f.t, 2); near(f.amount, 2.25); },
  'Nocturne R': () => near(amounts(run(only('Nocturne', 'R', 3, 18, { items: [LONG] })), 'Paranoia')[0], (400 + 1.2 * 55) * PEN),
  'Volibear P': () => { const r = run(only('Volibear', null), { seconds: 9 }); near(hits(r, 'The Relentless Storm')[0].t, hits(r, 'attack')[4].t, 'fifth hit'); near(amounts(r, 'The Relentless Storm')[0], (11 + 2 * 1 + 3 * 2 + 7 * 3 + 5 * 4) / 2, '60 at level 18'); },
  'Volibear Q': () => { const r = run(only('Volibear', 'Q', 5, 18, { items: [LONG] })); near(amounts(r, 'attack')[0], (124.5 + 55 + 50 + 1.6 * 55) * PEN); near(r.log.find((l) => l.kind === 'control')!.amount, 1); },
  'Volibear W': () => { const r = run(only('Volibear', 'W', 5, 18, { items: [LONG] })); const w = amounts(r, 'Frenzied Maul', 'A', 'ability'); const base = 105 + 1.1 * 179.5; near(w[0], base * PEN); near(w[1], base * (1.5 + 0.0025 * 55) * PEN); },
  'Volibear E': () => { const r = run(only('Volibear', 'E', 5)); near(amounts(r, 'Sky Splitter', 'A', 'ability')[0], (200 + 0.15 * 10000) / 2); near(hits(r, 'Sky Splitter', 'A', 'ability')[0].t, 2.25); near(amounts(r, 'Sky Splitter', 'A', 'shield')[0], 0.14 * (650 + 17 * 104)); },
  'Volibear R': () => { const r = run(only('Volibear', 'R', 3, 18, { items: [LONG] }), { seconds: 5 }); near(amounts(r, 'Stormbringer')[0], (700 + 2.5 * 55) * PEN); near(r.A.hpMax, 650 + 17 * 104 + 525); near(run(only('Volibear', 'R', 3), { seconds: 13 }).A.hpMax, 650 + 17 * 104, 'gone after 12 s'); },
  'Kayn P': () => {
    // Rhaast: heals 25% + 0.005% per bonus health of ability damage.
    const r = run(only('Kayn', 'Q', 5, 18, { form: 'rhaast', items: [3083] }), { enemy: lo('Caitlyn', 18, { items: [3031] }), enemyFights: true, seconds: 12 });
    const i = r.log.findIndex((l) => l.label === 'The Darkin Scythe' && l.t > 3);
    const t = r.log[i].t; const dealt = amounts({ ...r, log: r.log.filter((l) => l.t === t) }, 'Reaping Slash')[0];
    near(r.log[i].amount, dealt * (0.25 + 0.00005 * 1120));
    const s = run(only('Kayn', 'Q', 5, 18, { form: 'shadow' }));
    near(amounts(s, 'The Darkin Scythe')[0], (amounts(s, 'Reaping Slash')[0] * 0.4) / 2, '40% at level 18'); assert.ok(hits(s, 'The Darkin Scythe').every((l) => l.t <= 3));
  },
  'Kayn Q': () => { const r = run(only('Kayn', 'Q', 5, 18, { items: [LONG] })); near(amounts(r, 'Reaping Slash')[0], (195 + 0.85 * 55) * PEN); near(amounts(r, 'Reaping Slash')[1], (195 + 0.85 * 55) * PEN); const h = run(only('Kayn', 'Q', 5, 18, { items: [LONG], form: 'rhaast' })); near(amounts(h, 'Reaping Slash')[0], (0.65 * (68 + 17 * 3.3 + 55) + (0.06 + 0.00035 * 55) * 10000) * PEN); },
  'Kayn W': () => { near(amounts(run(only('Kayn', 'W', 5, 18, { items: [LONG] })), "Blade's Reach")[0], (265 + 1.1 * 55) * PEN); near(run(only('Kayn', 'W', 5, 18, { form: 'rhaast' })).log.find((l) => l.kind === 'control')!.amount, 1); },
  'Kayn R': () => { near(amounts(run(only('Kayn', 'R', 3, 18, { items: [LONG] })), 'Umbral Trespass')[0], (350 + 1.5 * 55) * PEN); near(amounts(run(only('Kayn', 'R', 3, 18, { items: [LONG], form: 'rhaast' })), 'Umbral Trespass', 'A', 'ability')[0], (0.15 + 0.001 * 55) * 10000 * PEN); },
  'MasterYi P': () => { const r = run(only('MasterYi', null)); near(hits(r, 'Double Strike')[0].t, hits(r, 'attack')[3].t, 'fourth attack'); near(amounts(r, 'Double Strike')[0], (0.5 * 107.5) / 2); },
  'MasterYi Q': () => {
    const base = 100 + 0.6 * 107.5;
    const q = amounts(run(only('MasterYi', 'Q', 5)), 'Alpha Strike').slice(0, 4);
    near(q[0], base / 2); near(q[1], base / 8); near(q.reduce((a, b) => a + b, 0), (base * 1.75) / 2, 'total 175%');
    near(amounts(run(only('MasterYi', 'Q', 5, 18, { items: [3046] }), {}, { crit: 'max' }), 'Alpha Strike')[0], (base * 2) / 2, 'critical strike');
    const w = amounts(run(only('MasterYi', 'Q', 5, 18, { items: [3091] })), "Wit's End");
    near(w[0], 22.5 * 0.75); near(w[1], 22.5 * 0.1875);
  },
  'MasterYi E': () => { const r = run(only('MasterYi', 'E', 5, 18, { items: [LONG] })); near(amounts(r, 'Wuju Style')[0], 40 + 0.35 * 55); assert.ok(hits(r, 'Wuju Style').every((l) => l.t <= 5)); },
  'MasterYi R': () => { const c = P.champions.MasterYi; const t = hits(run(only('MasterYi', 'R', 3)), 'attack').map((l) => l.t); near(t[1] - t[0], 1 / (c.as + c.asRatio * (0.025 * 17 + 0.65)), '65%', 0.001); },
  'Naafiri P': () => { const r = run(only('Naafiri', null, 1, 18, { items: [LONG] })); near(amounts(r, 'Packmates')[0], 5 * (20 + 0.04 * 55) * PEN, '5 packmates'); near(hits(r, 'Packmates')[0].t, 1 / 0.688, '', 0.001); },
  'Naafiri Q': () => {
    const r = run(only('Naafiri', 'Q', 5, 18, { items: [LONG] }), { seconds: 5 });
    const q = amounts(r, 'Darkin Daggers', 'A', 'ability');
    near(q[0], (55 + 0.2 * 55) * PEN);
    const bleed = 135 + 0.8 * 55;
    const ticks = hits(r, 'Darkin Daggers (bleed)');
    near(ticks[0].amount, (bleed / 10) * PEN);
    const second = hits(r, 'Darkin Daggers', 'A', 'ability')[1];
    const left = 10 - ticks.filter((l) => l.t <= second.t).length;
    const before = r.log.slice(0, r.log.indexOf(second)).filter((l) => l.side === 'A' && l.type).reduce((s, l) => s + l.amount, 0);
    const min = 80 + 0.4 * 55; const max = 2 * (80 + 0.7 * 55);
    near(second.amount, ((bleed * left) / 10 + min + ((max - min) * before) / 10000) * PEN, 'rest of the bleed + second dagger', 0.1);
  },
  'Naafiri W': () => { const r = run(only('Naafiri', 'W', 5)); const a = hits(r, 'attack'); near(a[0].amount, (89 * 1.22) / 2, '+22% AD'); near(amounts(r, 'Packmates')[0], (7 * 20 * 1.3 + 7 * 0.04 * 89 * 0.22 * 1.3) / 2, '7 packmates in frenzy'); },
  'Naafiri E': () => { const e = amounts(run(only('Naafiri', 'E', 5, 18, { items: [LONG] })), 'Eviscerate'); near(e[0], (55 + 0.4 * 55) * PEN); near(e[1], (160 + 0.8 * 55) * PEN); },
  'Naafiri R': () => { const e = amounts(run(only('Naafiri', 'R', 3, 18, { items: [LONG] })), "Hounds' Pursuit"); near(e[0], (275 + 55) * PEN); near(e[1], 5 * 0.1 * (275 + 55) * PEN); },
  'Warwick P': () => { const r = run(only('Warwick', null, 1, 18, { items: [LONG] })); near(amounts(r, 'Eternal Hunger')[0], (55 + 0.15 * 55) / 2); assert.equal(hits(r, 'Eternal Hunger', 'A', 'heal').length, 0, 'no healing above half health'); },
  'Warwick Q': () => { near(amounts(run(only('Warwick', 'Q', 5)), 'Jaws of the Beast')[0], (1.2 * 107.5 + 0.1 * 10000) / 2); const r = run(only('Warwick', 'Q', 5), { enemy: lo('Caitlyn', 18, { items: [3031, 6673] }), enemyFights: true, seconds: 9 }); const h = hits(r, 'Jaws of the Beast', 'A', 'heal').at(-1)!; const max = r.A.hpMax; assert.ok(h.amount <= hits(r, 'Jaws of the Beast', 'A', 'ability').at(-1)!.amount * 0.75 + 0.01 && h.amount < max); },
  'Warwick W': () => {
    const c = P.champions.Warwick; const own = 0.02 * 17;
    const t = hits(run(only('Warwick', 'W', 5)), 'attack').map((l) => l.t);
    near(t[1] - t[0], 1 / (c.as + c.asRatio * (own + 1.1)), 'active: 110%', 0.001);
    const r = run(only('Warwick', 'W', 5), { target: { ...T, hp: 900 }, seconds: 30 });
    const a = hits(r, 'attack'); near(a.at(-1)!.t - a.at(-2)!.t, 1 / Math.min(3.003, c.as + c.asRatio * (own + 3.3)), 'below 25%: three times', 0.12);
  },
  'Warwick E': () => { const hit = (e: number) => amounts(run(only('Warwick', 'E', e), { enemy: lo('Garen', 18), enemyFights: true, seconds: 1.5 }), 'attack', 'B')[0]; const none = amounts(run(only('Warwick', null), { enemy: lo('Garen', 18), enemyFights: true, seconds: 1.5 }), 'attack', 'B')[0]; near(hit(5), none * 0.45); },
  'Warwick R': () => { const r = run(only('Warwick', 'R', 3, 18, { items: [LONG] }), { seconds: 1.7 }); near(amounts(r, 'Infinite Duress').reduce((a, b) => a + b, 0), (525 + 1.67 * 55) / 2); near(hits(r, 'Eternal Hunger').length, 3, 'on-hit three times'); near(r.log.find((l) => l.kind === 'control')!.amount, 1.5); },
  // Attack damage at level 18: Jax 140.25, Diana 108, Viego 125, Jarvan IV 115, Trundle 144.5, Xin Zhao 114, Vi 127.3.
  'Jax P': () => {
    const c = P.champions.Jax; const own = 0.034 * 17; const t = hits(run(only('Jax', null)), 'attack').map((l) => l.t);
    near(t[1], 1 / (c.as + c.asRatio * own) + c.windup! / (c.as + c.asRatio * (own + 0.125)), 'one stack in the second attack: 12.5% at level 18', 0.001);
    near(t[12] - t[11], 1 / (c.as + c.asRatio * (own + 1)), 'eight stacks: 100%', 0.001);
  },
  'Jax Q': () => near(amounts(run(only('Jax', 'Q', 5, 18, { items: [LONG] })), 'Leap Strike')[0], (225 + 55) * PEN),
  'Jax W': () => {
    const r = run(only('Jax', 'W', 5, 18, { items: [ROD] })); const w = hits(r, 'Empower'); const a = hits(r, 'attack');
    near(w[0].amount, (190 + 0.6 * AP) / 2); near(w[0].t, a[1].t, 'second attack');
    near(a[1].t - a[0].t, P.champions.Jax.windup! / (0.638 * (1 + 0.034 * 17 + 0.125)), 'the attack timer starts again', 0.001);
    const both = run(lo('Jax', 18, { ranks: { Q: 4, W: 5, E: 0, R: 0 } }), { seconds: 60 }); assert.ok(hits(both, 'Leap Strike').some((l) => hits(both, 'Empower').some((x) => x.t === l.t)), 'Leap Strike uses it as well');
  },
  'Jax E': () => {
    const r = run(only('Jax', 'E', 5)); near(amounts(r, 'Counter Strike')[0], (160 + 0.04 * 10000) / 2, 'nothing dodged'); near(hits(r, 'Counter Strike')[0].t, 2); near(r.log.find((l) => l.kind === 'control')!.amount, 1);
    const v = run(only('Jax', 'E', 5), { enemy: lo('Garen', 18), target: {}, enemyFights: true, seconds: 4 });
    assert.equal(hits(v, 'attack', 'B').filter((l) => l.t <= 2).length, 0);
    const g = P.champions.Garen; const period = 1 / (g.as + (g.asRatio * g.asG * 17) / 100); const n = Math.floor((2 - period * g.windup!) / period) + 1;
    near(amounts(v, 'Counter Strike')[0], (160 + 0.04 * v.B.hpMax) * (1 + 0.2 * n) * mitigation(atLevel(g.mr, g.mrG, 18)), `${n} dodged`);
  },
  'Jax R': () => {
    const r = run(only('Jax', 'R', 3, 18, { items: [ROD] }), { seconds: 7 });
    near(amounts(r, 'Grandmaster-at-Arms (slam)')[0], (250 + AP) / 2); near(amounts(r, 'Grandmaster-at-Arms')[0], (185 + 0.6 * AP) / 2);
    near(hits(r, 'Grandmaster-at-Arms')[0].t, hits(r, 'attack')[1].t, 'every second attack');
    const p = run(only('Jax', 'R', 3), { useUltimate: false }); near(hits(p, 'Grandmaster-at-Arms')[0].t, hits(p, 'attack')[2].t, 'without the active: every third'); assert.equal(hits(p, 'Grandmaster-at-Arms (slam)').length, 0);
    // 36 + 17 x 4.2 = 107.4 armor, +75 + 0.4 x 55 while it lasts.
    const taken = (o: O) => amounts(run(only('Jax', 'R', 3, 18, { items: [LONG] }), { enemy: lo('Garen', 18), enemyFights: true, seconds: 3, ...o }), 'attack', 'B')[1];
    near(taken({}), 145.5 * mitigation(107.4 + 97)); near(taken({ useUltimate: false }), 145.5 * mitigation(107.4));
  },
  'Diana P': () => {
    const r = run(only('Diana', null, 1, 18, { items: [ROD] })); const a = hits(r, 'attack');
    near(amounts(r, 'Moonsilver Blade')[0], (220 + 0.5 * AP) / 2); near(hits(r, 'Moonsilver Blade')[0].t, a[2].t, 'third attack');
    near(a[1].t - a[0].t, 1 / (0.625 + 0.694 * (0.34 + 0.35)), '35%', 0.001);
    const q = hits(run(only('Diana', 'Q', 5)), 'attack'); near(q[1].t - q[0].t, 1 / (0.625 + 0.694 * (0.34 + 1.05)), 'three times after an ability', 0.001);
  },
  'Diana Q': () => near(amounts(run(only('Diana', 'Q', 5, 18, { items: [ROD] })), 'Crescent Strike')[0], (210 + 0.7 * AP) / 2),
  'Diana W': () => { const r = run(only('Diana', 'W', 5, 18, { items: [ROD] })); near(amounts(r, 'Pale Cascade', 'A', 'ability')[0], (68 + 0.18 * AP) / 2); assert.equal(hits(r, 'Pale Cascade', 'A', 'ability').filter((l) => l.t === 0).length, 3); const s = amounts(r, 'Pale Cascade', 'A', 'shield'); near(s[0], 105 + 0.3 * AP); near(s[1], 105 + 0.3 * AP); },
  'Diana E': () => {
    const r = run(only('Diana', 'E', 5, 18, { items: [ROD] })); near(amounts(r, 'Lunar Rush')[0], (130 + 0.6 * AP) / 2); assert.equal(hits(r, 'Lunar Rush').length, 1);
    const both = run(lo('Diana', 18, { ranks: { Q: 5, W: 0, E: 5, R: 0 } })); assert.equal(hits(both, 'Lunar Rush').length, hits(both, 'Crescent Strike').length, 'Moonlight gives it back every time');
  },
  'Diana R': () => { const r = run(only('Diana', 'R', 3, 18, { items: [ROD] })); near(amounts(r, 'Moonfall')[0], (400 + 0.6 * AP) / 2); near(hits(r, 'Moonfall')[0].t, 1.25); },
  'Viego Q': () => {
    const r = run(only('Viego', 'Q', 5)); const as = 0.658 * (1 + 0.0275 * 17);
    const thrust = hits(r, 'Blade of the Ruined King (thrust)')[0]; near(thrust.amount, (85 + 0.7 * 125) / 2); near(thrust.t, (1.4 * 0.1645) / as, '1.4 wind-ups', 0.001);
    const a = hits(r, 'attack')[0]; const hp = 10000 - thrust.amount;
    const own = r.log.filter((l) => l.t === a.t && l.type);
    assert.deepEqual(own.map((l) => l.label.replace('Blade of the Ruined King ', '')), ['attack', '(passive)', '(second strike)', '(passive)']);
    near(own[1].amount, (0.06 * hp) / 2, '6% of current health'); near(own[2].amount, (0.2 * 125) / 2); near(own[3].amount, (0.06 * (hp - own[0].amount - own[1].amount - own[2].amount)) / 2, 'second strike applies on-hit effects');
    const crit = run(only('Viego', 'Q', 5, 18, { items: [3031] }), {}, { crit: 'max' });
    near(amounts(crit, 'Blade of the Ruined King (thrust)')[0], ((85 + 0.7 * 200) * (1 + 0.25 * 0.6 * 1.3)) / 2, 'grows with critical chance');
    near(amounts(crit, 'Blade of the Ruined King (second strike)')[0], (0.2 * 200 * 2.3) / 2);
    const h = 10000 - amounts(crit, 'Blade of the Ruined King (thrust)')[0]; near(amounts(crit, 'Blade of the Ruined King (passive)')[0], (0.06 * h * (1 + 0.7 * 1.3)) / 2, 'critical strike');
    const hurt = run(only('Viego', 'Q', 5), { enemy: lo('Garen', 18), enemyFights: true, seconds: 6 }); near(amounts(hurt, 'Blade of the Ruined King', 'A', 'heal').at(-1)!, 12.5 * 1.5, 'heals 150%');
  },
  'Viego W': () => { const r = run(only('Viego', 'W', 5, 18, { items: [ROD] })); near(amounts(r, 'Spectral Maw')[0], (300 + AP) / 2); near(hits(r, 'Spectral Maw')[0].t, 0.3); near(r.log.find((l) => l.kind === 'control')!.amount, 0.25); },
  'Viego E': () => { const t = hits(run(only('Viego', 'E', 5)), 'attack').map((l) => l.t); near(t[1] - t[0], 1 / (0.658 * (1 + 0.0275 * 17 + 0.5)), '+50%', 0.001); },
  'Viego R': () => {
    const r = run(only('Viego', 'R', 3, 18, { items: [LONG] }), { target: { ...T, hp: 3000 }, seconds: 30 }); const i = r.log.findIndex((l) => l.label === 'Heartbreaker');
    const missing = r.log.slice(0, i).filter((l) => l.side === 'A' && l.type).reduce((s, l) => s + l.amount, 0) - r.log.slice(0, i).filter((l) => l.side === 'B' && l.kind === 'heal').reduce((s, l) => s + l.amount, 0); assert.ok(missing > 1500);
    near(r.log[i].amount, Math.min(3000 - missing, (1.2 * 180 + (0.2 + 0.0005 * 55) * missing) * PEN));
  },
  'JarvanIV P': () => {
    const r = run(only('JarvanIV', null), { seconds: 5 }); const p = hits(r, 'Martial Cadence');
    near(p[0].amount, (0.08 * 10000) / 2, '8% of the health before the attack'); near(p[0].t, hits(r, 'attack')[0].t); assert.ok(p[1].t - p[0].t >= 3 && p[1].t - p[0].t < 4.1, '3 s at level 16');
    near(amounts(run(only('JarvanIV', null), { target: { ...T, hp: 200 } }), 'Martial Cadence')[0], 20 / 2, 'at least 20');
  },
  'JarvanIV Q': () => {
    const r = run(only('JarvanIV', 'Q', 5, 18, { items: [LONG] })); near(amounts(r, 'Dragon Strike')[0], (250 + 1.45 * 55) * PEN); near(hits(r, 'Dragon Strike')[0].t, 0.4);
    // 26% less armor: 100 x 0.74, then 18 lethality.
    near(amounts(r, 'attack')[0], 170 * mitigation(100 * 0.74 - 18), 'armor reduced'); near(hits(r, 'attack').filter((l) => l.t > 3.4 && l.t < 6)[0].amount, 170 * PEN, 'back after 3 s');
    const eq = run(lo('JarvanIV', 18, { ranks: { Q: 5, W: 0, E: 5, R: 0 } })); near(eq.log.find((l) => l.kind === 'control')!.amount, 0.75, 'with the standard');
  },
  'JarvanIV W': () => { const r = run(only('JarvanIV', 'W', 5, 18, { items: [LONG] }), { enemyFights: true }); near(amounts(r, 'Golden Aegis')[0], 140 + 0.7 * 55 + 0.013 * (640 + 17 * 104)); },
  'JarvanIV E': () => {
    const r = run(only('JarvanIV', 'E', 5, 18, { items: [ROD] }), { seconds: 9.9 }); near(amounts(r, 'Demacian Standard')[0], (240 + 0.8 * AP) / 2);
    const t = hits(r, 'attack').map((l) => l.t); near(t[1] - t[0], 1 / (0.658 * (1 + 0.025 * 17 + 0.6)), '30% + 30%', 0.001); near(t.at(-1)! - t.at(-2)!, 1 / (0.658 * (1 + 0.025 * 17 + 0.3)), 'after 8 s only the passive', 0.001);
  },
  'JarvanIV R': () => near(amounts(run(only('JarvanIV', 'R', 3, 18, { items: [LONG] })), 'Cataclysm')[0], (450 + 1.8 * 55) * PEN),
  'Trundle Q': () => {
    const r = run(only('Trundle', 'Q', 5)); const a = hits(r, 'attack'); near(a[0].amount, 144.5 / 2); near(a[1].amount, (90 + 1.55 * 144.5) / 2);
    near(hits(r, 'attack').find((l) => l.t > a[1].t)!.amount, (144.5 + 40) / 2, '+40 AD afterwards');
    const v = run(only('Trundle', 'Q', 5), { enemy: lo('Garen', 18), enemyFights: true, seconds: 4 }); const b = hits(v, 'attack', 'B'); const q = hits(v, 'attack')[1].t;
    near(b.find((l) => l.t > q)!.amount, (145.5 - 20) * mitigation(37 + 17 * 4.5), 'the enemy loses 20 AD');
  },
  'Trundle W': () => {
    const t = hits(run(only('Trundle', 'W', 5)), 'attack').map((l) => l.t); near(t[1] - t[0], 1 / (0.67 * (1 + 0.029 * 17 + 1.1)), '+110%', 0.001);
    const heal = (w: number) => amounts(run(lo('Trundle', 18, { ranks: { Q: 0, W: w, E: 0, R: 3 } }), { enemy: lo('Caitlyn', 18, { items: [3031, 6673] }), target: { ...T, hp: 1000 }, enemyFights: true, crowdControl: false }), 'Subjugate', 'A', 'heal').at(-1)!;
    near(heal(5), 1.25 * heal(0), 'healing +25%', 0.1);
  },
  'Trundle R': () => {
    const r = run(only('Trundle', 'R', 3)); const d = hits(r, 'Subjugate').filter((l) => l.type); const total = 0.3 * 10000;
    // Magic resist is taken after each part: 100, then 80, 75, 70, 65.
    [[0.5, 100], [0.125, 80], [0.125, 75], [0.125, 70], [0.125, 65]].forEach(([part, mr], i) => near(d[i].amount, total * part * mitigation(mr), `part ${i}`)); assert.equal(d.length, 5);
    near(d[1].t - d[0].t, 1); const late = hits(r, 'attack').filter((l) => l.t > 4.3 && l.t < 8.2)[0]; near(late.amount, 144.5 * mitigation(60), '40% of the armor'); near(hits(r, 'attack').at(-1)!.amount, 144.5 / 2, 'back after 8 s');
    const v = run(only('Trundle', 'R', 3), { enemy: lo('Garen', 18), enemyFights: true, crowdControl: false, seconds: 8 }); near(hits(v, 'attack', 'B').filter((l) => l.t > 4.3)[0].amount, 145.5 * mitigation(37 + 17 * 4.5 + 40), 'Trundle has the 40 armor');
  },
  'XinZhao P': () => {
    const r = run(only('XinZhao', null), { enemy: lo('Garen', 18), enemyFights: true }); near(amounts(r, 'Determination', 'A', 'onhit')[0], (0.6 * 114) / 2, '60% at level 16'); near(hits(r, 'Determination')[0].t, hits(r, 'attack')[2].t, 'third attack');
    near(amounts(r, 'Determination', 'A', 'heal')[0], 0.05 * (620 + 17 * 106));
  },
  'XinZhao Q': () => {
    const r = run(only('XinZhao', 'Q', 5, 18, { items: [LONG] })); const q = hits(r, 'Three Talon Strike'); near(q[0].amount, (75 + 0.45 * 55) * PEN);
    assert.deepEqual(q.slice(0, 3).map((l) => l.t), hits(r, 'attack').slice(1, 4).map((l) => l.t)); const up = r.log.find((l) => l.kind === 'control')!; near(up.t, q[2].t); near(up.amount, 0.75);
  },
  'XinZhao W': () => { const r = run(only('XinZhao', 'W', 5, 18, { items: [LONG] })); const w = hits(r, 'Wind Becomes Lightning'); near(w[0].amount, (70 + 0.3 * 169) * PEN); near(w[1].amount, (190 + 0.9 * 169) * PEN); near(w[0].t, 0.6); near(amounts(run(only('XinZhao', 'W', 5, 18, { items: [3031] })), 'Wind Becomes Lightning')[1], ((190 + 0.9 * 189) * (1 + 0.25 * 0.333)) / 2, 'grows with critical chance'); },
  'XinZhao E': () => { const r = run(only('XinZhao', 'E', 5, 18, { items: [ROD] })); near(amounts(r, 'Audacious Charge')[0], (150 + 1.2 * AP) / 2); const t = hits(r, 'attack').map((l) => l.t); near(t[1] - t[0], 1 / (0.645 * (1 + 0.035 * 17 + 0.7 + 0.001 * AP)), '', 0.001); },
  'XinZhao R': () => { const r = run(only('XinZhao', 'R', 3, 18, { items: [LONG] })); near(amounts(r, 'Crescent Guard')[0], (275 + 55 + 0.15 * 10000) * PEN); near(hits(r, 'Crescent Guard')[0].t, 0.325); },
  'Vi P': () => { const r = run(lo('Vi', 18, { ranks: { Q: 5, W: 0, E: 5, R: 0 } }), { seconds: 14 }); const s = hits(r, 'Blast Shield', 'A', 'shield'); near(s[0].amount, 0.1 * (655 + 17 * 105)); near(s[0].t, 1.25); assert.ok(s[1].t - s[0].t >= 12 - 1e-9 || s.length === 1, '12 s cooldown'); },
  'Vi Q': () => { const r = run(only('Vi', 'Q', 5, 18, { items: [LONG] })); near(amounts(r, 'Vault Breaker')[0], 2.5 * (120 + 0.6 * 55) * PEN); near(hits(r, 'Vault Breaker')[0].t, 1.25); near(r.log.find((l) => l.kind === 'control')!.amount, 0.75); },
  'Vi W': () => {
    const r = run(only('Vi', 'W', 5, 18, { items: [LONG] })); const a = hits(r, 'attack'); const w = hits(r, 'Denting Blows');
    near(w[0].amount, (0.08 + 0.00035 * 55) * 10000 * PEN); near(w[0].t, a[2].t, 'third hit'); near(a[2].amount, 182.3 * PEN); near(a[3].amount, 182.3 * mitigation(80 - 18), '20% less armor');
    near(a[4].t - a[3].t, 1 / (0.644 * (1 + 0.02 * 17 + 0.5)), '+50% attack speed', 0.001);
  },
  'Vi E': () => {
    const r = run(only('Vi', 'E', 5), { seconds: 5 }); const a = amounts(r, 'attack'); near(a[0], 127.3 / 2); near(a[1], (110 + 1.1 * 127.3) / 2); assert.equal(a.filter((x) => x > 100).length, 2, 'two charges');
    near(amounts(run(only('Vi', 'E', 5, 18, { items: [3031] }), {}, { crit: 'max' }), 'attack')[1], (110 + 1.1 * 202.3 * 2.3) / 2, 'only the AD part can crit');
    assert.equal(amounts(run(only('Vi', 'E', 5), { seconds: 11 }), 'attack').filter((x) => x > 100).length, 3, 'a charge comes back after 8 s');
  },
  'Vi R': () => { const r = run(only('Vi', 'R', 3, 18, { items: [LONG] })); near(amounts(r, 'Cease and Desist')[0], (350 + 0.9 * 55) * PEN); near(r.log.find((l) => l.kind === 'control')!.amount, 1.3); },
};
for (const [name, check] of Object.entries(CHAMPION_CASES)) test(`champion ${name}`, check);

test('every simulated mechanic has a reference calculation', () => {
  const missing = [
    ...Object.entries(ITEMS).filter(([id, d]) => d.make && !(id in ITEM_CASES)).map(([id]) => `item ${id}`),
    ...Object.entries(RUNES).filter(([id, d]) => d.make && !(id in RUNE_CASES)).map(([id]) => `rune ${id}`),
    ...Object.entries(KITS).flatMap(([c, k]) => k.mechanics.filter((m) => m.trust !== 'unsupported' && !(`${c} ${m.part}` in CHAMPION_CASES)).map((m) => `${c} ${m.part}`)),
  ];
  assert.deepEqual(missing, []);
});

// ------------------------------------------------------------------ whole fights
test('totals agree with the log and with the health that is gone', () => {
  for (const [a, b] of [['Nocturne', 'Volibear'], ['Kayn', 'Warwick'], ['MasterYi', 'Naafiri'], ['Jax', 'Diana'], ['Viego', 'JarvanIV'], ['Trundle', 'XinZhao'], ['Vi', 'Jax']] as const) {
    const full = { ranks: { Q: 5, W: 5, E: 5, R: 3 } };
    const r = fight(P, scene(lo(a, 18, { ...full, items: [3153, 3078, 6333] }), { enemy: lo(b, 18, { ...full, items: [3053, 3072] }), target: {}, enemyFights: true, seconds: 30 }), { log: true });
    for (const side of ['A', 'B'] as const) {
      const sum = r.log.filter((l) => l.side === side && l.type).reduce((s, l) => s + l.amount, 0);
      near(sum, r[side].damage, `${a}-${b} ${side} log`, 0.01);
      near(Object.values(r[side].byLabel).reduce((x, y) => x + y, 0), r[side].damage, 'by label', 0.01);
      near(Object.values(r[side].byType).reduce((x, y) => x + y, 0), r[side].damage, 'by type', 0.01);
    }
    assert.ok(r.A.diedAt !== null || r.B.diedAt !== null);
  }
});
test('the same fight always gives the same answer', () => { const s = scene(lo('Nocturne', 16, { ranks: { Q: 5, W: 3, E: 4, R: 3 }, items: [3153, 6672] })); assert.deepEqual(fight(P, s, { log: true }), fight(P, s, { log: true })); });
test('a champion without a kit only uses basic attacks, on every champion and patch', () => {
  for (const v of ['16.23', '16.24']) { const p = load(v); for (const c of Object.keys(p.champions)) { const r = fight(p, scene(lo(c, 11, { ranks: { Q: 3, W: 3, E: 3, R: 2 } }), { enemy: lo(c, 11), target: {}, enemyFights: true })); assert.ok(Number.isFinite(r.A.damage) && r.A.damage > 0, c); } }
});
test('every item and rune runs on both patches without an error or NaN', () => {
  for (const v of ['16.23', '16.24']) {
    const p = load(v);
    for (const id of Object.keys(p.items).map(Number)) for (const c of ['Warwick', 'Caitlyn']) {
      const r = fight(p, scene(lo(c, 13, { items: [id], ranks: { Q: 5, W: 3, E: 3, R: 2 } }), { enemy: lo('Volibear', 13, { items: [id], ranks: { Q: 5, W: 3, E: 3, R: 2 } }), target: {}, enemyFights: true, seconds: 30 }));
      assert.ok(Number.isFinite(r.A.damage + r.B.damage + r.A.healing + r.B.healing), `${v} ${id}`);
    }
    for (const id of Object.keys(p.runes).map(Number)) { const r = fight(p, scene(lo('Nocturne', 13, { runes: page(id), ranks: { Q: 5, W: 3, E: 3, R: 2 } }), { enemy: lo('Volibear', 13, { runes: page(id), ranks: { Q: 5, W: 3, E: 3, R: 2 } }), target: {}, enemyFights: true, seconds: 30 })); assert.ok(Number.isFinite(r.A.damage + r.B.damage), `${v} rune ${id}`); }
  }
});
