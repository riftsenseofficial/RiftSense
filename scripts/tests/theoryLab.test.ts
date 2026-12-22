import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compareStyles, evaluate, fitsStyle, goldEfficiency, isFinished, isLegal, itemPool, itemSpikes, levelSpikes, makeSaved, monteCarlo, nocturneScenario, newLoadout, optimize, buildProblems, coverage, itemMechanic, mechanicOk, NOCTURNE_PREFERRED, NOCTURNE_RUNES, OBJECTIVES, PATCHES, rankProblem, ranksAt, rerun, runeProblems, shortPatch, SimulationStore, statSheet, type PatchData, type Scenario } from '../../src/intelligence/theory/index.ts';
import { fight } from '../../src/intelligence/theory/engine.ts';
import { ITEMS } from '../../src/intelligence/theory/items.ts';

const load = (v: string): PatchData => JSON.parse(fs.readFileSync(new URL(`../../src/intelligence/theory/patches/${v}.json`, import.meta.url), 'utf8'));
const P = load('16.24');
const OLD = load('16.23');
const names = (ids: number[]) => ids.map((i) => P.items[i]!.name).join(', ');

test('patch files: both load, the patch-specific numbers differ', () => {
  assert.deepEqual(PATCHES, ['16.24', '16.23']);
  for (const p of [P, OLD]) { assert.equal(Object.keys(p.champions).length, 173); assert.ok(p.conflicts.length > 0); }
  assert.equal(OLD.champions.Nocturne!.adG, 2.6);
  assert.equal(P.champions.Nocturne!.adG, 3);
  assert.equal(OLD.items[6662]!.stats.haste, 15);
  assert.equal(P.items[6662]!.stats.haste, 20);
  assert.equal(shortPatch('16.24.812.1'), '16.24');
});

test('legality: groups, duplicates, unknown items, six slots, ranged-only', () => {
  assert.deepEqual(buildProblems(P, NOCTURNE_PREFERRED, 'Nocturne'), [], 'the given Nocturne build is legal');
  assert.match(buildProblems(P, [3036, 3033])[0]!.message.en, /Last Whisper group: 1/);
  assert.match(buildProblems(P, [3036, 3071])[0]!.message.en, /cannot be bought together/);
  assert.equal(isLegal(P, [3078, 6662]), false, 'two Spellblades');
  assert.equal(isLegal(P, [3074, 3748]), false, 'two Hydras');
  assert.equal(isLegal(P, [3053, 6673]), false, 'two Lifelines');
  assert.equal(isLegal(P, [3006, 3047]), false, 'two pairs of boots');
  assert.equal(isLegal(P, [3153, 3153]), false);
  assert.equal(isLegal(P, [999999]), false);
  assert.equal(isLegal(P, [3153, 6672, 6675, 3036, 3006, 3072, 3091]), false, 'seven items');
  assert.equal(isLegal(P, [3085], 'Nocturne'), false);
  assert.equal(isLegal(P, [3085], 'Caitlyn'), true);
  assert.equal(isLegal(P, [3172]), false, 'Noxian boots need more than gold');
});
test('runes: valid page, wrong tree, same row, keystone of another tree', () => {
  assert.deepEqual(runeProblems(P, NOCTURNE_RUNES), []);
  assert.equal(runeProblems(P, { ...NOCTURNE_RUNES, keystone: 8112 }).length, 1);
  assert.equal(runeProblems(P, { ...NOCTURNE_RUNES, minors: [9104, 9105] }).length, 1);
  assert.ok(runeProblems(P, { ...NOCTURNE_RUNES, secondary: 8000 }).length > 0);
  assert.ok(runeProblems(P, { ...NOCTURNE_RUNES, shards: [5011, 5008, 5001] }).length > 0);
  assert.ok(runeProblems(P, { ...NOCTURNE_RUNES, minors: [424242] }).length > 0, 'a rune that is not on the patch');
});

test('ability ranks are legal at every level', () => {
  for (let l = 1; l <= 18; l++) { const r = ranksAt(l); assert.equal(rankProblem(l, r), false, `level ${l}`); assert.equal(r.Q + r.W + r.E + r.R, l); }
  assert.deepEqual(ranksAt(18), { Q: 5, W: 5, E: 5, R: 3 });
  assert.equal(rankProblem(5, { Q: 3, W: 1, E: 0, R: 1 }), true);
});

test('coverage: a mechanic whose description changed is switched off, not guessed', () => {
  const c = coverage(P);
  assert.equal(c.champions.Nocturne!.length, 5);
  assert.ok(c.count.items.verified > 40 && c.count.items.unsupported > 0);
  const changed = structuredClone(P);
  changed.items[3153]!.sig = 'something else';
  assert.equal(mechanicOk(P, 'item:3153'), true);
  assert.equal(itemMechanic(changed, 3153).trust, 'unsupported');
  const s = nocturneScenario();
  const r = fight(changed, s);
  assert.ok(r.off.includes('item:3153'));
  assert.equal(r.A.byLabel['Blade of the Ruined King'], undefined);
  assert.ok(r.A.damage < fight(P, s).A.damage || r.B.diedAt! > fight(P, s).B.diedAt!);
});
test('new numbers on a patch need no code: only the fingerprint decides', () => {
  const p = structuredClone(P);
  p.items[3153]!.values.MeleeValue = 0.18;
  const first = (x: PatchData) => fight(x, { ...nocturneScenario(), target: { hp: 10000, bonusHp: 0, armor: 0, mr: 0 } }, { log: true }).log.find((l) => l.label === 'Blade of the Ruined King')!.amount;
  assert.ok(Math.abs(first(p) / first(P) - 2) < 1e-9);
});

test('evaluation: average lies between no and only critical strikes; checkpoints grow', () => {
  const e = evaluate(P, nocturneScenario());
  assert.ok(e.damage.min < e.damage.expected && e.damage.expected < e.damage.max);
  assert.deepEqual(e.at.map((c) => c.t), [1, 3, 5, 10, 15]);
  for (let i = 1; i < e.at.length; i++) assert.ok(e.at[i]!.damage > e.at[i - 1]!.damage);
  assert.ok(e.ttk.fastest! <= e.ttk.expected! && e.ttk.expected! <= e.ttk.slowest!);
  assert.equal(e.at[3]!.damage, e.damage.expected, '10 seconds is the fight itself');
  assert.equal(e.cost, 12150);
});
test('Monte Carlo: repeatable, and its mean meets the expected value', () => {
  const s = { ...nocturneScenario(), target: { hp: 60000, bonusHp: 0, armor: 100, mr: 60 } };
  const a = monteCarlo(P, s, 300, 5);
  assert.deepEqual(a, monteCarlo(P, s, 300, 5));
  assert.notEqual(a.mean, monteCarlo(P, s, 300, 6).mean);
  assert.ok(Math.abs(a.mean / evaluate(P, s).damage.expected - 1) < 0.03);
  assert.ok(a.p5 < a.p50 && a.p50 < a.p95);
});
test('gold efficiency from the prices of basic items', () => {
  // Kraken: 45 AD at 35 gold, 40% attack speed; movement speed has no price here.
  const perAd = P.items[1036]!.total / P.items[1036]!.stats.ad!;
  const perAs = P.items[1042]!.total / P.items[1042]!.stats.as!;
  const g = goldEfficiency(P, [6672]);
  assert.ok(Math.abs(g.statGold - (45 * perAd + 0.4 * perAs)) < 1e-6);
  assert.deepEqual(g.unpriced, ['msPct']);
});
test('power spikes by item and by level', () => {
  const i = itemSpikes(P, nocturneScenario());
  assert.equal(i.length, 5);
  assert.ok(i.slice(1).every((x) => x.gain > 0 && x.per1000Gold! > 0));
  assert.equal(levelSpikes(P, nocturneScenario()).length, 18);
});

test('optimizer: every option is legal, inside the budget, keeps locked items and explains itself', async () => {
  const scenario = nocturneScenario();
  for (const { id } of OBJECTIVES) {
    const r = await optimize(P, { scenario, objective: id, slots: 4, goldBudget: 11000, locked: [3153], banned: [3032], width: 6 });
    assert.ok(r.options.length >= 2, `${id}: more than one option`);
    assert.ok(r.evaluated < r.possible, 'far fewer than all combinations');
    for (const o of r.options) {
      assert.ok(isLegal(P, o.items, 'Nocturne'), names(o.items));
      assert.ok(o.metrics.cost <= 11000 && o.items.includes(3153) && !o.items.includes(3032) && o.items.length <= 4);
      assert.ok(o.reason.en.length > 10 && o.reason.sr.length > 10);
    }
    assert.equal(Math.max(...r.options.map((o) => o.score)), r.options[0]!.score);
  }
});
test('optimizer against every possible build on a small pool', async () => {
  const scenario = nocturneScenario();
  const small = [3153, 6672, 6675, 3036, 3031, 3032, 3091, 3071, 3053, 3072, 6676, 3124];
  for (const objective of ['sustained', 'burst', 'ehp', 'duel'] as const) {
    const r = await optimize(P, { scenario, objective, slots: 3, onlyItems: (i) => small.includes(i) });
    const { makeScorer } = await import('../../src/intelligence/theory/optimize.ts');
    const scorer = makeScorer(P, scenario, objective);
    let best = -Infinity;
    for (let a = 0; a < small.length; a++) for (let b = a + 1; b < small.length; b++) for (let c = b + 1; c < small.length; c++) { const x = [small[a]!, small[b]!, small[c]!]; if (isLegal(P, x)) best = Math.max(best, scorer.get(x).score); }
    assert.ok(r.options[0]!.score >= best * 0.98, `${objective}: ${r.options[0]!.score} of ${best}`);
  }
});
test('optimizer can be stopped, and says so', async () => { const r = await optimize(P, { scenario: nocturneScenario(), objective: 'duel', cancelled: () => true }); assert.equal(r.cancelled, true); });
test('the pool leaves out items whose effect is not simulated', () => {
  const pool = itemPool(P, 'Nocturne');
  assert.ok(pool.every((i) => itemMechanic(P, i).trust !== 'unsupported' && isFinished(P, i)));
  assert.ok(!pool.includes(3026) && itemPool(P, 'Nocturne', { allowPartial: true }).includes(3026));
});

test('Nocturne scenario: checked first, then compared with searched builds of every style', async () => {
  const s = nocturneScenario();
  const r = await compareStyles(P, s);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.rows.map((x) => x.style), ['preferred', 'bruiser', 'crit', 'onhit', 'damage', 'free']);
  for (const row of r.rows) {
    assert.ok(isLegal(P, row.items, 'Nocturne'));
    assert.ok(row.cost <= 12150);
    if (row.style !== 'preferred' && row.style !== 'free') assert.ok(row.items.every((i) => fitsStyle(P, i, row.style)), `${row.style}: ${names(row.items)}`);
  }
  const bad: Scenario = { ...s, attacker: { ...s.attacker, items: [3036, 3033] } };
  const no = await compareStyles(P, bad);
  assert.ok(no.problems.length > 0);
  assert.equal(no.rows.length, 0, 'an illegal build is never simulated');
});

test('saved simulations: kept, compared on another patch, illegal builds give a reason', async () => {
  let file: unknown = null;
  const store = new SimulationStore({ read: async () => structuredClone(file), write: async (_d, v) => { file = structuredClone(v); } });
  const s = nocturneScenario();
  const x = makeSaved('Test', OLD, s, evaluate(OLD, s));
  await Promise.all([store.save(x), store.save({ ...x, id: 'b' })]);
  assert.equal((await store.list()).length, 2);
  const same = rerun(OLD, x);
  assert.deepEqual(same.now, x.numbers, 'same patch, same numbers');
  const next = rerun(P, x);
  assert.ok(next.now!.dps > x.numbers.dps, 'Nocturne got more AD per level on 16.24');
  const gone = structuredClone(P);
  delete gone.items[6675];
  assert.equal(rerun(gone, x).now, null);
  assert.match(rerun(gone, x).problems[0]!.message.en, /not sold/);
  assert.equal((await store.remove('b')).length, 1);
  const broken = new SimulationStore({ read: async () => { throw new Error('disk'); }, write: async () => assert.fail('must not write') });
  await assert.rejects(broken.save(x), /disk/);
});
test('stat sheet: Nocturne level 18 without items', () => { const x = statSheet(P, newLoadout('Nocturne', 18)); assert.equal(x.ad, 62 + 51); assert.equal(x.hp, 640 + 17 * 109); });
test('every note exists in both languages', () => { for (const [id, d] of Object.entries(ITEMS)) if (d.note) assert.equal(Boolean(d.note.en), Boolean(d.note.sr), id); });

test('the coverage document matches the code', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../theory/coverage-doc.mjs', import.meta.url)), '--check'], { stdio: 'pipe' });
});
