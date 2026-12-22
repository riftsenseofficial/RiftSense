import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnalysisResult, GamePatch, MatchSummary, compareMeans, confidenceFor, parsePatch, patchesFromVersions } from '../../src/intelligence/core/index.ts';
import {
  DataError, DataStore, JobQueue, RateLimiter, SourceClient, StaticDataRegistry, TtlCache, LIMITS,
  fromAppMatch, fromJsonFile, fromManual, fromMatchV5, fromTftJournal, fromTftMatchV1, fromTimelineV5, memoryStorage, withRetry,
  type Clock, type DocStorage, type MatchDraft, type PlayerDraft,
} from '../../src/intelligence/data/index.ts';
import { CoachingMemory, deathsBeforeObjectives, selectWindow, type GameCalendar } from '../../src/intelligence/memory/index.ts';
import { rankBenchmark } from '../../src/intelligence/app/benchmark.ts';
import { playerDraft, syncHistory, syncTftJournal, type SyncSource } from '../../src/intelligence/app/sync.ts';
import type { MatchSummary as AppMatch } from '../../src/types/match.ts';

// All ids and stats below are made up for the tests.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 20);
const me: PlayerDraft = { aliases: [{ kind: 'lcu_puuid', value: 'me' }, { kind: 'riot_id', value: 'Me#EUW' }], riotId: 'Me#EUW' };

/** Time that only moves when somebody sleeps. */
function fakeClock(): Clock & { t: number; slept: number[] } {
  const c = { t: 1_000_000, slept: [] as number[], now: () => c.t, sleep: async (ms: number) => { c.slept.push(ms); c.t += ms; } };
  return c;
}

const v5 = (n = 1, over: Record<string, unknown> = {}, info: Record<string, unknown> = {}) => ({
  metadata: { matchId: `EUW1_${n}`, participants: Array.from({ length: 10 }, (_, i) => (i === 2 ? 'me' : `p${i}`)) },
  info: {
    gameId: n, platformId: 'EUW1', queueId: 420, gameMode: 'CLASSIC', gameVersion: '16.24.735.1234', gameCreation: NOW - n * DAY, gameStartTimestamp: NOW - n * DAY + 1000,
    gameEndTimestamp: NOW - n * DAY + 1_801_000, gameDuration: 1800,
    participants: Array.from({ length: 10 }, (_, i) => ({
      puuid: i === 2 ? 'me' : `p${i}`, participantId: i + 1, teamId: i < 5 ? 100 : 200, championId: 10 + i, teamPosition: ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'][i % 5], champLevel: 15,
      kills: 4, deaths: 3, assists: 5, totalMinionsKilled: 180, neutralMinionsKilled: 6, goldEarned: 12_000, totalDamageDealtToChampions: 20_000, visionScore: 20,
      item0: 1001, item1: 3006, item2: 0, item3: 0, item4: 0, item5: 0, item6: 3340, win: i < 5, gameEndedInEarlySurrender: false, ...(i === 2 ? over : {}),
    })),
    ...info,
  },
});

const app = (n: number, over: Partial<AppMatch> = {}): AppMatch => ({
  gameId: n, platformId: 'EUW1', createdAt: NOW - n * DAY, durationSec: 1800, queueId: 420, gameMode: 'CLASSIC', gameVersion: '16.24.735.1', win: n % 2 === 0, remake: false, participantId: 3, teamId: 100, championId: 99,
  spell1Id: 4, spell2Id: 14, lane: 'MIDDLE', level: 15, kills: 5, deaths: 4, assists: 6, cs: 190, gold: 12_000, damage: 20_000, visionScore: 22, items: [3006, 0, 0, 0, 0, 0, 3340], roster: [], teams: [],
  deltas: { goldPerMin: [], csPerMin: [], csDiffPerMin: [], xpDiffPerMin: [] }, ...over,
});
const many = (n: number, over: (i: number) => Partial<AppMatch> = () => ({})): MatchDraft[] => Array.from({ length: n }, (_, i) => fromAppMatch(app(i + 1, over(i)), 'league_client', NOW));

const calendar: GameCalendar = { currentPatch: '16.24', previousPatch: '16.23', tftSet: null, seasonStart: { lol: Date.UTC(2026, 0, 8), tft: null } };

async function setup(drafts: MatchDraft[], player = me, tier: string | null = 'Gold') {
  const storage = memoryStorage();
  const data = new DataStore(storage);
  const memory = new CoachingMemory(storage, data, { calendar: () => calendar, benchmark: rankBenchmark(tier), now: () => NOW });
  const { playerId } = await data.ingest(player, drafts, { automatic: true });
  await memory.linkPlayer('user', playerId);
  return { storage, data, memory, playerId };
}

const code = (c: string) => (e: unknown) => e instanceof DataError && e.code === c;

// ------------------------------------------------------------------ core

test('patch comes from the version text and stays null when unknown', () => {
  assert.equal(parsePatch('16.24.735.1234').patch, '16.24');
  assert.equal(parsePatch('Version 16.4.735.1 (Feb 9 2026/10:00:00) [PUBLIC] <Releases/16.4>').patch, '16.4');
  for (const raw of ['', null, undefined, 'unknown']) assert.equal(parsePatch(raw).patch, null);
  assert.deepEqual(patchesFromVersions(['16.24.1', '16.23.2', '16.23.1', 'lolpatch_7.20']), { current: '16.24', previous: '16.23' });
  assert.ok(!GamePatch.safeParse({ patch: 'latest', raw: null, tftSet: null }).success);
});

test('confidence grows with the sample and respects a cap', () => {
  assert.deepEqual([3, 7, 15, 40].map((n) => confidenceFor(n).level), ['insufficient', 'low', 'medium', 'high']);
  assert.equal(confidenceFor(40, { level: 'medium', reason: 'x' }).level, 'medium');
  assert.equal(confidenceFor(3, { level: 'medium', reason: 'x' }).level, 'insufficient');
  assert.equal(compareMeans([1, 9, 2, 8], [2, 9, 3, 8]).clear, false);
  assert.equal(compareMeans([5, 5, 5], [5, 5, 5]).clear, false);
});

// ------------------------------------------------------------------ adapters

test('Match-V5: only the chosen player, missing values are null and never zero', () => {
  const d = fromMatchV5(v5(7, { visionScore: undefined, deaths: 'three' }), 'me', 'riot_api', NOW);
  assert.equal(d.identity.matchId, 'lol:EUW1_7');
  assert.ok(d.stats.game === 'lol');
  assert.deepEqual([d.stats.visionScore, d.stats.deaths, d.stats.cs, d.stats.teamKills], [null, null, 186, 20]);
  assert.deepEqual(d.stats.items, [1001, 3006, 3340]);
  assert.ok(!JSON.stringify(d).includes('p0'), 'no other player may be stored');
  assert.throws(() => fromMatchV5(v5(), 'somebody', 'riot_api', NOW), code('invalid'));
  assert.throws(() => fromMatchV5({ status: { status_code: 403 } }, 'me', 'riot_api', NOW), code('invalid'));
});

test('Match-V5: old matches give the duration in milliseconds, remakes are neither win nor loss', () => {
  assert.equal(fromMatchV5(v5(1, {}, { gameEndTimestamp: undefined, gameDuration: 1_800_000 }), 'me', 'riot_api', NOW).durationSec, 1800);
  assert.equal(fromMatchV5(v5(1, { gameEndedInEarlySurrender: true }), 'me', 'riot_api', NOW).result, 'remake');
  assert.equal(fromMatchV5(v5(1, { win: undefined }), 'me', 'riot_api', NOW).result, null);
});

const tftDoc = (n = 5, over = {}) => ({
  metadata: { match_id: `EUW1_${n}` },
  info: { queue_id: 1100, game_datetime: NOW - n * DAY, game_length: 2100.4, game_version: 'Linux Version 16.24.1 (x) <Releases/16.24>', tft_set_number: 16,
    participants: [{ puuid: 'other', placement: 1 }, { puuid: 'me', placement: 3, level: 8, gold_left: 4, last_round: 33, units: [{ character_id: 'TFT_A', tier: 2, itemNames: ['X'] }], traits: [{ name: 'T1', num_units: 4, tier_current: 2 }], ...over }] },
});

test('TFT Match-V1 keeps set and placement, without inventing a win', () => {
  const d = fromTftMatchV1(tftDoc(), 'me', 'json_import', NOW);
  assert.ok(d.stats.game === 'tft');
  assert.deepEqual([d.stats.placement, d.patch.tftSet, d.patch.patch, d.result, d.stats.playersEliminated], [3, 16, '16.24', null, null]);
});

test('app matches: zeros written for absent fields are read as unknown, real zeros stay', () => {
  const empty = fromAppMatch(app(1, { level: 0, gold: 0, kills: 0, deaths: 0, assists: 0, cs: 0, damage: 0, visionScore: 0, win: false, gameVersion: '', platformId: '' }), 'league_client', NOW);
  assert.ok(empty.stats.game === 'lol');
  assert.deepEqual([empty.stats.kills, empty.stats.deaths, empty.result, empty.patch.patch, empty.identity.matchId], [null, null, null, null, 'lol:UNKNOWN_1']);
  const real = fromAppMatch(app(1, { deaths: 0 }), 'league_client', NOW);
  assert.ok(real.stats.game === 'lol' && real.stats.deaths === 0);
});

const timelineDoc = (n = 1, holes = false) => ({
  metadata: { matchId: `EUW1_${n}`, participants: v5().metadata.participants },
  info: { frames: [{ timestamp: 60_000,
    participantFrames: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, { participantId: i + 1, totalGold: holes && i === 7 ? undefined : i < 5 ? 600 : 500, minionsKilled: 5, jungleMinionsKilled: 0 }])),
    events: [
      { type: 'CHAMPION_KILL', timestamp: 600_000, killerId: 8, victimId: 3, assistingParticipantIds: [6] },
      { type: 'ELITE_MONSTER_KILL', timestamp: 640_000, killerId: 7, killerTeamId: 200, monsterType: 'DRAGON' },
      { type: 'WARD_PLACED', timestamp: 100, creatorId: 9 },
      { type: 'WARD_PLACED', timestamp: 200, creatorId: 3 },
    ] }] },
});

test('timeline: seen from the player, incomplete frames are dropped, other wards are not kept', () => {
  const t = fromTimelineV5(timelineDoc(), 'me', 'riot_api', NOW);
  assert.deepEqual(t.frames, [{ tMs: 60_000, teamGoldDiff: 500, playerGold: 600, playerCs: 5 }]);
  assert.deepEqual(t.events.map((e) => [e.kind, e.involvement, e.side]), [['ward', 'actor', null], ['kill', 'victim', 'enemy'], ['monster', 'none', 'enemy']]);
  assert.equal(deathsBeforeObjectives({ ...t, playerId: 'x' }), 1);
  assert.equal(fromTimelineV5(timelineDoc(1, true), 'me', 'riot_api', NOW).frames.length, 0);
});

test('a file with mixed documents imports the good ones and names the bad ones', () => {
  const r = fromJsonFile([v5(1), tftDoc(2), timelineDoc(1), { hello: 1 }, null], 'me', NOW);
  assert.deepEqual([r.matches.length, r.timelines.length, r.rejected.map((x) => x.index)], [2, 1, [3, 4]]);
  assert.throws(() => fromJsonFile([], ' ', NOW), code('invalid'));
});

// ------------------------------------------------------------------ store

test('the same match from two sources is stored once and completed, the official value wins', async () => {
  const { data, playerId } = await setup([fromAppMatch(app(1, { platformId: '', kills: 9 }), 'league_client', NOW)]);
  const r = await data.ingest({ aliases: [{ kind: 'riot_puuid', value: 'riot-me' }, me.aliases[1]!], riotId: 'Me#EUW' }, [fromMatchV5(v5(1), 'me', 'riot_api', NOW)], { automatic: true });
  assert.equal(r.playerId, playerId, 'the Riot ID links the two PUUIDs of one account');
  const [m, ...rest] = await data.matches(playerId);
  assert.equal(rest.length, 0);
  assert.ok(m!.stats.game === 'lol');
  assert.deepEqual([m!.identity.matchId, m!.stats.kills, m!.sources.length, m!.missing], ['lol:EUW1_1', 4, 2, []]);
  const again = await data.ingest(me, [fromAppMatch(app(1, { kills: 9 }), 'league_client', NOW + 5)], { automatic: true });
  assert.deepEqual([again.added.length, again.updated.length, again.unchanged], [0, 0, 1], 'a weaker source changes nothing');
});

test('a Riot ID taken over by another account does not merge two players', async () => {
  const { data, playerId } = await setup(many(1));
  const other = await data.ingest({ aliases: [{ kind: 'lcu_puuid', value: 'thief' }, me.aliases[1]!], riotId: 'Me#EUW' }, [], { automatic: true });
  assert.notEqual(other.playerId, playerId);
});

test('invalid records are refused with a reason and missing fields are listed', async () => {
  const { data } = await setup([]);
  const bad = fromManual({ entryId: 'x', queueId: 420, playedAt: NOW, stats: { game: 'lol', kills: -3 } }, NOW);
  const good = fromManual({ entryId: 'y', queueId: 420, playedAt: NOW, stats: { game: 'lol', kills: 3 } }, NOW);
  const r = await data.ingest(me, [bad, good], { automatic: false });
  assert.deepEqual([r.added.length, r.rejected.length], [1, 1]);
  assert.match(r.rejected[0]!.reason, /kills/);
  const [m] = await data.matches();
  assert.ok(m!.missing.includes('deaths') && m!.missing.includes('patch') && !m!.missing.includes('kills'));
  MatchSummary.parse(m);
});

test('deleted matches stay deleted for syncs, adding by hand brings them back', async () => {
  const { data, playerId } = await setup(many(3));
  assert.equal(await data.deleteMatch(playerId, 'lol:EUW1_2'), true);
  const sync = await data.ingest(me, [...many(3), fromAppMatch(app(2, { platformId: '' }), 'league_client', NOW)], { automatic: true });
  assert.deepEqual([sync.added.length, sync.skippedDeleted], [0, 2]);
  assert.equal((await data.ingest(me, many(3), { automatic: false })).added.length, 1);
});

test('a failed read or write is an error, never an empty or lost memory', async () => {
  let broken = true;
  const inner = memoryStorage();
  const storage: DocStorage = { read: inner.read, write: async (d, v) => { if (broken) throw new Error('disk full'); return inner.write(d, v); } };
  const data = new DataStore(storage);
  await assert.rejects(data.ingest(me, many(1), { automatic: true }), code('storage'));
  assert.equal((await data.matches()).length, 0, 'what was not saved does not count');
  broken = false;
  assert.equal((await data.ingest(me, many(1), { automatic: true })).added.length, 1);
  const noRead = new DataStore({ read: async () => { throw new Error('locked'); }, write: async () => assert.fail('must not write') });
  await assert.rejects(noRead.ingest(me, many(1), { automatic: true }), code('storage'));
});

test('documents of a newer app are not touched; damaged records are set aside', async () => {
  const newer = new DataStore({ read: async () => ({ schemaVersion: 99, matches: [] }), write: async () => assert.fail('must not write') });
  await assert.rejects(newer.ingest(me, many(1), { automatic: true }), code('newer_schema'));
  const { data, playerId } = await setup(many(1));
  const [ok] = await data.matches(playerId);
  const mixed = new DataStore(memoryStorage({ matches: { schemaVersion: 1, matches: [ok, { broken: true }] } }));
  assert.equal((await mixed.matches()).length, 1);
  assert.equal((await mixed.quarantined()).length, 1);
});

test('parallel changes do not lose each other and the history stays bounded', async () => {
  const { data, playerId } = await setup([]);
  await Promise.all(many(20).map((m) => data.ingest(me, [m], { automatic: true })));
  assert.equal((await data.matches(playerId)).length, 20);
  await data.ingest(me, many(LIMITS.matchesPerPlayer + 40), { automatic: true });
  const all = await data.matches(playerId);
  assert.equal(all.length, LIMITS.matchesPerPlayer);
  assert.equal(all[0]!.identity.sourceId, '1', 'newest first');
});

test('the largest allowed history fits the 2 MB limit of the local database', async () => {
  const sizes: Record<string, number> = {};
  const inner = memoryStorage();
  const data = new DataStore({ read: inner.read, write: async (d, v) => { sizes[d] = JSON.stringify(v).length; return inner.write(d, v); } });
  const units = Array.from({ length: 9 }, (_, i) => ({ character_id: `TFT16_ChampionName${i}`, tier: 2, itemNames: ['TFT_Item_LongItemName1', 'TFT_Item_LongItemName2'] }));
  const traits = Array.from({ length: 10 }, (_, i) => ({ name: `TFT16_TraitName${i}`, num_units: 3, tier_current: 1 }));
  for (let p = 0; p < 4; p++) {
    const drafts = Array.from({ length: 300 }, (_, i) => fromTftMatchV1(tftDoc(i + 1, { units, traits }), 'me', 'riot_api', NOW));
    await data.ingest({ aliases: [{ kind: 'riot_puuid', value: `acc${p}` }], riotId: null }, drafts, { automatic: true });
  }
  assert.ok(sizes.matches! < 2 * 1024 * 1024, `matches: ${sizes.matches} bytes`);
});

test('library: only finished recordings and hand-written training data', async () => {
  const { data } = await setup([]);
  const rec = { id: 'r1', game: 'lol' as const, playerId: null, matchId: null, fileName: 'g.mp4', sizeBytes: 10, durationSec: null, addedAt: NOW, completedGame: true as const };
  await data.addRecording(rec);
  assert.throws(() => data.addRecording({ ...rec, completedGame: false as unknown as true }), code('invalid'));
  assert.throws(() => data.addTrainingExample({ id: 't', game: 'lol', situation: 'long enough text', answer: 'long enough text', origin: 'written_by_user', patch: null, containsRiotApiData: true as unknown as false, createdAt: NOW }), code('invalid'));
  assert.equal((await data.library()).recordings.length, 1);
});

// ------------------------------------------------------------------ transport and jobs

test('rate limiter keeps both windows and a pause holds everybody', async () => {
  const c = fakeClock();
  const l = new RateLimiter([{ limit: 2, perMs: 1000 }, { limit: 3, perMs: 10_000 }], c);
  const at: number[] = [];
  for (let i = 0; i < 4; i++) { await l.acquire(); at.push(c.t - 1_000_000); }
  assert.deepEqual(at, [0, 0, 1000, 10_000]);
  l.pause(60_000);
  await l.acquire();
  assert.ok(c.t - 1_000_000 >= 70_000);
});

test('retry: only for temporary failures, respects Retry-After, gives up', async () => {
  const c = fakeClock();
  let n = 0;
  assert.equal(await withRetry(async () => { if (++n < 3) throw new DataError('rate_limited', '429', 9000); return 'ok'; }, { clock: c }), 'ok');
  assert.ok(c.slept.every((s) => s >= 9000));
  n = 0;
  await assert.rejects(withRetry(async () => { n++; throw new DataError('unauthorized', '403'); }, { clock: c }));
  assert.equal(n, 1);
  n = 0;
  await assert.rejects(withRetry(async () => { n++; throw new DataError('network', 'x'); }, { clock: c, attempts: 3 }));
  assert.equal(n, 3);
});

test('source client: equal calls share one request, failures are not cached, old entries expire', async () => {
  const c = fakeClock();
  const client = new SourceClient(new RateLimiter([{ limit: 100, perMs: 1000 }], c), new TtlCache(2, c), { clock: c, attempts: 1 });
  let calls = 0;
  const load = async () => ++calls;
  assert.deepEqual(await Promise.all([client.fetch('a', 1000, load), client.fetch('a', 1000, load)]), [1, 1]);
  c.t += 1001;
  assert.equal(await client.fetch('a', 1000, load), 2);
  await assert.rejects(client.fetch('b', 1000, async () => { throw new DataError('network', 'x'); }));
  assert.equal(await client.fetch('b', 1000, load), 3);
});

test('static data never answers with another version', () => {
  const s = new StaticDataRegistry();
  s.register('lol', 'items', '16.23.1', { a: 1 });
  assert.deepEqual(s.get('lol', 'items', '16.24.1'), { status: 'unavailable', wanted: '16.24.1', available: ['16.23.1'] });
  assert.equal(s.get('lol', 'items', '16.23.1').status, 'ok');
});

test('jobs run one by one, wait during a game, share a key and report failures', async () => {
  let playing = true;
  const q = new JobQueue({ mayRun: () => !playing, retry: { attempts: 1 } });
  const order: string[] = [];
  const a = q.enqueue('sync', 'a', async () => void order.push('a'));
  assert.equal(q.enqueue('sync', 'a', async () => void order.push('twice')), a);
  const b = q.enqueue('sync', 'b', async () => { throw new Error('boom'); });
  const c = q.enqueue('sync', 'c', async () => void order.push('c'));
  assert.equal(q.cancel(q.list().find((j) => j.key === 'c')!.id), true);
  assert.deepEqual(order, []);
  playing = false;
  q.resume();
  assert.deepEqual([(await a).status, (await b).status, (await b).error, (await c).status], ['done', 'failed', 'boom', 'cancelled']);
  assert.deepEqual(order, ['a']);
});

// ------------------------------------------------------------------ memory

test('windows say when they are partial or unavailable instead of guessing', async () => {
  const { data, playerId } = await setup(many(12, (i) => ({ gameVersion: i < 4 ? '16.24.1.1' : i < 10 ? '16.23.1.1' : '' })));
  const m = await data.matches(playerId);
  const pick = (k: Parameters<typeof selectWindow>[0], cal = calendar) => { const w = selectWindow(k, 'lol', m, cal); return [w.status, w.matches.length]; };
  assert.deepEqual(pick('last_10'), ['ok', 10]);
  assert.deepEqual(pick('last_20'), ['partial', 12]);
  assert.deepEqual(pick('current_patch'), ['partial', 4]);
  assert.deepEqual(pick('previous_patch'), ['partial', 6]);
  assert.deepEqual(pick('current_season'), ['ok', 12]);
  assert.deepEqual(pick('current_tft_set'), ['unavailable', 0]);
  assert.deepEqual(pick('current_patch', { ...calendar, currentPatch: null }), ['unavailable', 0]);
  assert.deepEqual(selectWindow('current_tft_set', 'tft', [], calendar).status, 'unavailable');
});

test('few matches: facts yes, conclusions no', async () => {
  const { memory, playerId } = await setup(many(9, () => ({ deaths: 15, cs: 40 })));
  const r = await memory.report('user', playerId, 'lol', 'last_20');
  assert.equal(r.window.status, 'partial');
  assert.equal(r.observations.find((o) => o.metric === 'deaths_per_10')!.value, 5);
  assert.deepEqual([r.conclusions, r.progress], [[], []]);
});

test('conclusions carry evidence, sample size, confidence and patch', async () => {
  const { memory, playerId } = await setup(many(40, (i) => ({ deaths: 12, cs: 90 + (i % 5) })));
  const r = await memory.report('user', playerId, 'lol', 'last_50');
  const topics = r.conclusions.map((c) => c.insight.topic);
  for (const t of ['weakness:lol:MIDDLE:cs_per_min', 'repeated_mistake:lol:many_deaths', 'repeated_mistake:lol:low_farm', 'preference:lol:role:MIDDLE', 'preference:lol:champion:99']) assert.ok(topics.includes(t), t);
  for (const { insight } of r.conclusions) AnalysisResult.parse(insight);
  const farm = r.conclusions.find((c) => c.insight.topic === 'weakness:lol:MIDDLE:cs_per_min')!;
  assert.deepEqual([farm.insight.confidence.level, farm.insight.confidence.sampleSize, farm.status, farm.insight.patch], ['medium', 40, 'tentative', '16.24']);
  assert.match(farm.insight.explanation, /approximate Gold average/);
  const again = await memory.report('user', playerId, 'lol', 'last_50');
  assert.deepEqual(again.conclusions.map((c) => c.insight.id), r.conclusions.map((c) => c.insight.id));
});

test('no known rank, no comparison; "Unranked" is not a rank', async () => {
  for (const tier of [null, 'Unranked', '']) {
    const { memory, playerId } = await setup(many(40, () => ({ cs: 60 })), me, tier);
    const r = await memory.report('user', playerId, 'lol', 'last_50');
    assert.equal(r.conclusions.filter((c) => c.insight.type === 'weakness' || c.insight.type === 'strength').length, 0);
  }
});

test('a conclusion disappears when the matches no longer support it', async () => {
  const { data, memory, playerId } = await setup(many(20, () => ({ createdAt: NOW - 100 * DAY, deaths: 12 })));
  const has = async () => (await memory.report('user', playerId, 'lol', 'last_20')).conclusions.some((c) => c.insight.topic === 'repeated_mistake:lol:many_deaths');
  assert.equal(await has(), true);
  await data.ingest(me, Array.from({ length: 20 }, (_, i) => fromAppMatch(app(100 + i, { createdAt: NOW - i, deaths: 2 }), 'league_client', NOW)), { automatic: true });
  assert.equal(await has(), false);
});

test('remakes, ARAM and unknown queues do not count and are reported', async () => {
  const { memory, playerId } = await setup(many(6, (i) => [{ remake: true }, { queueId: 450 }, { queueId: 0 }, {}, {}, {}][i]!));
  const r = await memory.report('user', playerId, 'lol', 'last_5');
  assert.deepEqual([r.window.matches, r.excluded], [3, { remake: 1, 'other game mode': 1, 'unknown queue': 1 }]);
});

test('progress needs 20 matches and a clear difference', async () => {
  const better = await setup(many(20, (i) => ({ cs: i < 10 ? 220 + i : 150 + i })));
  const p = (await better.memory.report('user', better.playerId, 'lol', 'last_20')).progress;
  assert.equal(p.find((x) => x.metric === 'cs_per_min')!.direction, 'improved');
  assert.equal(p.find((x) => x.metric === 'win_rate')!.direction, 'no_clear_change');
});

test('the user can reject, override and take back a correction', async () => {
  const { memory, playerId } = await setup(many(20, () => ({ deaths: 12 })));
  const topic = 'repeated_mistake:lol:many_deaths';
  const get = async () => { const r = await memory.report('user', playerId, 'lol', 'last_20'); return { r, c: r.conclusions.find((x) => x.insight.topic === topic) }; };
  await memory.correct('user', { topic, game: 'lol', action: 'reject', text: null });
  let x = await get();
  assert.deepEqual([x.c, x.r.rejected], [undefined, [topic]]);
  await memory.correct('user', { topic, game: 'lol', action: 'override', text: 'I was testing a new build' });
  x = await get();
  assert.deepEqual([x.c!.userAction, x.c!.userText], ['override', 'I was testing a new build']);
  await assert.rejects(memory.correct('user', { topic, game: 'lol', action: 'override', text: null }), code('invalid'));
  await memory.removeCorrection('user', topic);
  assert.equal((await get()).c!.userAction, null);
});

test('goals count only matches played after they were set', async () => {
  const { data, memory, playerId } = await setup(many(20, () => ({ cs: 100 })));
  const g = await memory.addObjective('user', { game: 'lol', title: '7 CS per minute', target: { metric: 'cs_per_min', comparison: 'at_least', value: 7 }, topic: null, createdBy: 'user' });
  assert.equal((await memory.objectiveState('user', playerId, g.id)).state, 'too_early');
  await data.ingest(me, Array.from({ length: 10 }, (_, i) => fromAppMatch(app(200 + i, { createdAt: NOW + i + 1, cs: 230 }), 'league_client', NOW)), { automatic: true });
  assert.deepEqual(await memory.objectiveState('user', playerId, g.id), { value: 7.67, matches: 10, state: 'met' });
  await assert.rejects(memory.addObjective('user', { game: 'tft', title: 'x', target: { metric: 'cs_per_min', comparison: 'at_least', value: 7 }, topic: null, createdBy: 'user' }), code('invalid'));
});

test('stored memory survives a restart, can be read, deleted by item and forgotten completely', async () => {
  const { storage, data, memory, playerId } = await setup(many(20));
  await memory.declare('user', { roles: ['MIDDLE'], champions: ['Ahri'] });
  const rec = await memory.addRecommendation('user', { game: 'lol', topic: null, text: 'Ward before dragon', confidence: confidenceFor(12) });
  await memory.addFeedback('user', { resultId: rec.id, topic: null, rating: 'helpful', note: null });
  assert.equal(await memory.snapshot('user', playerId, 'lol'), true);
  assert.equal(await memory.snapshot('user', playerId, 'lol'), false, 'at most one a week');

  const reopened = new CoachingMemory(storage, new DataStore(storage), { calendar: () => calendar, now: () => NOW });
  const seen = await reopened.inspect('user');
  assert.deepEqual([seen.record.profile.declared.champions, seen.record.feedback.length, seen.record.snapshots.length, seen.matches.length], [['Ahri'], 1, 1, 20]);
  assert.ok(JSON.parse(await reopened.exportJson('user')).record);

  assert.equal(await memory.deleteItem('user', rec.id), true);
  assert.equal(await memory.deleteMatch('user', playerId, 'lol:EUW1_1'), true);
  assert.equal((await memory.inspect('user')).record.snapshots.length, 0, 'averages that contained the match go too');

  await memory.deleteAll('user');
  await assert.rejects(memory.inspect('user'), code('not_found'));
  assert.equal((await data.matches(playerId)).length, 0);
  assert.equal((await data.ingest(me, many(20), { automatic: true })).skippedDeleted, 20, 'a sync does not bring the past back');
});

test('one profile cannot read a player of another', async () => {
  const { data, memory, playerId } = await setup(many(1));
  const other = await data.ingest({ aliases: [{ kind: 'lcu_puuid', value: 'o' }], riotId: null }, many(1), { automatic: true });
  await memory.linkPlayer('second', other.playerId);
  await assert.rejects(memory.report('second', playerId, 'lol', 'last_5'), code('not_found'));
  await assert.rejects(memory.deleteMatch('second', playerId, 'lol:EUW1_1'), code('not_found'));
});

test('TFT journal: bottom fours with gold left are a pattern to review; the set stays unknown', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => fromTftJournal({ id: `manual-${i}`, time: NOW - i, place: i % 2 ? 7 : 2, gold: 30, level: 8 }, NOW));
  const { memory, playerId } = await setup(rows, { aliases: [{ kind: 'local', value: 'tft-journal' }], riotId: null });
  const r = await memory.report('user', playerId, 'tft', 'last_20');
  assert.deepEqual(r.conclusions.map((c) => c.insight.topic), ['repeated_mistake:tft:gold_left_bottom4']);
  assert.equal(r.observations.find((o) => o.metric === 'placement')!.value, 4.5);
  assert.equal((await memory.report('user', playerId, 'tft', 'current_tft_set')).window.status, 'unavailable');
});

// ------------------------------------------------------------------ sync

test('first sync takes 100 matches, later ones 20; a match that is not there yet is retried', async () => {
  const storage = memoryStorage();
  const data = new DataStore(storage);
  const memory = new CoachingMemory(storage, data, { calendar: () => calendar, now: () => NOW });
  const player = { puuid: 'me', gameName: 'Me', tagLine: 'EUW' };
  const asked: number[][] = [];
  let timelines = 0;
  const src: SyncSource = {
    recentMatches: async (count, beg) => { asked.push([count, beg]); return Array.from({ length: count }, (_, i) => app(beg + i + 1)); },
    timeline: async () => { timelines++; return { frames: [{ tMs: 0, goldBlue: 1, goldRed: 1, myGold: 1, myCs: 0 }], events: [] }; },
    tftJournal: () => JSON.stringify([{ id: 'EUW1_9', time: NOW, place: 1, gold: 0, level: 9 }]),
    now: () => NOW,
  };
  assert.deepEqual(await syncHistory(data, memory, src, 'user', player), { added: 100, timelines: 5 });
  assert.deepEqual(await syncHistory(data, memory, src, 'user', player), { added: 0, timelines: 5 });
  assert.deepEqual(asked, [[50, 0], [50, 50], [20, 0]]);
  assert.equal(timelines, 10);
  await assert.rejects(syncHistory(data, memory, src, 'user', player, 777), code('unavailable'));
  await assert.rejects(syncHistory(data, memory, { ...src, recentMatches: () => Promise.reject('League client is not running') }, 'user', player), code('unavailable'));
  assert.equal(await syncTftJournal(data, memory, src, 'user'), 1);
  await assert.rejects(syncTftJournal(data, memory, { ...src, tftJournal: () => '{oops' }, 'user'), code('invalid'));
  assert.equal((await data.players()).length, 2, 'the journal is not attached to the League account');
  assert.deepEqual(playerDraft({ puuid: 'x', gameName: '', tagLine: '' }).aliases.length, 1);
});
