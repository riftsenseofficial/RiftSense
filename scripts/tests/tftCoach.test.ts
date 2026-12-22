import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DataStore, memoryStorage } from '../../src/intelligence/data/index.ts';
import { fromTftMatchV1 } from '../../src/intelligence/data/adapters.ts';
import { CoachingMemory } from '../../src/intelligence/memory/index.ts';
import { syncTftMatches, type TftPage } from '../../src/intelligence/app/sync.ts';
import {
  Board, Composition, STRATEGIES, TftSet, TftStore, checkBoard, compareComps, emptyBoard, fromTeam, geometry, inScope, isTft, library, patchesOf, place, planFor, report, reviewEconomy, reviewPositions, roundLabel, rulesOf, scopes, search, setsWithRules, transitions, unitsOf,
  type Finding, type RoundEntry, type RoundLog, type Scope, type TftMatch,
} from '../../src/intelligence/tft/index.ts';

const load = (n: number) => new TftSet(JSON.parse(readFileSync(new URL(`../../src/intelligence/tft/data/set${n}.json`, import.meta.url), 'utf8')));
const S = load(17), S19 = load(19), R = rulesOf(17)!, ME = 'puuid-me';
interface Opt { id: number; place: number; gold?: number; set?: number; queue?: number; version?: string; at?: number }
const raw = (o: Opt) => ({
  metadata: { match_id: `EUW1_${o.id}` },
  info: { game_datetime: o.at ?? 1_760_000_000_000 + o.id * 1000, game_length: 2000, game_version: o.version ?? 'Version 16.24.1 (x) <Releases/16.24>', queue_id: o.queue ?? 1100, tft_set_number: o.set ?? 19, participants: [{ puuid: ME, placement: o.place, level: 8, gold_left: o.gold ?? 3, last_round: 32, players_eliminated: 1, total_damage_to_players: 80, traits: [{ name: 'A', num_units: 4, tier_current: 1 }, { name: 'B', num_units: 1, tier_current: 0 }], units: [{ character_id: 'X', tier: 2, itemNames: ['I'] }] }] },
});
const draft = (o: Opt) => fromTftMatchV1(raw(o), ME, 'riot_api', 1);
const match = (o: Opt, playerId = 'p'): TftMatch => ({ ...draft(o), playerId }) as unknown as TftMatch;

test('history: averages by hand, per player, set, queue and patch', () => {
  const ms = [match({ id: 1, place: 1 }), match({ id: 2, place: 4 }), match({ id: 3, place: 7, gold: 30 }), match({ id: 4, place: 8, set: 18 }), match({ id: 5, place: 8, queue: 1090 }), match({ id: 6, place: 2, version: 'Version 16.23.1' }), match({ id: 7, place: 8 }, 'other')];
  const s: Scope = { playerId: 'p', set: 19, queueId: 1100, patch: null };
  assert.deepEqual(scopes(ms).map((x) => x.matches).sort(), [1, 1, 1, 4]);
  const r = report(inScope(ms, s));
  assert.equal(r.matches, 4); assert.equal(r.placement, (1 + 4 + 7 + 2) / 4); assert.equal(r.top4!.value, 0.75); assert.equal(r.first!.value, 0.25);
  assert.equal(r.goldLeft!.value, 39 / 4); assert.equal(r.damage!.value, 80); assert.deepEqual(r.distribution, [1, 1, 0, 1, 0, 0, 1, 0]);
  assert.deepEqual(r.traits.map((t) => t.id), ['A']);
  assert.deepEqual(patchesOf(ms, s), ['16.24', '16.23']);
  assert.equal(inScope(ms, { ...s, patch: '16.23' }).length, 1);
  assert.throws(() => report(ms.filter(isTft)));
  assert.equal(report([]).placement, null);
});
test('history: round names', () => assert.deepEqual([1, 4, 5, 11, 12, 32, null].map(roundLabel), ['1-1', '1-4', '2-1', '2-7', '3-1', '5-7', null]));

test('sync: the own row lands under the signed-in player, a repeat adds nothing', async () => {
  const st = memoryStorage(), data = new DataStore(st);
  const memory = new CoachingMemory(st, data, { calendar: () => ({ currentPatch: null, previousPatch: null, tftSet: null, seasonStart: { lol: null, tft: null } }), benchmark: () => null, knownMetric: () => false } as never);
  const page = async (): Promise<TftPage> => ({ puuid: ME, matches: [raw({ id: 1, place: 3 }), raw({ id: 2, place: 5 }), { broken: true }], fetched: 20, allOk: false });
  const player = { puuid: 'lcu', gameName: 'Me', tagLine: 'EUW' };
  assert.deepEqual(await syncTftMatches(data, memory, page, 'profile', player, 0, 1), { added: 2, found: 20, rejected: 1, complete: false, more: true });
  assert.equal((await syncTftMatches(data, memory, page, 'profile', player, 0, 2)).added, 0);
  const [p] = await data.players();
  assert.ok(p!.aliases.some((a) => a.value === 'lcu'));
  assert.equal((await data.matches(p!.playerId, 'tft')).length, 2);
});

const entry = (round: string, x: Partial<RoundEntry> = {}): RoundEntry => ({ round, goldAtFight: null, level: null, health: null, rerolls: null, xpBought: null, result: null, ...x });
const find = (l: Finding[], id: string) => l.find((x) => x.id === id)!;
test('economy review: final numbers alone activate only the gold check', () => {
  const m = match({ id: 1, place: 6, gold: 34, set: 17 });
  const f = reviewEconomy(m, null, R);
  assert.equal(find(f, 'excess_gold').status, 'look');
  assert.deepEqual(f.filter((x) => x.status !== 'unavailable').map((x) => x.id), ['excess_gold']);
  assert.equal(find(reviewEconomy(match({ id: 1, place: 1, gold: 60, set: 17 }), null, R), 'excess_gold').status, 'ok');
});
test('economy review: a round log activates each check whose numbers are there', () => {
  const m = match({ id: 1, place: 6, set: 17 });
  const log = (rounds: RoundEntry[]): RoundLog => ({ matchId: m.identity.matchId, playerId: 'p', source: 'typed', rounds });
  const gold = log(['3-1', '3-2', '3-3', '3-5', '3-6'].map((r, i) => entry(r, { goldAtFight: [19, 29, 40, 50, 60][i]! })));
  const a = reviewEconomy(m, gold, R);
  assert.deepEqual((find(a, 'missed_interest') as { rounds: string[] }).rounds, ['3-1', '3-2']);
  assert.equal(find(a, 'reroll_spending').status, 'unavailable'); assert.equal(find(a, 'late_stabilization').status, 'unavailable');
  const full = log([
    entry('3-1', { goldAtFight: 60, health: 90, level: 5, rerolls: 0, result: 'loss' }), entry('3-2', { goldAtFight: 62, health: 80, level: 5, rerolls: 0, result: 'loss' }), entry('3-5', { goldAtFight: 65, health: 60, level: 5, rerolls: 0, result: 'loss' }),
    entry('4-1', { goldAtFight: 20, health: 40, level: 6, rerolls: 22, result: 'loss' }), entry('4-5', { goldAtFight: 4, health: 30, level: 7, rerolls: 20, result: 'win' }), entry('5-1', { goldAtFight: 5, health: 20, level: 7, rerolls: 0, result: 'win' }),
  ]);
  const b = reviewEconomy(m, full, R, STRATEGIES.standard.levels);
  // 90 -> 40 without a win; 3 lost rounds over 60 gold; 44 + 40 gold rolled twice; level 6 at 4-1 instead of 3-2.
  assert.equal(find(b, 'late_stabilization').status, 'look'); assert.equal(find(b, 'spending').status, 'look'); assert.equal(find(b, 'reroll_spending').status, 'look');
  assert.deepEqual((find(b, 'late_level') as { rounds: string[] }).rounds, ['4-1', '4-5', '5-1']);
  assert.equal(find(b, 'early_level').status, 'ok');
  assert.throws(() => reviewEconomy(match({ id: 2, place: 6, set: 17 }), full, R)); assert.throws(() => reviewEconomy(match({ id: 1, place: 6, set: 19 }), null, R));
});

test('compositions: every library board is valid, legal and from one set', () => {
  for (const set of [S, S19]) {
    const all = library(set, rulesOf(set.set)!);
    assert.ok(all.length > 20);
    assert.equal(new Set(all.map((c) => c.id)).size, all.length);
    for (const c of all) {
      assert.ok(Composition.safeParse(c).success, c.name);
      assert.equal(new Set(unitsOf(c)).size, c.late.units.length); assert.equal(c.difficulty, null);
      const t = c.traits.required[0]!, min = Number(c.name.split(' ').pop());
      assert.ok(unitsOf(c).filter((u) => set.unit(u)!.traits.includes(t)).length >= min, c.name);
      for (const s of [c.early, c.mid, c.late]) { assert.equal(s.units.length, s.level, c.name); assert.equal(new Set(s.units.map((u) => `${u.row}:${u.col}`)).size, s.units.length); }
      for (const x of transitions(c, all)) assert.ok(x.id !== c.id);
    }
  }
  assert.throws(() => library(S, rulesOf(19)!));
});
test('compositions: search, compare and an own team', () => {
  const all = library(S, R), sniper = search(S, all, { q: 'sniper', styles: [], maxCost: null, favorites: null });
  assert.ok(sniper.length && sniper.length < all.length);
  assert.equal(search(S, all, { q: '', styles: [], maxCost: null, favorites: new Set([all[2]!.id]) }).length, 1);
  assert.equal(compareComps(S, all[0]!, all[0]!).onlyA.length, 0);
  const own = fromTeam(S, 'Mine', [{ unitId: 'TFT17_Leona', row: 0, col: 3 }, { unitId: 'TFT17_Mordekaiser', row: 0, col: 4 }, { unitId: 'TFT17_Ezreal', row: 3, col: 0 }], 'reroll');
  assert.ok(Composition.safeParse(own).success); assert.equal(own.mainCarry, 'TFT17_Ezreal'); assert.equal(own.mainTank, 'TFT17_Mordekaiser'); assert.deepEqual(own.traits.required, ['TFT17_ShieldTank']);
  assert.equal(own.boardGold, 1 + 6 + 3);
});

const put = (b: Board, id: string, row: number, col: number, stars = 1) => place(b, `TFT17_${id}`, { row, col }, stars);
test('positioning: geometry by hand', () => {
  // Carry in the open in row 1: the enemy steps on row 0 next to it.
  let b = put(put(emptyBoard(R), 'Ezreal', 1, 3), 'Leona', 0, 0);
  let g = geometry(S, b);
  assert.equal(g.carrySteps, 1); assert.equal(g.tanksInFront, 1); assert.deepEqual(g.open, []);
  b = put(put(emptyBoard(R), 'Ezreal', 3, 0), 'Leona', 0, 6);
  g = geometry(S, b);
  assert.equal(g.carrySteps, 3); assert.equal(g.open.length, 1); assert.equal(g.pairs, 0);
  assert.equal(checkBoard(S, b, null).filter((c) => c.status === 'unavailable').length, 3);
  assert.ok(checkBoard(S19, { ...emptyBoard(rulesOf(19)!), units: [{ key: 'a', unitId: S19.data.units[0]!.id, stars: 1, items: [], row: 0, col: 0 }] }, null).filter((c) => c.status === 'unavailable').length === 5);
});
test('positioning: alternatives keep the same units, only clear improvements are shown', async () => {
  const mine = put(put(put(emptyBoard(R), 'Ezreal', 0, 3, 2), 'Leona', 3, 3), 'Gragas', 3, 4), enemy = put(put(put(emptyBoard(R), 'Jax', 0, 3), 'Briar', 0, 2), 'Veigar', 3, 3);
  const r = (await reviewPositions(S, mine, enemy, 100, 1))!;
  assert.ok(r.simulated); assert.equal(r.original.checks.filter((c) => c.status === 'unavailable').length, 0);
  const team = (b: Board) => b.units.map((u) => u.unitId + u.stars).sort().join();
  for (const a of r.alternatives) { assert.equal(team(a.board), team(mine)); assert.ok(a.sim!.win.interval.low > r.original.sim!.win.interval.high); assert.ok(Board.safeParse(a.board).success); }
  assert.ok(r.alternatives.length > 0);
  const plain = (await reviewPositions(S, mine, null, 100, 1))!;
  assert.ok(!plain.simulated && plain.alternatives.length > 0 && plain.alternatives.every((a) => a.win === null));
  assert.equal(await reviewPositions(S, mine, enemy, 100, 1, async () => false), null);
});

test('store: saves, replaces, refuses what it cannot read', async () => {
  const st = memoryStorage(), s = new TftStore(st), b = put(emptyBoard(R, 'one'), 'Leona', 0, 3);
  await s.saveBoard(b); await s.saveBoard({ ...b, name: 'two' });
  assert.deepEqual((await s.read()).boards.map((x) => x.name), ['two']);
  await s.favorite('x', true); await s.favorite('x', true); assert.deepEqual((await s.read()).favorites, ['x']);
  await s.savePlan({ set: 19, patch: '19.2', strategy: { ...STRATEGIES.fast8, floor: 20 } });
  assert.equal(planFor(await s.read(), 19, '19.2', 'fast8')!.strategy.floor, 20); assert.equal(planFor(await s.read(), 17, '19.2', 'fast8'), null);
  for (let i = 0; i < 59; i++) await s.saveBoard({ ...b, id: `b${i}` });
  await assert.rejects(s.saveBoard({ ...b, id: 'last' }), /full/);
  await assert.rejects(new TftStore(memoryStorage({ tft: { v: 2 } })).read());
  assert.deepEqual(setsWithRules(), [19, 17]);
});
