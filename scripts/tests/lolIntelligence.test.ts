import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DataStore, memoryStorage } from '../../src/intelligence/data/index.ts';
import { CoachingMemory } from '../../src/intelligence/memory/index.ts';
import {
  ANALYZERS, LolStore, MIN_BASELINE, analyzeAndSave, analyzeHistory, analyzeLol, answer, coach, frameAt, goalState, knowledgeOf, loadRecord, normalizeMatch, openMatch, repeatedMistakes, styleProfile, winRateInterval,
  type LolMatchValues, type LolRecord, type LolSource, type MatchReport,
} from '../../src/intelligence/lol/index.ts';
import { fromMatchV5 } from '../../src/intelligence/data/adapters.ts';
import { CHAMPIONS, DRAGON_PIT, MID, T0, TOP_LANE, clientMatch, riotMatch, type Script } from './lolFixture.ts';

const NOW = T0 + 90 * 86_400_000;
const riotSource = { kind: 'riot_api', adapter: 'test', fetchedAt: NOW } as const;
const record = (s: Script = {}, me = 2, timeline = true): LolRecord => {
  const raw = riotMatch(s);
  return normalizeMatch(raw.match, timeline ? raw.timeline : null, { participantId: me, championId: CHAMPIONS[me - 1]!, platform: 'EUW1' }, riotSource);
};
const analyze = (r: LolRecord, history: LolMatchValues[] = []): MatchReport => analyzeLol({ record: r, playerId: 'p', history, now: NOW });
const metric = (r: MatchReport, id: string) => {
  const m = r.metrics.find((x) => x.id === id);
  assert.ok(m, `metric ${id} is listed`);
  return m;
};
/** n older matches of the same player with these scripts. */
const past = (n: number, script: (i: number) => Script): LolMatchValues[] => {
  const out: LolMatchValues[] = [];
  for (let i = 0; i < n; i++) out.push(analyze(record({ ...script(i), id: 100 + i, playedAt: T0 - (n - i) * 86_400_000 })).values);
  return out;
};
const name = (id: number) => `Champion ${id}`;

// ------------------------------------------------------------------ the ten required cases

const DEAD_BEFORE_DRAGON: Script = {
  blueWins: false,
  kills: [[1190, 7, 2, [8], [9000, 5500]], [600, 2, 8, [3], MID]],
  monsters: [[1220, 'DRAGON', 7, [9, 10]], [900, 'DRAGON', 2, [4]]],
};

test('1. jungler dies before an objective', () => {
  const r = analyze(record(DEAD_BEFORE_DRAGON));
  assert.equal(r.status, 'ok');
  assert.equal(r.role, 'JUNGLE');
  const m = metric(r, 'deaths_before_objectives');
  assert.equal(m.value, 1);
  assert.equal(m.tMs, 1_190_000);
  assert.equal(m.evidence[0]!.tMs, 1_190_000);
  assert.match(m.evidence[0]!.text.en, /Dragon for the enemy at 20:20/);
  assert.ok(m.improvement, 'a flagged value comes with something to try');
  const d = r.decisions.find((x) => x.tMs === 1_190_000);
  assert.equal(d?.verdict, 'questionable');
  // The answer names the real moments of this match.
  const a = answer('dying', r, [], name);
  assert.equal(a.status, 'ok');
  assert.match(a.lines.map((l) => l.en).join(' '), /19:50.*20:20: Dragon for the enemy/);
  assert.ok(coach(r, []).priorities.some((p) => p.metric.id === 'deaths_before_objectives'));
});

test('2. winning early and losing late', () => {
  const r = analyze(record({ blueWins: false, goldDiff: (m) => (m <= 15 ? 200 * m : 3000 - 700 * (m - 15)) }));
  const m = metric(r, 'lead_conversion');
  assert.equal(m.value, -7000); // +3000 at 15:00, -4000 at 25:00
  assert.ok(m.improvement);
  assert.equal(r.phases.find((p) => p.phase === 'early')!.goldChange, 2600);
  assert.ok(r.phases.find((p) => p.phase === 'late')!.goldChange! < 0);
  assert.ok(r.story.some((s) => s.kind === 'swing' && s.good === false));
  const a = answer('why_lost', r, [], name);
  assert.equal(a.status, 'ok');
  assert.ok(a.evidence.length > 0 && a.evidence.every((e) => e.tMs !== null));
  assert.match(a.lines.map((l) => l.en).join(' '), /led by \+3 000 at 15:00/);
});

const HIGH_KILLS: Script = {
  kills: Array.from({ length: 12 }, (_, i) => [300 + i * 90, 2, 6 + (i % 5), [], TOP_LANE] as [number, number, number, number[], [number, number]]),
  monsters: [[600, 'DRAGON', 4, [5]], [900, 'DRAGON', 4, [3, 5]], [1300, 'DRAGON', 3, [4]], [1500, 'BARON_NASHOR', 1, [2, 3]]],
};
test('3. high kills with low objective participation', () => {
  const r = analyze(record(HIGH_KILLS));
  assert.equal(metric(r, 'kill_participation').value, 100);
  assert.equal(metric(r, 'objective_participation').value, 25);
  assert.equal(metric(r, 'dragon_participation').value, 0);
  assert.equal(metric(r, 'baron_participation').value, 100);
  assert.equal(metric(r, 'objective_control').value, 100);
  // Compared with matches where the player was at every objective, exactly this stands out.
  const mine = coach(analyze(record({ ...HIGH_KILLS, id: 9, playedAt: T0 + 86_400_000 }), past(8, (i) => ({ monsters: [[600, 'DRAGON', 2, [5]], [900 + i, 'DRAGON', 2]] }))), past(8, () => ({})));
  assert.ok(mine.priorities.some((p) => /objective|dragon/.test(p.metric.id)), 'low participation is a priority');
});

test('4. low kills with strong objective participation', () => {
  const r = analyze(record({ kills: [[700, 4, 9, [5], MID], [800, 3, 8, [], MID]], monsters: [[600, 'DRAGON', 2, [5]], [900, 'RIFTHERALD', 2], [1300, 'DRAGON', 2, [4]]] }));
  assert.equal(metric(r, 'kill_participation').value, 0);
  assert.equal(metric(r, 'objective_participation').value, 100);
  assert.equal(metric(r, 'kill_conversion').status, 'unavailable');
});

test('5. missing timeline: final statistics only, nothing guessed', () => {
  const r = analyze(record(DEAD_BEFORE_DRAGON, 2, false));
  assert.equal(r.status, 'limited');
  assert.equal(metric(r, 'jungle_cs_per_min').value, 5);
  for (const id of ['first_clear_cs', 'gank_attempts', 'deaths_before_objectives', 'gold_diff_15']) {
    const m = metric(r, id);
    assert.equal(m.status, 'unavailable');
    assert.equal(m.value, null);
    assert.match(m.explanation.en, /timeline/i);
  }
  assert.deepEqual([r.story, r.teamGold, r.decisions], [[], [], []]);
  assert.equal(answer('dying', r, [], name).status, 'not_enough_data');
  assert.equal(answer('why_lost', r, [], name).status, 'not_enough_data');
});

test('6. incomplete match data stays unknown', () => {
  const raw = riotMatch(DEAD_BEFORE_DRAGON);
  const me = raw.match.info.participants[1];
  for (const k of ['neutralMinionsKilled', 'visionScore', 'totalEnemyJungleMinionsKilled', 'summoner2Casts']) delete me[k];
  raw.timeline.frames[15].participantFrames[2].totalGold = undefined;
  for (const f of raw.timeline.frames) for (const e of f.events) delete e.position;
  const r = normalizeMatch(raw.match, raw.timeline, { participantId: 2, championId: CHAMPIONS[1]!, platform: null }, riotSource);
  const p = r.participants[1]!;
  assert.deepEqual([p.jungleCs, p.cs, p.visionScore, p.enemyJungleCs], [null, null, null, null]);
  const a = analyze(r);
  for (const id of ['jungle_cs_per_min', 'smite_casts', 'enemy_jungle_cs', 'gold_diff_15', 'gank_attempts']) assert.equal(metric(a, id).status, 'unavailable', id);
  assert.equal(metric(a, 'gold_diff_10').status, 'ok', 'the other samples still count');
  assert.throws(() => normalizeMatch({ info: { ...raw.match.info, participants: raw.match.info.participants.slice(0, 9) } }, null, { participantId: 2, championId: null, platform: null }, riotSource), /10 players/);
  assert.throws(() => normalizeMatch(raw.match, null, { participantId: 3, championId: CHAMPIONS[1]!, platform: null }, riotSource), /champion/);
});

test('7. remakes are recognised and never counted', async () => {
  const r = record({ remake: true, minutes: 3 });
  const a = analyze(r);
  assert.equal(a.status, 'remake');
  assert.deepEqual(a.metrics, []);
  const { store } = await setup([{ remake: true, minutes: 3 }]);
  await analyzeAndSave(store.lol, { record: r, playerId: store.playerId, now: NOW });
  assert.equal((await store.lol.history(store.playerId)).length, 0);
});

async function setup(scripts: Script[]) {
  const storage = memoryStorage();
  const data = new DataStore(storage);
  const drafts = scripts.map((s) => fromMatchV5({ metadata: { matchId: `EUW1_${s.id ?? 1}` }, ...riotMatch(s).match }, 'secret-2', 'riot_api', NOW));
  const { playerId } = await data.ingest({ aliases: [{ kind: 'lcu_puuid', value: 'x' }], riotId: null }, drafts, { automatic: true });
  return { storage, store: { data, lol: new LolStore(storage, data), playerId } };
}

test('8. duplicates: analysing a match twice keeps one entry, also from two sources', async () => {
  const { storage, store } = await setup([DEAD_BEFORE_DRAGON]);
  const r = record(DEAD_BEFORE_DRAGON);
  const one = await analyzeAndSave(store.lol, { record: r, playerId: store.playerId, now: NOW });
  const two = await analyzeAndSave(store.lol, { record: r, playerId: store.playerId, now: NOW + 5 });
  assert.equal(one.report.id, two.report.id);
  const raw = clientMatch(DEAD_BEFORE_DRAGON);
  const lcu = normalizeMatch(raw.match, raw.timeline, { participantId: 2, championId: CHAMPIONS[1]!, platform: null }, { ...riotSource, kind: 'league_client' });
  assert.equal(lcu.identity.matchId, r.identity.matchId);
  await analyzeAndSave(store.lol, { record: lcu, playerId: store.playerId, now: NOW });
  assert.equal((await store.lol.history(store.playerId)).length, 1);
  assert.equal((await store.lol.records()).length, 1);
  // Survives a restart, and a match never counts as its own history.
  const again = new LolStore(storage, new DataStore(storage));
  const h = await again.history(store.playerId);
  assert.equal(h.length, 1);
  assert.equal(metric(analyzeLol({ record: r, playerId: store.playerId, history: [...h, ...h], now: NOW }), 'kill_participation').baseline, null);
});

test('9. a wrong role is not trusted, and the user can set the right one', () => {
  // Says TOP but has Smite; and two players of the team with the same role.
  for (const roles of [['JUNGLE', 'TOP'], ['TOP', 'TOP']]) {
    const r = record({ roles: [...roles, 'MIDDLE', 'BOTTOM', 'UTILITY', 'TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] });
    const a = analyze(r);
    assert.equal(a.role, null);
    assert.equal(a.roleUnclear, true);
    assert.ok(!a.metrics.some((m) => m.id === 'gank_attempts'), 'no jungle advice');
    assert.equal(metric(a, 'gold_diff_15').status, 'unavailable', 'no guessed opponent');
    const chosen = analyzeLol({ record: r, playerId: 'p', history: [], now: NOW, role: 'JUNGLE' });
    assert.equal(chosen.role, 'JUNGLE');
    assert.ok(chosen.metrics.some((m) => m.id === 'gank_attempts'));
  }
});

test('10. unsupported queues get no analysis', () => {
  for (const queueId of [450, 1700, 900]) {
    const a = analyze(record({ queueId }));
    assert.equal(a.status, 'unsupported_queue');
    assert.deepEqual(a.metrics, []);
  }
});

// ------------------------------------------------------------------ rules that hold everywhere

test('every metric has the full envelope; unavailable ones have a reason and no number', () => {
  for (const me of [1, 2, 3, 4, 5]) {
    const r = analyze(record(DEAD_BEFORE_DRAGON, me));
    assert.ok(r.metrics.length >= 14);
    for (const m of r.metrics) {
      assert.ok(m.label.en && m.label.sr && m.explanation.en && m.explanation.sr, m.id);
      assert.ok(m.confidence.level && m.confidence.reasons.length, m.id);
      if (m.status === 'unavailable') assert.deepEqual([m.value, m.baseline, m.evidence, m.improvement, m.verdict], [null, null, [], null, null], m.id);
      else assert.ok(Number.isFinite(m.value), m.id);
    }
    assert.equal(new Set(r.metrics.map((m) => m.id)).size, r.metrics.length);
  }
  // Video metrics never have a value.
  assert.match(metric(analyze(record({}, 4)), 'positioning').explanation.en, /recording/);
  assert.match(metric(analyze(record({}, 2)), 'target_selection').explanation.en, /recording/);
});

test('names and ids of players never reach the record', () => {
  assert.doesNotMatch(JSON.stringify(record()), /secret|Name \d/);
});

test('Riot and League client data give the same result', () => {
  const s: Script = { ...HIGH_KILLS, buys: [[400, 2, 3078]] };
  const raw = clientMatch(s);
  const lcu = normalizeMatch(raw.match, raw.timeline, { participantId: 2, championId: CHAMPIONS[1]!, platform: null }, { ...riotSource, kind: 'league_client' });
  const [a, b] = [analyze(record(s)).values, analyze(lcu).values];
  // Spell casts are only in Riot's data.
  const { smite_casts, ...riot } = a.values;
  assert.equal(smite_casts, 12);
  assert.deepEqual(b.values, riot);
});

test('ganks are only counted with evidence, and say so', () => {
  const r = analyze(record({ kills: [[300, 1, 6, [2], TOP_LANE], [420, 6, 1, [7], TOP_LANE], [500, 7, 2, [6], TOP_LANE], [1000, 2, 6, [], TOP_LANE], [360, 2, 7, [], [5000, 8000]]] }));
  assert.equal(metric(r, 'gank_attempts').value, 2, 'own lane fights before 14:00 only');
  assert.equal(metric(r, 'ganks_won').value, 1);
  assert.equal(metric(r, 'ganks_failed').value, 1);
  assert.match(metric(r, 'gank_attempts').explanation.en, /At least 2.*not recorded/);
  assert.equal(metric(r, 'gank_attempts').confidence.level, 'low');
});

test('samples are never interpolated', () => {
  const r = record({ minutes: 20 });
  assert.equal(frameAt(r.timeline!, 10 * 60_000)!.tMs, 600_200);
  r.timeline!.frames = r.timeline!.frames.filter((f) => f.tMs < 540_000 || f.tMs > 720_000);
  assert.equal(frameAt(r.timeline!, 10 * 60_000), null);
  assert.equal(metric(analyze(r), 'gold_diff_10').status, 'unavailable');
});

test('the timeline tells what the player could know', () => {
  const t = record({ kills: [[300, 1, 6, [], TOP_LANE], [400, 7, 2, [], MID]], buys: [[350, 7, 3078]] }).timeline!;
  const of = (kind: string, tMs: number) => knowledgeOf(t.events.find((e) => e.kind === kind && e.tMs === tMs)!, 2, 100);
  assert.deepEqual([of('kill', 400_000), of('kill', 300_000), of('buy', 350_000)], ['involved', 'announced', 'not_known']);
});

test('team fights need 3 kills and 6 players', () => {
  const r = analyze(record({ kills: [[1500, 2, 6, [1, 3], DRAGON_PIT], [1505, 8, 1, [7, 9], DRAGON_PIT], [1512, 3, 8, [2], DRAGON_PIT], [1700, 2, 9, [], MID]] }));
  const f = r.story.filter((s) => s.kind === 'fight');
  assert.equal(f.length, 1);
  assert.equal(f[0]!.title.en, 'Team fight 2 : 1');
  assert.equal(metric(r, 'teamfight_participation').value, 100);
  assert.equal(metric(r, 'teamfight_survival').value, 100);
});

test('comparison is with the own earlier matches in the same role only', () => {
  const h = past(MIN_BASELINE, (i) => ({ jungleRate: [6 + (i % 2) * 0.2, 5] }));
  const r = analyze(record({ id: 50, jungleRate: [4, 5] }), h);
  const m = metric(r, 'jungle_cs_per_min');
  assert.equal(m.verdict, 'worse');
  assert.equal(m.baseline!.sampleSize, 5);
  assert.ok(Math.abs(m.baseline!.value - 6.08) < 0.05);
  // Too few, another role, another player, or later matches: compared with the opponent instead.
  for (const other of [h.slice(1), h.map((x) => ({ ...x, role: 'TOP' as const })), h.map((x) => ({ ...x, playerId: 'q' })), h.map((x) => ({ ...x, playedAt: NOW }))]) {
    const o = metric(analyze(record({ id: 50, jungleRate: [4, 5] }), other), 'jungle_cs_per_min');
    assert.equal(o.verdict, null);
    assert.equal(o.baseline!.origin.en, 'enemy jungler');
  }
});

test('repeated mistakes need 10 matches, 3 hits and 30 percent', () => {
  const bad = (n: number, of: number) => past(of, (i) => (i < n ? DEAD_BEFORE_DRAGON : {}));
  const has = (v: LolMatchValues[]) => repeatedMistakes(v).some((m) => m.metric === 'deaths_before_objectives');
  assert.equal(has(bad(4, 10)), true);
  assert.equal(has(bad(4, 9)), false);
  assert.equal(has(bad(2, 10)), false);
  const [m] = repeatedMistakes(bad(4, 10));
  assert.deepEqual([m!.matches, m!.of, m!.matchIds.length], [4, 10, 4]);
});

test('"ahead and lost" compares won with lost leads or says what is missing', () => {
  const lead = (m: number) => 200 * m;
  const r = (h: LolMatchValues[]) => answer('lose_ahead', analyze(record({ id: 50, goldDiff: lead })), h, name);
  assert.equal(r([]).status, 'not_enough_data');
  const a = r(past(12, (i) => (i % 2 ? { goldDiff: lead, blueWins: true, jungleRate: [6 + i / 100, 5] } : { ...DEAD_BEFORE_DRAGON, goldDiff: lead, jungleRate: [4 + i / 100, 5] })));
  assert.equal(a.status, 'ok');
  assert.match(a.lines[0]!.en, /ahead in 13 matches and lost 6/);
  assert.ok(a.lines.some((l) => /when you lost the lead/.test(l.en)));
  assert.equal(a.matchIds.length, 6);
});

test('improvement needs 20 matches and a clear difference', () => {
  const q = (h: LolMatchValues[]) => answer('improving_jungle', analyze(record({ id: 50, jungleRate: [6, 5] })), h, name);
  assert.equal(q(past(10, () => ({}))).status, 'not_enough_data');
  const better = q(past(20, (i) => ({ jungleRate: [(i < 11 ? 4 : 6) + (i % 3) / 10, 5] })));
  assert.match(better.lines[0]!.en, /Jungle CS per minute.*: better/);
  assert.match(q(past(20, (i) => ({ jungleRate: [5 + (i % 3) / 10, 5] }))).lines[0]!.en, /no clear change/);
});

test('style: no value under 10 matches, a range from 10 on, mechanics stay unavailable', () => {
  const few = styleProfile(past(9, () => HIGH_KILLS));
  assert.ok(few.every((d) => d.status === 'unavailable' && d.value === null));
  const all = styleProfile(past(20, (i) => ({ ...HIGH_KILLS, jungleRate: [i < 10 ? 4 : 6 + (i % 2) / 10, 5] })));
  const farm = all.find((d) => d.id === 'farming')!;
  assert.equal(farm.status, 'ok');
  assert.equal(farm.sampleSize, 20);
  assert.ok(farm.interval![0] < farm.value! && farm.value! < farm.interval![1]);
  assert.equal(farm.change, 'up');
  assert.equal(all.find((d) => d.id === 'mechanics')!.status, 'unavailable');
  for (const d of all) assert.ok(d.formula.en && d.source.en && d.minSample === 10, d.id);
  const [lo, hi] = winRateInterval(5, 5);
  assert.ok(lo > 50 && lo < 60 && hi === 100, 'five wins are no proof of 100 %');
});

test('goal: a value the player has reached, counted over the next five matches', async () => {
  const h = past(8, (i) => ({ jungleRate: [5 + i / 10, 5] }));
  const r = analyze(record({ id: 50, jungleRate: [3, 5] }), h);
  const { goal, priorities } = coach(r, h);
  assert.equal(priorities[0]!.metric.id, goal!.metric);
  assert.ok(goal!.value > 5 && goal!.value <= 5.7);
  const later = [1, 2, 3, 4, 5].map((i) => analyze(record({ id: 60 + i, jungleRate: [6, 5] })).values);
  const since = T0 + 55 * 3_600_000;
  assert.equal(goalState(goal!, since, later.slice(0, 4), 'JUNGLE').state, 'running');
  assert.equal(goalState(goal!, since, [...h, ...later], 'JUNGLE').state, 'met');
  assert.equal(goalState(goal!, since, later, 'TOP').matches, 0);

  const { storage, store } = await setup([{}]);
  const make = (known: boolean) => new CoachingMemory(storage, store.data, { calendar: () => ({ currentPatch: null, previousPatch: null, tftSet: null, seasonStart: { lol: null, tft: null } }), ...(known ? { knownMetric: (id: string) => ANALYZERS.has(id) } : {}) });
  await make(true).linkPlayer('u', store.playerId);
  const x = { game: 'lol' as const, title: 'g', topic: null, createdBy: 'coach' as const, target: { metric: goal!.metric, comparison: goal!.comparison, value: goal!.value } };
  await assert.rejects(make(false).addObjective('u', x), /unknown metric/);
  assert.equal((await make(true).addObjective('u', x)).status, 'active');
});

// ------------------------------------------------------------------ storage and sources

test('deleting or forgetting removes the analysis too, and it does not come back', async () => {
  const { store } = await setup([{ id: 1 }, { id: 2 }]);
  for (const id of [1, 2]) await analyzeAndSave(store.lol, { record: record({ id }), playerId: store.playerId, now: NOW });
  assert.equal(((await store.data.exportDerived(store.playerId)).lol as unknown[]).length, 2);
  await store.data.deleteMatch(store.playerId, 'lol:EUW1_1');
  assert.deepEqual((await store.lol.history(store.playerId)).map((v) => v.matchId), ['lol:EUW1_2']);
  await analyzeAndSave(store.lol, { record: record({ id: 1 }), playerId: store.playerId, now: NOW });
  assert.equal((await store.lol.history(store.playerId)).length, 1);
  await store.data.forgetPlayer(store.playerId, NOW);
  assert.deepEqual([await store.lol.history(store.playerId), await store.lol.records()], [[], []]);
});

const source = (o: Partial<LolSource>): LolSource => ({ riot: async () => { throw new Error('network: offline'); }, client: null, completedItems: async () => null, now: () => NOW, ...o });
const ref = { gameId: '1', platform: 'EUW1', participantId: 2, championId: CHAMPIONS[1]! };

test('sources: Riot first, client next, then the stored copy, else an error', async () => {
  const riot = async (id: string) => { assert.equal(id, 'EUW1_1'); return riotMatch(DEAD_BEFORE_DRAGON); };
  assert.equal((await loadRecord(source({ riot, client: async () => clientMatch() }), ref, true)).source.kind, 'riot_api');
  assert.equal((await loadRecord(source({ client: async () => clientMatch() }), ref, true)).source.kind, 'league_client');
  // Riot without timeline, client with one: the more useful copy wins.
  assert.equal((await loadRecord(source({ riot: async () => ({ ...riotMatch(), timeline: null }), client: async () => clientMatch() }), ref, true)).source.kind, 'league_client');
  await assert.rejects(loadRecord(source({}), ref, true), /offline/);

  const { store } = await setup([DEAD_BEFORE_DRAGON]);
  await analyzeAndSave(store.lol, { record: record(DEAD_BEFORE_DRAGON), playerId: store.playerId, now: NOW });
  const offline = await openMatch(store.lol, source({}), null, ref);
  assert.equal(offline.playerId, store.playerId);
  assert.equal(offline.record.identity.matchId, 'lol:EUW1_1');
});

test('background: only the client, only missing matches, never during a game', async () => {
  const { store } = await setup([{ id: 1, ...DEAD_BEFORE_DRAGON }, { id: 2, queueId: 450 }, { id: 3 }, { id: 4, remake: true }]);
  const asked: string[] = [];
  const src = source({ client: async (id) => { asked.push(id); if (id === '3') throw new Error('gone'); return clientMatch({ ...DEAD_BEFORE_DRAGON, id: Number(id) }); } });
  assert.equal(await analyzeHistory(store.data, store.lol, src, store.playerId, () => false), 0);
  assert.deepEqual(asked, []);
  assert.equal(await analyzeHistory(store.data, store.lol, src, store.playerId, () => true), 1);
  assert.deepEqual(asked.sort(), ['1', '3']);
  const [v] = await store.lol.history(store.playerId);
  assert.deepEqual([v!.role, v!.values.deaths_before_objectives], ['JUNGLE', 1]);
  asked.length = 0;
  await analyzeHistory(store.data, store.lol, src, store.playerId, () => true);
  assert.deepEqual(asked, ['3']);
});
