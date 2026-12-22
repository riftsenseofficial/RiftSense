import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { memoryStorage } from '../../src/intelligence/data/index.ts';
import type { MatchSummary } from '../../src/intelligence/core/index.ts';
import type { LolRecord } from '../../src/intelligence/lol/index.ts';
import { at, describe, factsAt, isSure, linkLol, linkTft, nearestBoard, officialAround, planClips, roundLog, VisionReport, VisionStore, warningText, WINDOWS, type LolCandidate, type Note } from '../../src/intelligence/vision/index.ts';

/** Everything here is made up for the tests: no recording, player or match is behind it. */
type Ev = Partial<VisionReport['events'][number]> & { kind: string; t: number };
const reading = (t: number, value: unknown, status: 'ok' | 'rejected' = 'ok') => ({ field: 'x', raw: String(value), value: status === 'ok' ? value : null, confidence: status === 'ok' ? 0.95 : 0, t, region: null, method: 'test', status });
const report = (o: { game?: 'lol' | 'tft'; events?: Ev[]; series?: Record<string, ReturnType<typeof reading>[]>; warnings?: string[]; champion?: string; boards?: unknown[] } = {}): VisionReport => VisionReport.parse({
  schema_version: 1, source: 'completed_recording', game: o.game ?? 'lol', module_version: '0.0.0', games_found: 1, game_index: 0, range: [0, 600], samples: 600, ocr: 'test', cancelled: false, hardware: {},
  video: { path: 'C:/Users/Somebody/game.mp4', container: 'mp4', codec: 'h264', width: 1920, height: 1080, fps: 60, duration: 600, recorded_at: null, recorded_at_source: null, size_bytes: 1, probed_with: 'test' },
  calibration: { status: 'ok', confidence: 1, anchors_found: ['clock'] }, series: o.series ?? {}, boards: o.boards ?? [], warnings: o.warnings ?? [],
  events: (o.events ?? []).map((e) => ({ t_end: null, game_clock: null, stage: null, before: null, after: null, confidence: 0.9, evidence: [], ...e })),
  fields: { _coverage: { clock: 'synthetic', stage: 'real' }, _lol: { champion: o.champion ?? null } },
});
const kill = (s: number, actor: number, victim: number, assists: number[] = []) => ({ tMs: s * 1000, kind: 'kill', actor, victim, assists, team: actor <= 5 ? 100 : 200, type: null, subType: null, lane: null, value: null, pos: null });
const match = (id: string, events: object[], championKey: string | null = 'Nocturne'): LolCandidate => ({ matchId: id, playerId: 'p', playedAt: 1, championKey, record: { me: 2, timeline: { frames: [], events } } as unknown as LolRecord });
const seen: Ev[] = [{ kind: 'kill', t: 100, game_clock: 90 }, { kind: 'death', t: 200, game_clock: 190 }, { kind: 'assist', t: 300, game_clock: 290 }];

test('the file path of a recording is not kept', () => {
  assert.equal(JSON.stringify(report()).includes('Somebody'), false);
});

test('only completed recordings are accepted', () => {
  assert.throws(() => VisionReport.parse({ ...report(), source: 'live' }));
});

test('default clip lengths are the ones of the module', () => {
  const py = readFileSync(new URL('../../vision/riftsense_vision/clips.py', import.meta.url), 'utf8');
  const theirs = Object.fromEntries([...py.matchAll(/"(\w+)": Window\(before=(\d+), after=(\d+)\)/g)].map((m) => [m[1], { before: Number(m[2]), after: Number(m[3]) }]));
  assert.deepEqual(WINDOWS, theirs);
  assert.deepEqual([WINDOWS.death, WINDOWS.objective!.before], [{ before: 15, after: 10 }, 20]);
});

test('clips: windows, joining, own lengths, edges of the video', () => {
  const r = report({ events: [{ kind: 'death', t: 5 }, { kind: 'death', t: 25 }, { kind: 'death', t: 598 }, { kind: 'level_up', t: 50 }] });
  assert.deepEqual(planClips(r).map((c) => [c.start, c.end, c.events.length]), [[0, 35, 2], [583, 600, 1]]);
  assert.deepEqual(planClips(r, { death: { before: 2, after: 2 } }).map((c) => [c.start, c.end]), [[3, 7], [23, 27], [596, 600]]);
  // two fights of TFT that touch stay two
  const tft = report({ game: 'tft', events: [{ kind: 'combat', t: 10, t_end: 30 }, { kind: 'combat', t: 32, t_end: 50 }] });
  assert.deepEqual(planClips(tft).map((c) => [c.start, c.end]), [[7, 33], [29, 53]]);
});

test('LoL: a match is connected only when the times fit', () => {
  const same = match('A', [kill(91, 2, 7), kill(188, 8, 2), kill(293, 4, 9, [2])]), other = match('B', [kill(20, 2, 7), kill(400, 8, 2)]);
  const r = report({ events: seen, champion: 'Nocturne' });
  assert.equal(linkLol(r, [same, other]).match?.matchId, 'A');
  assert.equal(linkLol(r, [other]).why, 'none');
  assert.equal(linkLol(r, [same, { ...same, matchId: 'C' }]).why, 'several');
  assert.equal(linkLol(r, [{ ...same, championKey: 'Vi' }]).why, 'none');
  assert.equal(linkLol(report({ events: seen, warnings: ['edited_recording'] }), [same]).why, 'edited');
  assert.equal(linkLol(report(), [same]).why, 'too_little');
  // events that are only likely prove nothing
  assert.equal(linkLol(report({ events: seen.map((e) => ({ ...e, confidence: 0.6 })) }), [same]).match, null);
  // one official event cannot confirm two on the video
  assert.equal(linkLol(report({ events: [{ kind: 'kill', t: 1, game_clock: 90 }, { kind: 'kill', t: 2, game_clock: 91 }, { kind: 'kill', t: 3, game_clock: 92 }] }), [match('D', [kill(91, 2, 7)])]).match, null);
});

test('LoL: official events keep what the player could know', () => {
  const rec = match('A', [kill(91, 2, 7), kill(95, 8, 3), { ...kill(96, 7, 1), kind: 'buy', victim: null }, kill(300, 6, 1)]).record;
  assert.deepEqual(officialAround(rec, 80, 100).map((x) => x.knowledge), ['involved', 'announced']);
});

test('TFT: place, level and last round must fit exactly one match', () => {
  const m = (id: string, placement: number, level: number, lastRound: number) => ({ identity: { matchId: id }, playerId: 'p', playedAt: 1, stats: { game: 'tft', placement, level, lastRound } }) as unknown as MatchSummary;
  const r = report({ game: 'tft', events: [{ kind: 'elimination', t: 590, after: { placement: 3 } }], series: { stage: [reading(500, '5-2')], level: [reading(500, 8)] } });
  // 5-2 is round 27 of Riot's count
  assert.equal(linkTft(r, [m('A', 3, 8, 27), m('B', 3, 8, 26), m('C', 4, 8, 27)]).match?.matchId, 'A');
  assert.equal(linkTft(r, [m('A', 3, 8, 27), m('B', 3, 8, 27)]).why, 'several');
  assert.equal(linkTft(report({ game: 'tft' }), [m('A', 3, 8, 27)]).why, 'too_little');
});

test('TFT: rounds for the economy review hold only what was on the screen', () => {
  const r = report({ game: 'tft', events: [{ kind: 'combat', t: 100, t_end: 130, stage: '3-2' }, { kind: 'health_loss', t: 133, before: 80, after: 70 }, { kind: 'combat', t: 200, t_end: 230, stage: '3-3' }],
    series: { gold: [reading(98, 43), reading(150, 10)], level: [reading(50, 6), reading(199, 6)], health: [reading(99, 80, 'rejected')] } });
  assert.deepEqual(roundLog(r, { matchId: 'm', playerId: 'p', playedAt: null }), { matchId: 'm', playerId: 'p', source: 'recording', rounds: [
    { round: '3-2', goldAtFight: 43, level: 6, health: null, rerolls: null, xpBought: null, result: 'loss' },
    // the gold is too old here, and no lost health is not a win
    { round: '3-3', goldAtFight: null, level: 6, health: null, rerolls: null, xpBought: null, result: null }] });
  assert.equal(roundLog({ ...r, warnings: ['edited_recording'] }, { matchId: 'm', playerId: 'p', playedAt: null }).rounds.length, 0);
});

test('a likely event is never written as a fact', () => {
  const sure = report({ events: [{ kind: 'recall', t: 1 }] }).events[0]!, likely = { ...sure, confidence: 0.6 };
  assert.equal(isSure(likely), false);
  assert.match(describe(likely).en, /^Probably/); assert.match(describe(likely).sr, /^Vjerovatno/);
  assert.doesNotMatch(describe(sure).en, /Probably/);
  const offered = report({ events: [{ kind: 'augments_offered', t: 1, after: { offered: ['A', 'B', 'C'], chosen: null } }] }).events[0]!;
  assert.match(describe(offered).en, /not known/);
});

test('facts of a moment: old and rejected values are left out', () => {
  const r = report({ series: { clock: [reading(10, 600)], gold: [reading(1, 500)], kda: [reading(12, [1, 2, 3])], level: [reading(11, 9, 'rejected')] } });
  assert.deepEqual(factsAt(r, 12).map((f) => [f.label.en, f.value]), [['Game time', '10:02'], ['KDA', '1/2/3']]);
  assert.equal(at(r, 'gold', 5)?.value, 500);
  assert.equal(at(r, 'gold', 60), null);
});

test('boards without units are not offered', () => {
  const b = (t: number, n: number, phase = 'planning') => ({ timestamp_seconds: t, phase, stage: null, gold: null, health: null, level: null, units: Array.from({ length: n }, () => ({ side: 'own', row: 1, col: 1, champion: null, stars: null, items: [null], health_share: null, position_confidence: 0.9, region: { x: 0, y: 0, w: 0, h: 0 } })), opponent_units: [], bench: [], issues: [], confidence: 1 });
  const r = report({ game: 'tft', boards: [b(10, 2), b(20, 0), b(21, 3, 'combat')] });
  assert.equal(nearestBoard(r, 20, 'planning')?.timestamp_seconds, 10);
  assert.equal(nearestBoard(report({ game: 'tft', boards: [b(10, 2), b(40, 2)], events: [{ kind: 'combat', t: 30, t_end: 50 }] }), 40, 'planning')?.timestamp_seconds, 10);
  assert.equal(nearestBoard(report({ game: 'tft' }), 20), null);
});

test('every warning of the module has words', () => {
  const py = readFileSync(new URL('../../vision/riftsense_vision/analyze.py', import.meta.url), 'utf8');
  const all = [...py.matchAll(/warnings\.append\(f?"([a-z_]+)/g)].map((m) => m[1]!);
  assert.ok(all.length >= 4);
  for (const w of all) assert.notEqual(warningText(w === 'rarely_read' ? 'rarely_read:gold' : w).en, w);
});

test('store: notes survive, links and lengths are kept, empty notes are refused', async () => {
  const s = memoryStorage(), a = new VisionStore(s);
  const rec = { id: '0123456789abcdef', game: 'tft' as const, playerId: null, matchId: null, fileName: 'x.mp4', sizeBytes: 5, durationSec: 600, addedAt: 1, completedGame: true as const };
  await a.add(rec);
  const note: Note = { id: 'n', gameIndex: 0, t: 5, text: 'Stajao sam previše naprijed', shapes: [{ kind: 'arrow', points: [[0, 0], [1, 1]] }], board: null, createdAt: 1 };
  await a.saveNote(rec.id, note);
  await a.setGames(rec.id, 601, [{ index: 0, from: 0, to: 600, link: null }]);
  await a.link(rec.id, 0, { matchId: 'm', playerId: 'p', by: 'user' });
  await a.setWindow('death', { before: 20, after: 5 });
  await a.add(rec); // the same file again
  const f = await new VisionStore(s).read();
  assert.equal(f.recordings.length, 1);
  assert.deepEqual([f.recordings[0]!.notes[0], f.recordings[0]!.games[0]!.link?.matchId, f.windows.death], [note, 'm', { before: 20, after: 5 }]);
  await assert.rejects(a.saveNote(rec.id, { ...note, id: 'e', text: ' ', shapes: [] }));
  await assert.rejects(a.add({ ...rec, completedGame: false as unknown as true }));
  await a.setWindow('death', null);
  await a.remove(rec.id);
  assert.deepEqual(await a.read(), { recordings: [], windows: {} });
});
