import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareBoards, copyOf, emptyBoard, hexDistance, mirror, move, neighbors, place, unitAt, fieldHex, Board } from '../../src/intelligence/tft/board.ts';
import { fight, simulateFights } from '../../src/intelligence/tft/combat.ts';
import { coverageOf, TRAITS, UNITS } from '../../src/intelligence/tft/coverage.ts';
import { alternatives, effectOf, EFFECTS, itemFit, itemStats, loadoutProblems, sheet } from '../../src/intelligence/tft/items.ts';
import { rulesOf } from '../../src/intelligence/tft/rules.ts';
import { activeTraits, TftSet } from '../../src/intelligence/tft/sets.ts';

const load = (n: number) => new TftSet(JSON.parse(readFileSync(new URL(`../../src/intelligence/tft/data/set${n}.json`, import.meta.url), 'utf8')));
const S = load(17), S19 = load(19), R = rulesOf(17)!;
const I = (n: string) => `TFT_Item_${n}`, U = (n: string) => `TFT17_${n}`;
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
type Put = [string, number, number, number?, string[]?];
const board = (...units: Put[]): Board => units.reduce((b, [id, row, col, stars = 1, items = []]) => place(b, U(id), { row, col }, stars, items.map(I)), emptyBoard(R));

test('board: hex geometry', () => {
  assert.equal(hexDistance({ row: 0, col: 0 }, { row: 0, col: 3 }), 3);
  assert.equal(hexDistance({ row: 0, col: 3 }, { row: 3, col: 3 }), 3);
  assert.equal(hexDistance({ row: 1, col: 3 }, { row: 0, col: 4 }), 1);
  assert.equal(neighbors({ row: 1, col: 3 }, 8, 7).length, 6);
  for (const n of neighbors({ row: 2, col: 3 }, 8, 7)) assert.equal(hexDistance(n, { row: 2, col: 3 }), 1);
  // Turning the other board around keeps every distance.
  const a = { row: 0, col: 1 }, b = { row: 3, col: 5 };
  assert.equal(hexDistance(fieldHex(R.board, a, 0), fieldHex(R.board, b, 0)), hexDistance(fieldHex(R.board, a, 1), fieldHex(R.board, b, 1)));
  assert.equal(hexDistance(fieldHex(R.board, { row: 0, col: 3 }, 0), fieldHex(R.board, { row: 0, col: 3 }, 1)), 1);
});
test('board: place, swap, mirror, compare', () => {
  let b = board(['Leona', 0, 3], ['Ezreal', 3, 0]);
  const [l, e] = b.units;
  b = move(b, l!.key, { row: 3, col: 0 });
  assert.equal(unitAt(b, { row: 0, col: 3 })!.key, e!.key);
  assert.equal(move(b, l!.key, { row: 9, col: 0 }), b);
  assert.deepEqual(mirror(mirror(b)).units, b.units);
  const c = copyOf(b);
  assert.notEqual(c.id, b.id);
  assert.equal(compareBoards(b, c).same, 2);
  assert.equal(compareBoards(b, move(c, l!.key, { row: 2, col: 2 })).moved.length, 1);
  assert.ok(Board.safeParse(b).success);
  assert.ok(!Board.safeParse({ ...b, units: [b.units[0], { ...b.units[0], key: 'x' }] }).success);
});
test('traits: same champion counts once, emblem adds the trait', () => {
  const t = (us: { unitId: string; items: string[] }[]) => activeTraits(S, us).find((x) => x.id === 'TFT17_HPTank');
  assert.equal(t([{ unitId: U('Gragas'), items: [] }, { unitId: U('Gragas'), items: [] }])!.level, 0);
  const emblem = S.data.items.find((i) => i.kind === 'emblem' && i.traits.includes('TFT17_HPTank'))!.id;
  assert.equal(t([{ unitId: U('Gragas'), items: [] }, { unitId: U('Leona'), items: [emblem] }])!.level, 1);
  assert.equal(loadoutProblems(S, S.unit(U('Gragas'))!, [emblem]).length, 1);
});
test('items: a sheet by hand', () => {
  // Leona 2 stars with Warmog's: (700 x 1.8 + 500) x 1.18.
  const s = sheet(S, S.unit(U('Leona'))!, 2, [I('WarmogsArmor')])!;
  near(s.hp, (700 * 1.8 + 500) * 1.18); near(s.ad, 75); near(s.ehpPhysical, s.hp * 1.4);
  // Ezreal with Infinity Edge: 45 x 1.35, crit 60%.
  const e = sheet(S, S.unit(U('Ezreal'))!, 1, [I('InfinityEdge')])!;
  near(e.ad, 45 * 1.35); near(e.crit, 0.6); near(e.dps, 45 * 1.35 * 0.7 * (1 + 0.6 * 0.4));
  // Crit chance over 100% becomes half as much crit damage; a second Precision gives 10% amp.
  const c = sheet(S, S.unit(U('Ezreal'))!, 1, [I('InfinityEdge'), I('JeweledGauntlet'), I('LastWhisper')])!;
  near(c.crit, 1); near(c.critDamage, 1.4 + 0.15 / 2); near(c.amp, 0.1);
  assert.equal(sheet(S19, S19.data.units[0]!, 1, []), null);
});
test('items: fit and alternatives come from the role list and the ability', () => {
  const v = S.unit(U('Veigar'))!, f = (id: string) => itemFit(S, v, S.item(I(id))!);
  assert.equal(f('RabadonsDeathcap').fit, 'recommended'); assert.equal(f('Deathblade').fit, 'weak'); assert.equal(f('WarmogsArmor').fit, 'weak');
  const alt = alternatives(S, v, I('RabadonsDeathcap'));
  assert.ok(alt.length && alt.every((a) => a.item !== I('RabadonsDeathcap') && a.shared.length));
  assert.ok(alt.every((a) => itemFit(S, v, S.item(a.item)!).fit !== 'weak'));
});

test('coverage: every completed item is listed, every listed unit and trait exists', () => {
  for (const set of [S, S19]) for (const i of set.data.items.filter((x) => x.kind === 'completed')) assert.ok(effectOf(i), `${set.set} ${i.name}`);
  assert.deepEqual(itemStats(S19.data.items.find((i) => i.name === "Warmog's Armor")!), itemStats(S.item(I('WarmogsArmor'))!));
  for (const id of Object.keys(UNITS)) assert.ok(S.unit(id)?.stats, id);
  for (const id of Object.keys(TRAITS)) assert.ok(S.trait(id), id);
});
test('coverage: an unknown ability, item or empty board is refused', () => {
  const ok = board(['Leona', 0, 3]);
  assert.throws(() => fight(S, [ok, emptyBoard(R)], 1));
  assert.throws(() => fight(S, [ok, board(['Aatrox', 0, 3])], 1), /Aatrox/);
  assert.throws(() => fight(S, [ok, board(['Leona', 0, 3, 1, ['ThiefsGloves']])], 1), /Thief/);
  assert.equal(coverageOf(S, [ok, board(['Talon', 0, 1], ['Jax', 0, 2])]).blocking.length, 0);
});

test('fight: the first attack and cast by hand', () => {
  // Two Veigars at distance 4. Each attack: 30 AD against 15 armor, 7 mana + 2 per second.
  const f = fight(S, [board(['Veigar', 1, 3]), board(['Veigar', 2, 3])], 5);
  const casts = f.log.filter((l) => l.kind === 'cast');
  // Mana 10 + 7n + 2t: attacks at 0, 1/0.7, ... The fifth attack (t = 5.71) brings 10 + 35 + 11 = 56 >= 50; next action at 7.14.
  near(casts[0]!.t, 5 / 0.7, 1e-6);
  const dead = f.log.find((l) => l.kind === 'death')!;
  assert.ok(dead.t > casts[0]!.t);
});
test('fight: an ability by hand', () => {
  // Leona, armor and MR 40 + 25 from Protector's Vow: 100 + 1.2 x 130 = 256 magic against 45 resist.
  const f = fight(S, [board(['Leona', 0, 3, 1, ['FrozenHeart', 'SpearOfShojin']]), board(['Gragas', 0, 3, 3])], 2);
  const u = f.units[0]!;
  assert.ok(u.stats.casts >= 1 && f.winner === 1 && f.duration < 30);
  near(u.stats.magic, (256 / 1.45) * u.stats.casts, 1e-6);
  // Attacks never use Ability Power: 50 x 1.15 AD against 45 armor, critical strikes x 1.4.
  const hit = (50 * 1.15) / 1.45, crits = (u.stats.physical / hit - u.stats.attacks) / 0.4;
  near(crits, Math.round(crits), 1e-6);
});
test('fight: everything dealt is received, nobody has negative Health', () => {
  const a = board(['Leona', 0, 3, 2, ['WarmogsArmor', 'BrambleVest']], ['Jax', 0, 4, 2, ['Redemption']], ['Ezreal', 3, 0, 2, ['LastWhisper', 'InfinityEdge', 'SpearOfShojin']], ['Karma', 3, 6, 2, ['Morellonomicon', 'JeweledGauntlet']]);
  const b = board(['Mordekaiser', 0, 2, 2, ['SteraksGage']], ['Gragas', 0, 3, 2, ['RedBuff']], ['Talon', 0, 5, 2, ['GuardianAngel', 'Bloodthirster']], ['Lissandra', 3, 3, 3, ['HextechGunblade', 'BlueBuff']], ['Briar', 0, 0, 2, ['TitansResolve']]);
  for (let seed = 0; seed < 40; seed++) {
    const f = fight(S, [a, b], seed);
    const dealt = f.units.reduce((x, u) => x + u.stats.physical + u.stats.magic + u.stats.trueDamage, 0), got = f.units.reduce((x, u) => x + u.stats.received, 0);
    near(dealt, got, 1e-3);
    assert.ok(f.units.every((u) => u.hpLeft >= 0 && u.hpLeft <= 1 + 1e-9 && Object.values(u.stats).every((x) => Number.isFinite(x) && x >= 0)));
    assert.ok(f.duration <= 45);
    if (f.winner !== null) assert.ok(f.units.filter((u) => u.side !== f.winner).every((u) => u.diedAt !== null));
  }
});
test('fight: every simulated unit and item runs on both sides', () => {
  const items = S.data.items.filter((i) => i.kind === 'completed' && EFFECTS[i.id]!.trust !== 'unsupported').map((i) => i.id.slice(9));
  for (const id of Object.keys(UNITS)) for (const it of items) {
    const f = fight(S, [board([id.slice(6), 0, 3, 2, [it]], ['Leona', 0, 4]), board(['Gragas', 0, 2, 2], [id.slice(6), 2, 4, 1, [it]])], 3, false);
    assert.ok(f.units.every((u) => Object.values(u.stats).every(Number.isFinite)), `${id} ${it}`);
  }
});
test('fight: same seed, same fight; a mirror match is even', async () => {
  const a = board(['Leona', 0, 3], ['Ezreal', 3, 3]);
  assert.deepEqual(fight(S, [a, a], 9), fight(S, [a, a], 9));
  const r = (await simulateFights(S, [a, copyOf(a)], 1000, 1))!;
  assert.ok(Math.abs(r.win.share - r.loss) < 0.09, `${r.win.share} / ${r.loss}`);
  near(r.win.share + r.loss + r.undecided, 1);
  assert.ok(r.win.interval.low <= r.win.share && r.win.interval.high >= r.win.share);
  assert.equal(r.carry!.name, 'Ezreal');
  assert.equal(await simulateFights(S, [a, a], 100, 1, async () => false), null);
});
test('fight: better stars, items and traits win', async () => {
  const p = async (a: Board, b: Board) => (await simulateFights(S, [a, b], 100, 1))!.win.share;
  assert.equal(await p(board(['Gragas', 0, 3, 2]), board(['Gragas', 0, 3, 1])), 1);
  assert.ok((await p(board(['Ezreal', 3, 3, 1, ['InfinityEdge', 'LastWhisper', 'Deathblade']], ['Leona', 0, 3]), board(['Ezreal', 3, 3], ['Leona', 0, 3]))) > 0.95);
});
