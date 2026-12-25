import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeMatch } from '../../src/engine/postMatchEngine.ts';
import type { MatchSummary, MatchTimeline, TimelineEvent } from '../../src/types/match.ts';

const ME = 2;
const match = (over: Partial<MatchSummary> = {}): MatchSummary => ({
  gameId: 1, platformId: 'EUN1', createdAt: 0, durationSec: 1800, queueId: 420, gameMode: 'CLASSIC', gameVersion: '16.24.1', win: false, remake: false,
  participantId: ME, teamId: 100, championId: 64, spell1Id: 4, spell2Id: 11, lane: 'JUNGLE', level: 16, kills: 3, deaths: 1, assists: 0, cs: 130, gold: 10000,
  damage: 15000, visionScore: 30, items: [], roster: [], teams: [], deltas: { goldPerMin: [], csPerMin: [], csDiffPerMin: [], xpDiffPerMin: [] }, ...over,
} as MatchSummary);
/** The team falls behind by `drop` gold every minute, or by what the function says. */
const timeline = (events: Partial<TimelineEvent>[], drop: number | ((minute: number) => number)): MatchTimeline => ({
  frames: Array.from({ length: 31 }, (_, m) => ({ tMs: m * 60_000, goldBlue: 20_000 + m * 1000 - (typeof drop === 'number' ? drop * m : drop(m)), goldRed: 20_000 + m * 1000, myGold: 500 + m * 300, myCs: m * 5 })),
  events: events.map((e) => ({ tMs: 0, kind: 'kill', actor: 0, victim: 0, assists: [], teamId: 0, detail: '', ...e }) as TimelineEvent),
});
const kill = (sec: number, actor: number, victim: number, assists: number[] = []) => ({ tMs: sec * 1000, kind: 'kill', actor, victim, assists, teamId: actor <= 5 ? 100 : 200 }) as Partial<TimelineEvent>;
const titles = (m: MatchSummary, t: MatchTimeline | null) => analyzeMatch(m, { timeline: t, tier: 'Gold' }).turningPoints.map((p) => p.title);

test('a kill of the player is never shown as a lost skirmish, however the gold went', () => {
  const shown = titles(match(), timeline([kill(190, ME, 8, [3])], 200));
  assert.deepEqual(shown, []);
  assert.deepEqual(titles(match(), timeline([kill(190, ME, 8, [3])], -200)), ['You won an early skirmish']);
});

test('who died and who was there is told apart', () => {
  assert.deepEqual(titles(match(), timeline([kill(190, 7, ME)], 200)), ['You died in an early skirmish']);
  assert.deepEqual(titles(match(), timeline([kill(190, 7, 1)], 200)), ['Enemy got an early kill']);
  assert.deepEqual(titles(match(), timeline([kill(900, 7, 1), kill(905, 8, 3)], (m) => (m > 15 ? 1500 : 0))), ['Your team lost the fight']);
  // an even trade explains no swing
  assert.deepEqual(titles(match(), timeline([kill(300, 7, 1), kill(305, 1, 7)], 200)), []);
});

test('nothing about vision: wards have no place in the data', () => {
  const t = timeline([{ tMs: 1190_000, kind: 'ward', actor: 3 }, kill(1200, 7, ME)], 200);
  assert.ok(analyzeMatch(match(), { timeline: t }).turningPoints.every((p) => p.category !== 'Vision'));
});

test('without a timeline only what the totals say', () => {
  assert.ok(!titles(match(), null).some((t) => /laning|objectives/i.test(t)), 'no lane and objective numbers were given');
  const team = (teamId: number, dragons: number) => ({ teamId, win: false, towers: 3, inhibitors: 0, barons: 0, dragons, heralds: 0 });
  assert.ok(titles(match({ teams: [team(100, 1), team(200, 4)] }), null).includes('The enemy controlled objectives'));
  assert.ok(!titles(match({ teams: [team(100, 2), team(200, 2)] }), null).some((t) => /objectives/.test(t)));
});
