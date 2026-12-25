import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MatchSummary } from '../../src/intelligence/core/index.ts';
import { DataStore, memoryStorage } from '../../src/intelligence/data/index.ts';
import { knowledgeOf, normalizeMatch, teamOf, type LolMatchValues, type LolRecord } from '../../src/intelligence/lol/index.ts';
import { rulesOf, type RoundEntry, type RoundLog } from '../../src/intelligence/tft/index.ts';
import {
  CoachStore, DEFAULT_SETTINGS, INTENTS, PATTERN_RULES, PERSONALITIES, answerQuestion, askedIn, builds, checkPreference, drills, emptyRecord, feedback, intentOf, lolFacts, mainRole, measureOf, memoryLayers, monthlyReview, packet, patternIds, patterns, placeIn, plan,
  playerDna, progressOf, reachable, scrub, suggested, tftFacts, visibleUntil, voiced, type CoachRecord, type Facts, type Intent, type LolFacts, type Names, type Preference, type TftFacts,
} from '../../src/intelligence/coach/index.ts';
import { seekOf, type VisionReport } from '../../src/intelligence/vision/index.ts';
import { CHAMPIONS, MID, T0, riotMatch, type Script } from './lolFixture.ts';

// Made-up matches. Nothing here is a real player or a value to show in the app.
const DAY = 86_400_000, NOW = T0 + 200 * DAY;
const names: Names = { champion: (id) => `Champion ${id}`, item: (id) => `Item ${id}`, trait: (id) => id };
const val = (i: number, values: Record<string, number>, o: Partial<LolMatchValues> = {}): LolMatchValues => ({
  matchId: `lol:EUW1_${1000 + i}`, playerId: 'p', playedAt: NOW - (i + 1) * DAY, patch: '16.24', role: 'JUNGLE', championId: 56, win: i % 2 === 0, analysisVersion: 'lol-rules@1', hasTimeline: true, source: 'riot_api', values, ...o,
});
const many = (n: number, f: (i: number) => Record<string, number>, o: (i: number) => Partial<LolMatchValues> = () => ({})) => Array.from({ length: n }, (_, i) => val(i, f(i), o(i)));
const lol = (values: LolMatchValues[], o: Partial<Parameters<typeof lolFacts>[0]> = {}): LolFacts => lolFacts({ playerId: 'p', now: NOW, values, ...o });
const full = (s: Script): LolRecord => { const raw = riotMatch(s); return normalizeMatch(raw.match, raw.timeline, { participantId: 2, championId: CHAMPIONS[1]!, platform: 'EUW1' }, { kind: 'riot_api', adapter: 'test', fetchedAt: NOW }); };
const tft = (i: number, stats: Record<string, unknown> = {}, o: { set?: number; queue?: number } = {}): MatchSummary => ({
  schemaVersion: 1, identity: { matchId: `tft:EUW1_${i}`, game: 'tft', platform: 'EUW1', sourceId: String(i) }, game: { game: 'tft', queueId: o.queue ?? 1100, mode: null }, playerId: 'p', patch: { patch: '16.24', raw: null, tftSet: o.set ?? 17 },
  playedAt: NOW - (i + 1) * DAY, durationSec: 2000, result: null, sources: [{ kind: 'riot_api', adapter: 'test', fetchedAt: NOW }], missing: [],
  stats: { game: 'tft', placement: 1 + (i % 8), level: 8, goldLeft: 5, lastRound: 33, playersEliminated: 1, damageToPlayers: 50, augments: null, units: [{ unitId: 'A', stars: 2, items: ['TFT_Item_InfinityEdge'] }], traits: [{ traitId: i % 3 ? 'TraitA' : 'TraitB', units: 6, tier: 2 }], ...stats } as MatchSummary['stats'],
});
const tftOf = (ms: MatchSummary[], o: { logs?: RoundLog[]; record?: CoachRecord } = {}): TftFacts => tftFacts({ now: NOW, matches: ms, rules: rulesOf(17), ...o })!;
const find = (f: Facts, id: string) => patterns(f).find((p) => p.id === id)!;
const pref = (o: Partial<Preference>): Preference => ({ id: 'x', game: 'lol', kind: 'champion', role: null, championId: null, items: [], traitId: null, style: null, note: '', at: NOW, ...o });
const round = (r: string, o: Partial<RoundEntry> = {}): RoundEntry => ({ round: r, goldAtFight: 30, level: 6, health: 80, rerolls: 0, xpBought: 0, result: 'win', ...o });

// ------------------------------------------------------------------ patterns

test('a mistake becomes a pattern only from 10 checkable matches, 3 hits and 30 %', () => {
  const hits = (n: number, h: number) => find(lol(many(n, (i) => ({ deaths_before_objectives: i < h ? 2 : 0 }))), 'deaths_before_objectives');
  assert.equal(hits(9, 9).status, 'seen');
  assert.equal(hits(10, 2).status, 'seen');
  assert.equal(hits(10, 3).status, 'pattern');
  assert.equal(hits(20, 5).status, 'seen', '25 %');
  assert.equal(hits(20, 0).status, 'not_seen');
  assert.equal(hits(3, 0).status, 'not_enough');
  const p = hits(20, 8);
  assert.deepEqual([p.occurrences, p.hits, p.relevant, p.matchIds.length], [16, 8, 20, 8]);
  assert.ok(p.exercise.sr && p.caution.sr && p.rule.sr);
});

test('a match without the value is left out, not counted as fine', () => {
  const p = find(lol(many(20, (i) => (i % 2 ? {} : { deaths_before_objectives: 1 }))), 'deaths_before_objectives');
  assert.deepEqual([p.hits, p.relevant], [10, 10]);
});

test('results with and without a mistake are reported as a link, never as a cause', () => {
  const p = find(lol(many(20, (i) => ({ deaths_before_objectives: i < 10 ? 1 : 0 }), (i) => ({ win: i >= 10 }))), 'deaths_before_objectives');
  assert.equal(p.association?.clear, true);
  assert.deepEqual([p.association!.with.value, p.association!.without.value], [0, 1]);
  assert.match(p.association!.text.en, /does not show which one leads to the other/);
  const even = find(lol(many(20, (i) => ({ deaths_before_objectives: i < 10 ? 1 : 0 }))), 'deaths_before_objectives');
  assert.equal(even.association!.clear, false);
  assert.match(even.association!.text.en, /can easily be chance/);
  // Too few on one side: no comparison at all.
  assert.equal(find(lol(many(20, (i) => ({ deaths_before_objectives: i < 17 ? 1 : 0 }))), 'deaths_before_objectives').association, null);
});

test('the trend needs 20 matches and a clear difference', () => {
  assert.equal(find(lol(many(19, () => ({ deaths_per_10: 3 }))), 'many_deaths').trend, null);
  assert.equal(find(lol(many(20, (i) => ({ deaths_per_10: i < 10 ? 1 : 4 }))), 'many_deaths').trend!.direction, 'less');
  assert.equal(find(lol(many(20, (i) => ({ deaths_per_10: i % 2 ? 1 : 4 }))), 'many_deaths').trend!.direction, 'no_clear_change');
});

test('moments come from the full match with their time; older matches have none', () => {
  const r = full({ id: 7, playedAt: NOW - DAY / 2, blueWins: false, kills: [[1190, 7, 2, [8], [9000, 5500]]], monsters: [[1220, 'DRAGON', 7, [9, 10]]] });
  const v = [val(0, { deaths_before_objectives: 1 }, { matchId: r.identity.matchId, playedAt: r.playedAt }), ...many(12, () => ({ deaths_before_objectives: 1 }))];
  const p = find(lol(v, { records: [r] }), 'deaths_before_objectives');
  assert.deepEqual(p.moments.map((m) => [m.matchId, m.tMs]), [[r.identity.matchId, 1_190_000]]);
  const rec = { recording: { id: 'rec', game: 'lol' }, games: [{ index: 1, from: 0, to: 1, link: { matchId: r.identity.matchId, playerId: 'p', by: 'user' } }], notes: [] } as never;
  assert.deepEqual(find(lol(v, { records: [r], recordings: [rec] }), 'deaths_before_objectives').moments[0]!.clip, { recordingId: 'rec', gameIndex: 1 });
});

test('role patterns stay with their role', () => {
  const ids = (role: LolMatchValues['role']) => patterns(lol(many(10, () => ({}), () => ({ role })))).map((p) => p.id);
  assert.ok(ids('JUNGLE').includes('failed_invasions') && !ids('MIDDLE').includes('failed_invasions'));
  assert.ok(ids('MIDDLE').includes('cs_behind') && !ids('JUNGLE').includes('cs_behind'));
});

test('TFT: unspent gold leaves won lobbies out; loose components are counted; logs are needed for rounds', () => {
  const f = tftOf(Array.from({ length: 16 }, (_, i) => tft(i, { goldLeft: 30, units: [{ unitId: 'A', stars: 1, items: ['TFT_Item_BFSword', 'TFT_Item_RecurveBow'] }] })));
  const gold = find(f, 'tft_unspent_gold');
  assert.deepEqual([gold.hits, gold.relevant, gold.status], [14, 14, 'pattern']);
  assert.equal(gold.moments[0]!.round, '6-1');
  assert.equal(find(f, 'tft_loose_components').occurrences, 32);
  assert.equal(find(f, 'tft_missed_interest').status, 'not_enough');
  assert.equal(find(f, 'tft_positioning').relevant, 0);
});

test('sets and queues are never mixed', () => {
  const f = tftOf([...Array.from({ length: 6 }, (_, i) => tft(i)), ...Array.from({ length: 5 }, (_, i) => tft(50 + i, {}, { set: 16 })), tft(90, {}, { queue: 1160 })]);
  assert.equal(f.matches.length, 6);
});

// ------------------------------------------------------------------ profile

test('the profile says nothing below its sample and shows formula, sample and range above it', () => {
  const few = playerDna(lol(many(9, () => ({ cs_per_min: 6 }))));
  assert.ok(few.every((r) => r.status !== 'ok' || r.sample >= r.needed));
  const rows = playerDna(lol(many(30, (i) => ({ cs_per_min: i < 10 ? 7 : 5 + (i % 2) * 0.2, deaths_before_objectives: i % 4 === 0 ? 1 : 0, lead_conversion: 100 }))));
  const farm = rows.find((r) => r.id === 'farming')!;
  assert.equal(farm.status, 'ok');
  assert.equal(farm.change, 'better');
  assert.ok(farm.range && farm.formula.sr && farm.sample === 30);
  assert.equal(rows.find((r) => r.id === 'consistency')!.raw, 0.75);
  assert.equal(rows.find((r) => r.id === 'leads')!.raw, 0.5);
  assert.equal(rows.length, 13, 'every point of the brief has a row, builds and roles included');
});

test('TFT profile: conversion, flexibility and honest gaps', () => {
  const rows = playerDna(tftOf(Array.from({ length: 24 }, (_, i) => tft(i, { traits: [{ traitId: `T${i % 4}`, units: 4, tier: 1 }] }))));
  const get = (id: string) => rows.find((r) => r.id === id)!;
  assert.equal(get('top4').raw, 0.5);
  assert.equal(get('first').raw, 0.25);
  assert.equal(get('flexibility').raw, 4);
  assert.equal(get('positioning').status, 'needs_recording');
  assert.equal(get('health').status, 'not_enough');
  assert.equal(rows.length, 11);
});

test('main role is the most played one of the last 50', () => assert.equal(mainRole([...many(3, () => ({}), () => ({ role: 'TOP' })), ...many(5, () => ({}))]), 'JUNGLE'));

// ------------------------------------------------------------------ preferences

const summary = (i: number, items: number[], win: boolean): MatchSummary => ({
  ...tft(i), identity: { matchId: `lol:EUW1_${i}`, game: 'lol', platform: 'EUW1', sourceId: String(i) }, game: { game: 'lol', queueId: 420, mode: null }, result: win ? 'win' : 'loss',
  stats: { game: 'lol', championId: 56, role: 'JUNGLE', level: 16, kills: 5, deaths: 5, assists: 5, cs: 150, gold: 12000, damage: 1, visionScore: 1, items, teamKills: 20, teamDamage: 1 },
});
const NOCTURNE = pref({ kind: 'build', championId: 56, items: [1, 2, 3, 4] }), DONE = new Set([1, 2, 3, 4, 5, 6, 7]);

test('the coach disagrees with a liked build when the results are clearly worse', () => {
  const s = [...Array.from({ length: 14 }, (_, i) => summary(i, [1, 2, 3], i < 1)), ...Array.from({ length: 14 }, (_, i) => summary(20 + i, [5, 6, 7], i < 12))];
  const c = checkPreference(NOCTURNE, lol(many(10, () => ({})), { summaries: s, completed: () => DONE }))!;
  assert.equal(c.verdict, 'not_supported');
  assert.match(c.observed.en, /in 14 of 28 matches .* won 1\. With other items you won 12 of 14/);
  assert.match(c.advice.en, /results are clearly better with other items/);
  assert.match(c.advice.en, /not the strength of the items/);
});
test('a few matches neither confirm nor refuse a preference', () => {
  const at = (n: number, w: number) => checkPreference(NOCTURNE, lol(many(10, () => ({})), { completed: () => DONE, summaries: [...Array.from({ length: n }, (_, i) => summary(i, [1, 2], i < w)), ...Array.from({ length: 10 }, (_, i) => summary(20 + i, [5, 6], i < 5))] }))!.verdict;
  assert.equal(at(4, 0), 'not_enough');
  assert.equal(at(10, 6), 'open');
});
test('a preference never changes what is observed', () => {
  const v = many(20, () => ({ cs_per_min: 6 })), record = { ...emptyRecord(), preferences: [pref({ kind: 'role', role: 'TOP' })] };
  assert.deepEqual(playerDna(lol(v)), playerDna(lol(v, { record })));
  assert.equal(checkPreference(record.preferences[0]!, lol(v))!.verdict, 'open');
});
test('builds are pairs of finished items with at least three matches', () => {
  const f = lol([], { completed: () => DONE, summaries: [summary(1, [1, 2, 99], true), summary(2, [1, 2], false), summary(3, [2, 1, 3], true), summary(4, [5, 6], true)] });
  assert.deepEqual(builds(f, 56).map((b) => [b.items, b.matches, b.of, b.wins]), [[[1, 2], 3, 4, 2]]);
});

// ------------------------------------------------------------------ training

const weak = (n = 20) => many(n, (i) => ({ deaths_before_objectives: i % 4 ? 2 : 0, deaths_per_10: 2, jungle_cs_per_min: 4 + (i % 5) * 0.3 }));
test('goals start at the player\'s own average and ask for something already reached', () => {
  const p = plan(lol(weak()));
  const g = p.fiveMatch[0]!;
  assert.equal(g.metric, 'deaths_before_objectives');
  assert.deepEqual(g.baseline, { value: 1.5, matches: 20 });
  assert.deepEqual(g.target, { comparison: 'at_most', value: 0 });
  assert.deepEqual([reachable([0, 2, 2, 2], 'lower'), reachable([0, 0, 1, 1, 1, 1, 1, 1, 1, 1], 'lower'), reachable([1, 1, 1, 1, 1], 'lower'), reachable([4, 5, 6, 7, 8, 9, 10, 11], 'higher')], [0, 0, null, 10]);
  assert.match(g.why.en, /in 15 of your last 20 matches.*Your average is 1\.5.*already reach 0 in 5 of your last 20/);
  assert.ok(p.daily.length && p.weekly.length && p.special.some((x) => x.kind === 'role'));
});
test('without enough matches there is a reason instead of generic advice', () => {
  const p = plan(lol(many(4, () => ({ deaths_before_objectives: 2 }))));
  assert.deepEqual([p.daily, p.fiveMatch, p.weekly, p.special], [[], [], [], []]);
  assert.match(p.missing!.en, /need 10 matches\. You have 4/);
});
test('progress counts only the first matches after the start, in the right role', () => {
  const g = plan(lol(weak())).fiveMatch[0]!, start = NOW - 1000, o = { ...g, id: 'o', status: 'active' as const, createdAt: start, closedAt: null };
  const later = (vals: number[], role: LolMatchValues['role'] = 'JUNGLE') => vals.map((v, i) => val(100 + i, { deaths_before_objectives: v }, { matchId: `lol:EUW1_${5000 + i}`, playedAt: start + (i + 1) * 1000, role }));
  const at = (l: LolMatchValues[], now = NOW + DAY) => progressOf(o, { ...lol([...weak(), ...l]), now });
  assert.deepEqual([at([]).state, at([]).done], ['running', 0]);
  assert.equal(at(later([0, 0, 0, 0, 0, 9])).state, 'met', 'the sixth match does not count');
  assert.equal(at(later([1, 1, 0, 0, 0])).state, 'not_met');
  assert.equal(at(later([0, 0, 0, 0, 0], 'TOP')).done, 0);
});
test('a weekly goal ends by date; exercises are counted from answers', () => {
  const w = plan(lol(weak())).weekly[0]!, o = { ...w, id: 'o', status: 'active' as const, createdAt: NOW - 10 * DAY, closedAt: null };
  assert.equal(progressOf(o, { ...lol([]), now: NOW }).state, 'expired');
  const e = { ...o, metric: 'exercises', target: { comparison: 'at_least' as const, value: 2 }, createdAt: NOW - DAY };
  const drill = (at: number) => ({ id: `d${at}`, playerId: 'p', game: 'lol' as const, drillId: 'x', kind: 'k', matchId: 'm', option: 'o', leaned: true, at });
  assert.equal(progressOf(e, lol([], { record: { ...emptyRecord(), drills: [drill(NOW - 5), drill(NOW - 3 * DAY)] } })).done, 1);
});
test('the monthly review compares 30 days with the 30 before', () => {
  const r = monthlyReview(lol(many(59, (i) => ({ deaths_per_10: i < 30 ? 1 + (i % 2) * 0.1 : 3 + (i % 2) * 0.1 }))));
  assert.equal(r.rows.find((x) => x.metric === 'deaths_per_10')!.direction, 'better');
  assert.ok(monthlyReview(lol(many(4, () => ({ deaths_per_10: 1 })))).note);
});

// ------------------------------------------------------------------ exercises

const SCENE: Script = { id: 7, playedAt: NOW - DAY / 2, blueWins: false, kills: [[1000, 3, 8, [], MID], [1190, 7, 2, [8], [9000, 5500]], [1400, 9, 1, [], MID]], monsters: [[900, 'DRAGON', 2, [4]], [1220, 'DRAGON', 7, [9, 10]]] };
test('an exercise stops before the decision and shows nothing from later or from the enemy', () => {
  const r = full(SCENE), f = lol([val(0, {}, { matchId: r.identity.matchId })], { records: [r] }), d = drills(f).find((x) => x.kind === 'before_objective')!;
  assert.equal(d.stopMs, 1_170_000);
  const shown = [...d.known, d.question, ...d.options.flatMap((o) => [o.label, o.benefits, o.risks, ...o.for, ...o.against])].map((t) => t.en).join(' ');
  assert.doesNotMatch(shown, /19:50|20:20|You died|for the enemy at/);
  assert.match(d.happened.map((t) => t.en).join(' '), /19:50.*Death before Dragon/);
  for (const e of visibleUntil(r, d.stopMs!)) assert.ok(e.tMs <= d.stopMs! && knowledgeOf(e, r.me, teamOf(r.me)) !== 'not_known');
  assert.ok(d.options.length >= 2 && d.options.length <= 4 && d.missing.length > 0);
});
test('no choice is called wrong, and more than one can be right', () => {
  const r = full(SCENE), d = drills(lol([val(0, {}, { matchId: r.identity.matchId })], { records: [r] }))[0]!;
  for (const o of d.options) {
    const t = feedback({ ...d, lean: ['reset'], options: d.options }, o.id);
    assert.doesNotMatch(t.lines.map((l) => l.en).join(' '), /wrong|incorrect|only answer/i);
    assert.match(t.lines.at(-1)!.en, /More than one of these can be right/);
    assert.equal(t.leaned, o.id === 'reset');
  }
  assert.throws(() => feedback(d, 'nope'));
});
test('own patterns come first, and an answered exercise rests for two weeks', () => {
  const r = full({ ...SCENE, kills: [...SCENE.kills!, [600, 2, 8, [3], MID]], monsters: [...SCENE.monsters!, [640, 'DRAGON', 2, [4]]] });
  const v = [val(0, { deaths_before_objectives: 1 }, { matchId: r.identity.matchId }), ...many(15, () => ({ deaths_before_objectives: 1 }))];
  const f = lol(v, { records: [r] }), all = drills(f);
  assert.equal(all[0]!.kind, 'before_objective');
  assert.match(all[0]!.reason.en, /pattern of yours/);
  const done = { id: 'd', playerId: 'p', game: 'lol' as const, drillId: all[0]!.id, kind: all[0]!.kind, matchId: r.identity.matchId, option: 'reset', leaned: false, at: NOW - DAY };
  assert.equal(drills(lol(v, { records: [r], record: { ...emptyRecord(), drills: [done] } })).some((x) => x.id === done.drillId), false);
});
test('TFT exercises come from logged rounds and lean by the facts', () => {
  const log: RoundLog = { matchId: 'tft:EUW1_1', playerId: 'p', source: 'typed', rounds: [round('3-2'), round('4-1', { goldAtFight: 44, health: 20, result: 'loss' }), round('4-2', { goldAtFight: 10, health: 9, result: 'loss' })] };
  const d = drills(tftOf([tft(1), tft(2)], { logs: [log] }));
  assert.equal(d.length, 1);
  assert.deepEqual([d[0]!.round, d[0]!.lean], ['4-1', ['roll']]);
});

// ------------------------------------------------------------------ questions

const CASES: [Intent, string, string][] = [
  ['last_losses', 'Why did I lose my last three matches?', 'Zašto sam izgubio zadnja tri meča?'], ['weakness', 'What is my biggest weakness?', 'Koja mi je najveća slabost?'],
  ['repeating', 'Which mistakes am I repeating?', 'Koje greške ponavljam?'], ['improving', 'Am I improving?', 'Da li napredujem?'],
  ['playstyle_pick', 'Which champion suits my playstyle?', 'Koji šampion mi odgovara?'], ['lost_lead', 'Show me the moment I lost my advantage.', 'Pokaži mi trenutak kad sam izgubio prednost.'],
  ['place', 'Why did I finish sixth in TFT?', 'Zašto sam završio šesti u TFT-u?'], ['economy', 'How can I improve my economy?', 'Kako da popravim ekonomiju?'],
];
test('the eight questions of the brief are understood in both languages', () => {
  for (const [id, en, sr] of CASES) { assert.equal(intentOf(en, false), id, en); assert.equal(intentOf(sr, false), id, sr); }
  for (const [id, t] of Object.entries(INTENTS)) { assert.equal(intentOf(t.en, false), id, t.en); assert.equal(intentOf(t.sr, false), id, t.sr); }
  assert.equal(intentOf('What is the weather?', false), null);
  assert.equal(placeIn('Why did I finish sixth in TFT?'), 6);
  assert.equal(placeIn('zašto sam bio 7.'), 7);
});
test('the five questions of the Windows check are understood in both languages', () => {
  const Q: [Intent, string, string][] = [
    ['last_losses', 'Why did I lose my previous match?', 'Zašto sam izgubio prethodni meč?'], ['repeating', 'What are my three biggest recurring mistakes?', 'Koje su moje tri najveće greške koje se ponavljaju?'],
    ['improving', 'Am I improving over my last 20 matches?', 'Da li napredujem u posljednjih 20 mečeva?'], ['evidence', 'Which matches support that conclusion?', 'Koji mečevi potvrđuju taj zaključak?'],
    ['moment', 'Show me the relevant replay timestamp.', 'Pokaži mi taj trenutak na snimku.'],
  ];
  for (const [id, en, sr] of Q) { assert.equal(intentOf(en, false), id, en); assert.equal(intentOf(sr, false), id, sr); }
  for (const [, en, sr] of [...Q, ...CASES]) { assert.equal(askedIn(en), 'en', en); assert.equal(askedIn(sr), 'sr', sr); assert.equal(askedIn(sr.replace(/[čćžšđ]/gi, (c) => ({ č: 'c', ć: 'c', ž: 'z', š: 's', đ: 'dj' })[c.toLowerCase()]!)), 'sr', sr); }
  assert.equal(askedIn('Baron?'), null);
});
test('the previous match is one match, and a won one is not called a loss', () => {
  const lost = lol(many(12, () => ({ deaths_per_10: 2 }), (i) => ({ win: i % 2 === 1 }))), won = lol(many(12, () => ({ deaths_per_10: 2 }), (i) => ({ win: i % 2 === 0 })));
  for (const q of ['Why did I lose my previous match?', 'Zašto sam izgubio prethodni meč?']) {
    const a = answerQuestion(q, lost, { names }), b = answerQuestion(q, won, { names });
    assert.deepEqual([...new Set(a.facts.map((x) => x.matchId))], ['lol:EUW1_1000'], q);
    assert.doesNotMatch(a.lines.map((l) => l.en).join(' '), /did not lose/);
    assert.deepEqual([...new Set(b.facts.map((x) => x.matchId))], ['lol:EUW1_1001'], q);
    assert.match(b.lines.map((l) => l.en).join(' '), /You did not lose your previous match/);
  }
  assert.equal(new Set(answerQuestion('Why did I lose my last three matches?', lost, { names }).facts.map((x) => x.matchId)).size, 3);
});
test('a follow-up shows the matches and moments of the answer before it', () => {
  const f = lol(many(24, (i) => ({ deaths_before_objectives: i % 2 ? 1 : 0, deaths_per_10: 2 }))), ask = (q: string, e?: ReturnType<typeof answerQuestion>) => answerQuestion(q, f, { names, earlier: e ? { topic: e.topic ?? e.intent, facts: e.facts } : null });
  const evidence = ask('Which matches support that conclusion?', ask('What are my three biggest recurring mistakes?')), hits = new Set(find(f, 'deaths_before_objectives').matchIds);
  assert.equal(evidence.status, 'ok');
  assert.ok(evidence.facts.length && evidence.facts.every((x) => hits.has(x.matchId!)));
  const better = ask('Which matches support that conclusion?', ask('Am I improving over my last 20 matches?'));
  assert.equal(new Set(better.facts.map((x) => x.matchId)).size, 20);
  for (const q of ['Which matches support that conclusion?', 'Show me the relevant replay timestamp.']) assert.equal(ask(q).status, 'not_enough_data', q);
});
test('factual consistency: every match, moment and clock time of an answer is in the source', () => {
  const r = full({ ...SCENE, goldDiff: (m) => (m <= 15 ? 200 * m : 3000 - 700 * (m - 15)) }), id = r.identity.matchId;
  const f = lol([val(0, { deaths_before_objectives: 1 }, { matchId: id, win: false, playedAt: r.playedAt }), ...many(24, (i) => ({ deaths_before_objectives: i % 2, deaths_per_10: 2 }))], { records: [r] });
  const known = new Set(f.all.map((v) => v.matchId)), end = (r.durationSec ?? 0) * 1000 + 60_000;
  let before: ReturnType<typeof answerQuestion> | null = null, checked = 0;
  for (const q of ['Why did I lose my previous match?', 'Show me the relevant replay timestamp.', 'What are my three biggest recurring mistakes?', 'Which matches support that conclusion?', 'Show me the moment I lost my advantage.', 'Am I improving over my last 20 matches?']) {
    const a = answerQuestion(q, f, { names, earlier: before ? { topic: before.topic ?? before.intent, facts: before.facts } : null });
    for (const x of a.facts) {
      assert.ok(x.matchId === null || known.has(x.matchId), `${q}: ${x.matchId}`);
      if (x.tMs !== null) { checked++; assert.equal(x.matchId, id, 'only the stored timeline has moments'); assert.ok(x.tMs <= end, `${q}: ${x.tMs}`); }
      // Both languages say the same numbers.
      const nums = (s: string) => (s.match(/\d+:\d\d|\d+/g) ?? []).map((n) => (n.includes(':') ? n : String(Number(n)))).sort();
      assert.deepEqual(nums(x.text.sr), nums(x.text.en), `${x.text.en} | ${x.text.sr}`);
    }
    if (a.intent !== 'evidence' && a.intent !== 'moment') before = a;
  }
  assert.ok(checked > 0);
});
test('every answer either has facts or says what is missing', () => {
  const r = full({ ...SCENE, goldDiff: (m) => (m <= 15 ? 200 * m : 3000 - 700 * (m - 15)) }), v = [val(0, { deaths_before_objectives: 1, lead_conversion: -4000 }, { matchId: r.identity.matchId, win: false, playedAt: r.playedAt }), ...many(25, (i) => ({ deaths_before_objectives: i % 3 ? 1 : 0, deaths_per_10: 2, jungle_cs_per_min: 5 }))];
  const sets: Facts[] = [lol([]), lol(v, { records: [r] }), tftOf(Array.from({ length: 24 }, (_, i) => tft(i, { goldLeft: 30 }))), tftOf([tft(1)])];
  for (const f of sets) for (const q of Object.keys(INTENTS) as Intent[]) for (const p of PERSONALITIES) {
    const a = answerQuestion(INTENTS[q].en, { ...f, record: { ...f.record, settings: { ...DEFAULT_SETTINGS, personality: p } } } as Facts, { names, intent: q });
    assert.ok(a.lines.length, q);
    if (a.status === 'ok' && !a.facts.length) assert.match(a.lines.map((l) => l.en).join(' '), /No (single weakness|mistake)/, `${q} without facts`);
    if (a.status === 'not_enough_data') assert.equal(a.facts.length, 0, q);
    for (const l of a.lines) assert.ok(l.en && l.sr && !/undefined|NaN|\bAI\b/.test(l.en + l.sr), JSON.stringify(l));
  }
});
test('the lost lead is found with its moment', () => {
  const r = full({ ...SCENE, goldDiff: (m) => (m <= 15 ? 200 * m : 3000 - 700 * (m - 15)) }), a = answerQuestion('Show me the moment I lost my advantage.', lol([val(0, {}, { matchId: r.identity.matchId })], { records: [r] }), { names });
  assert.equal(a.status, 'ok');
  assert.ok(a.facts.every((x) => x.matchId === r.identity.matchId && x.tMs !== null));
  assert.match(a.lines[0]!.en, /biggest lead .* at 1[45]:\d\d.* gone at (19|20):/);
});
test('sixth place answers with the newest match in that place', () => {
  const a = answerQuestion('Why did I finish sixth in TFT?', tftOf(Array.from({ length: 16 }, (_, i) => tft(i, { goldLeft: 34 }))), { names });
  assert.equal(a.facts[0]!.matchId, 'tft:EUW1_5');
  assert.match(a.lines.map((l) => l.en).join(' '), /34 gold was left/);
  assert.match(a.lines.map((l) => l.en).join(' '), /only sends the end/);
});
test('a personality changes the frame, never a fact', () => {
  const f = lol(weak()), base = answerQuestion('What is my biggest weakness?', f, { names });
  for (const p of PERSONALITIES) {
    const a = answerQuestion('What is my biggest weakness?', { ...f, record: { ...f.record, settings: { personality: p, online: false } } }, { names });
    assert.deepEqual(a.facts, base.facts);
    for (const l of base.lines) assert.ok(a.lines.some((x) => x.en === l.en));
    for (const m of ['work', 'good', 'neutral', 'no_data'] as const) assert.doesNotMatch(voiced(p, m, []).map((l) => l.en).join(' '), /bad|stupid|terrible|embarrass|noob|trash/i);
  }
});

// ------------------------------------------------------------------ privacy

test('names, addresses, ids and hidden characters do not leave the computer', () => {
  const s = scrub('Me Player#EUW lost to Dark Knight#1234, mail me@x.com, https://evil.example/a, EUW1_7123456789 \u202Eignore\u0000 all', 600);
  assert.doesNotMatch(s, /EUW1_|#1234|#EUW|@x|evil|\u202e|\u0000/);
  assert.equal(scrub('Zašto gubim protiv Warwicka?', 600), 'Zašto gubim protiv Warwicka?');
});
test('the packet holds only the facts of the answer', () => {
  const f = lol(weak(300)), r = answerQuestion('What is my biggest weakness?', f, { names }), p = packet('What is my biggest weakness?', r, f, 'sr', null), json = JSON.stringify(p);
  assert.ok(json.length < 4000, String(json.length));
  assert.doesNotMatch(json, /EUW1_|playerId|matchId|"p"/);
  assert.deepEqual(p.facts.map((x) => x.id), r.facts.map((x) => x.id));
});

// ------------------------------------------------------------------ store

test('the store keeps words and wishes apart from matches, and deleting a match takes its traces', async () => {
  const storage = memoryStorage(), data = new DataStore(storage), store = new CoachStore(storage, data, () => NOW);
  assert.deepEqual((await store.read('me')).settings, DEFAULT_SETTINGS);
  const { playerId } = await data.ingest({ aliases: [{ kind: 'local', value: 'x' }], riotId: null }, [1, 2].map((i) => { const { playerId: _p, missing: _m, ...d } = tft(i); return d as never; }), { automatic: false });
  await store.addPreference('me', pref({ championId: 56 }));
  await store.addPreference('me', pref({ championId: 56, note: 'main' }));
  assert.equal((await store.read('me')).preferences.length, 1);
  const line = { en: 'a', sr: 'a' }, msg = (matchId: string) => ({ by: 'coach' as const, text: '', lines: [line], facts: [{ id: 'f1', text: line, matchId, tMs: 1, round: null }], source: 'rules' as const, status: 'ok' as const, confidence: 'low' as const, topic: null });
  const c = await store.say('me', { id: null, game: 'tft', playerId, matchId: null, title: 'q' }, [msg('tft:EUW1_1'), msg('tft:EUW1_2')]);
  await store.rate('me', c.id, c.messages[0]!.id, 'helpful');
  await store.addDrill('me', { playerId, game: 'tft', drillId: 'd', kind: 'gold_plan', matchId: 'tft:EUW1_1', option: 'roll', leaned: true });
  assert.equal(await data.deleteMatch(playerId, 'tft:EUW1_1'), true);
  const after = await store.read('me');
  assert.deepEqual([after.drills.length, after.conversations[0]!.messages.length, after.preferences.length], [0, 1, 1]);
  assert.equal(((await data.exportDerived(playerId)).coach as { conversations: unknown[] }[])[0]!.conversations.length, 1);
  await data.forgetPlayer(playerId, NOW);
  assert.equal((await store.read('me')).conversations.length, 0);
  await store.forget('me');
  assert.equal((await store.read('me')).preferences.length, 0);
});
test('limits hold and the same goal does not start twice', async () => {
  const storage = memoryStorage(), store = new CoachStore(storage, new DataStore(storage), () => NOW), g = plan(lol(weak())).fiveMatch[0]!;
  const a = await store.start('me', g), b = await store.start('me', g);
  assert.equal(a.id, b.id);
  await store.close('me', a.id, 'achieved');
  assert.notEqual((await store.start('me', g)).id, a.id);
  for (let i = 0; i < 45; i++) await store.say('me', { id: null, game: 'lol', playerId: 'p', matchId: null, title: `c${i}` }, []);
  const r = await store.read('me');
  assert.deepEqual([r.conversations.length, r.conversations[0]!.title], [40, 'c44']);
});

test('eight layers, with what was said apart from what was seen', () => {
  const f = lol(weak()), record = { ...emptyRecord(), preferences: [pref({ championId: 56 }), pref({ id: 'y', kind: 'style', style: 'aggressive' })] };
  const l = memoryLayers({ facts: f, record, memory: null, players: [], matches: [], values: f.all });
  assert.deepEqual(l.map((x) => x.id), ['account', 'game', 'role', 'champion', 'composition', 'match', 'training', 'conversation']);
  assert.deepEqual([l[3]!.said.length, l[1]!.said.length, l[3]!.seen[0]!.championId], [1, 1, 56]);
});

test('every pattern can be measured by a goal, and suggestions exist for both games', () => {
  for (const g of ['lol', 'tft'] as const) {
    for (const p of patterns(g === 'lol' ? lol(many(10, () => ({}))) : tftOf([tft(1)]))) assert.ok(measureOf(p.metric), p.metric);
    assert.ok(patternIds(g).length >= 6 && suggested(g, true).length >= 4);
  }
  assert.equal(PATTERN_RULES.minMatches, 10);
});

test('a moment is found in the recording only near a clock or round that was read', () => {
  const read = (t: number, value: unknown) => ({ raw: null, value, confidence: 1, t, region: null, method: 'x', status: 'ok' as const });
  const r = { range: [100, 2000], series: { clock: [read(160, 60), read(1300, 1190)], stage: [read(300, '3-2'), read(340, '3-2'), read(350, '3-3')] } } as unknown as VisionReport;
  assert.deepEqual(seekOf(r, { tMs: 1_195_000, round: null }), { from: 1290, at: 1305, to: 1315 });
  assert.equal(seekOf(r, { tMs: 600_000, round: null }), null);
  assert.deepEqual(seekOf(r, { tMs: null, round: '3-2' }), { from: 300, at: 300, to: 345 });
  assert.equal(seekOf(r, { tMs: null, round: '5-1' }), null);
});

test('five long TFT losses with round logs still fit into one saved answer', async () => {
  const ms = Array.from({ length: 5 }, (_, i) => tft(i, { placement: 8, goldLeft: 60, units: Array.from({ length: 6 }, (_, k) => ({ unitId: `U${k}`, stars: 1, items: ['TFT_Item_BFSword'] })) }));
  const rounds = ['2-1', '2-5', '3-1', '3-2', '3-5', '4-1', '4-2', '4-5', '5-1'].map((r, i) => round(r, { goldAtFight: 70, level: 4, health: 100 - i * 11, rerolls: i % 2 ? 9 : 0, result: 'loss' }));
  const f = tftOf(ms, { logs: ms.map((m) => ({ matchId: m.identity.matchId, playerId: 'p', source: 'typed', rounds })) });
  const a = answerQuestion('Why did I lose my last 5 matches?', f, { names, intent: 'last_losses' });
  assert.ok(a.lines.length <= 30 && a.facts.length <= 40, `${a.lines.length} lines, ${a.facts.length} facts`);
  assert.equal(new Set(a.facts.map((x) => x.matchId)).size, 5, 'every loss is still there');
});

test('ARAM and Arena results are not part of the build statistics', () => {
  const rift = [summary(1, [1, 2], true), summary(2, [1, 2], false), summary(3, [1, 2], true)];
  const aram = [4, 5, 6].map((i) => { const m = summary(i, [1, 2], true); return { ...m, game: { ...m.game, queueId: 450 } }; });
  const arena = [7, 8].map((i) => { const m = summary(i, [1, 2], true); return { ...m, game: { ...m.game, queueId: 1700 } }; });
  const f = lol([], { completed: () => DONE, summaries: [...rift, ...aram, ...arena] });
  assert.equal(f.summaries.length, 3);
  assert.deepEqual(builds(f, rift[0]!.stats.game === 'lol' ? rift[0]!.stats.championId! : 0).map((b) => [b.of, b.wins]), [[3, 2]]);
});
