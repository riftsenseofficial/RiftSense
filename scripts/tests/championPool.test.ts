import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPool, eligibleFor, shrunkWinRate, DEFAULT_POOL, poolReason } from '../../src/engine/championPool.ts';
import type { MatchSummary } from '../../src/types/match.ts';

const NOW = Date.UTC(2026, 11, 17);
const DAY = 86_400_000;
let id = 1;
const game = (championId: number, lane: string, win: boolean, o: Partial<MatchSummary> = {}): MatchSummary =>
  ({ gameId: id++, platformId: 'EUW1', createdAt: NOW - 2 * DAY, durationSec: 1800, queueId: 420, gameMode: 'CLASSIC', win, participantId: 1, teamId: 100, championId, spell1Id: 4, spell2Id: 14, lane, level: 15, kills: 0, deaths: 0, assists: 0, ...o }) as MatchSummary;
const many = (championId: number, lane: string, wins: number, losses: number, o: Partial<MatchSummary> = {}) => [
  ...Array.from({ length: wins }, () => game(championId, lane, true, o)),
  ...Array.from({ length: losses }, () => game(championId, lane, false, o)),
];

test('Bayes pull: 3-0 is not 100 %, a long good record stays good', () => {
  assert.equal(shrunkWinRate(3, 3, 50, 15), 58.3);
  assert.equal(shrunkWinRate(30, 40, 50, 15), 68.2);
});

test('only champions you played 5+ times in that role with a good win rate are eligible', () => {
  const pool = buildPool([
    ...many(103, 'MIDDLE', 6, 2), // Ahri 6-2: in
    ...many(7, 'MIDDLE', 2, 1), // LeBlanc 3 games: too few
    ...many(1, 'MIDDLE', 2, 6), // Annie 2-6: bad win rate
    ...many(103, 'TOP', 1, 0), // Ahri top once: not a top pick
  ], NOW);
  assert.deepEqual(eligibleFor(pool, 'MIDDLE').map((e) => e.championId), [103]);
  assert.deepEqual(eligibleFor(pool, 'TOP'), []);
  const annie = pool.byRole.get('MIDDLE')!.find((e) => e.championId === 1)!;
  assert.equal(annie.eligible, false);
  assert.ok(annie.shrunkWr < DEFAULT_POOL.minWr);
});

test('old games, remakes, ARAM and unknown lanes do not count', () => {
  const pool = buildPool([
    ...many(103, 'MIDDLE', 5, 0, { createdAt: NOW - 120 * DAY }),
    ...many(103, 'MIDDLE', 5, 0, { remake: true }),
    ...many(103, 'MIDDLE', 5, 0, { queueId: 450 }),
    ...many(103, '', 5, 0),
  ], NOW);
  assert.equal(pool.counted, 0);
  assert.deepEqual(eligibleFor(pool, 'MIDDLE'), []);
});

test('the same game listed twice counts once; thresholds can be changed', () => {
  const g = many(103, 'MIDDLE', 3, 0);
  const pool = buildPool([...g, ...g], NOW, { ...DEFAULT_POOL, minGames: 3 });
  assert.equal(pool.counted, 3);
  assert.equal(eligibleFor(pool, 'MIDDLE').length, 1);
  assert.equal(poolReason(eligibleFor(pool, 'MIDDLE')[0]!), 'your 100% win rate over 3 games (3-0)');
});

test('the champion base win rate (meta) is the prior: 5-5 on a 46 % champion is below 48 %', () => {
  const pool = buildPool(many(1, 'MIDDLE', 5, 5), NOW, DEFAULT_POOL, () => 46);
  assert.equal(eligibleFor(pool, 'MIDDLE').length, 0);
});
