import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CoachStore, packet, answerQuestion, lolFacts } from '../../src/intelligence/coach/index.ts';
import { DataStore, memoryStorage } from '../../src/intelligence/data/index.ts';
import { TftSet, library, rulesOf, type SetData } from '../../src/intelligence/tft/index.ts';
import { makeSaved, evaluate, nocturneScenario, type PatchData } from '../../src/intelligence/theory/index.ts';
import type { VisionReport } from '../../src/intelligence/vision/index.ts';
import {
  DESTINATIONS, PROBLEMS, RATE, Speaker, VoicePipeline, VoiceProblem, commandOf, compareSaved, deviceProblem, knowledge, loopbackUrl, namesIn, openMic, pieces, readSettings, silent, spoken, spread, wav,
  type Clip, type KnowledgeSource, type PipelineDeps, type Take, type TurnTimes,
} from '../../src/intelligence/voice/index.ts';

// Nothing here is a real player, a real recording or a value to show in the app.
const json = <T,>(p: string): T => JSON.parse(readFileSync(new URL(`../../src/intelligence/${p}`, import.meta.url), 'utf8')) as T;
const patch = json<PatchData>('theory/patches/16.24.json'), set19 = new TftSet(json<SetData>('tft/data/set19.json')), rules = rulesOf(19)!;
const tick = () => new Promise<void>((r) => { setTimeout(r, 0); });
const gate = <T,>() => { let open!: (v: T) => void, fail!: (e: unknown) => void; const p = new Promise<T>((a, b) => { open = a; fail = b; }); return { p, open, fail }; };

// ------------------------------------------------------------------ what may be done by voice

test('every sentence of the brief opens its page, in both languages', () => {
  for (const [q, to] of [
    ['Show my previous match.', 'previous_match'], ['Open my jungle analysis.', 'jungle_analysis'], ['Show my last death.', 'last_death'], ['Compare these two saved builds.', 'compare_saved'],
    ['Open my TFT positioning review.', 'tft_positioning'], ['Show my weekly progress.', 'weekly_progress'],
    ['Prikaži moj prošli meč.', 'previous_match'], ['Otvori moju analizu džungle.', 'jungle_analysis'], ['Pokaži moju posljednju smrt.', 'last_death'], ['Uporedi ova dva sačuvana builda.', 'compare_saved'],
    ['Otvori pregled TFT pozicioniranja.', 'tft_positioning'], ['Prikaži moj nedjeljni napredak.', 'weekly_progress'], ['Hej treneru, otvori podešavanja glasa', 'voice_settings'],
  ] as const) assert.deepEqual(commandOf(q), { kind: 'open', to }, q);
});
test('nothing in the game, the client or the account can be done by voice', () => {
  for (const q of ['Buy Kraken Slayer', 'Cast my ultimate', 'Flash', 'Ban Yasuo', 'Pick Nocturne for me', 'Accept the match', 'Surrender', 'Reroll', 'Kupi Kraken', 'Prihvati meč', 'Banuj Yasua', 'can you click the button']) assert.deepEqual(commandOf(q), { kind: 'refuse', why: 'control' }, q);
  for (const q of ['Where is the enemy jungler?', 'What should I buy now?', 'Šta da kupim sad?', 'Does the enemy mid have flash up?', 'Gdje je protivnički džungler?', 'Should I fight Baron right now?']) assert.deepEqual(commandOf(q), { kind: 'refuse', why: 'live' }, q);
  // No word brings an action that is not in the list of pages.
  for (const q of ['Delete my account', 'Open the shop and buy premium for me', 'Send my matches to a friend', 'Obriši moje mečeve']) { const c = commandOf(q); assert.ok(c.kind === 'ask' || (c.kind === 'open' && DESTINATIONS.includes(c.to)), q); }
});
test('a question about a match stays a question', () => {
  for (const q of ['Show me the moment I lost my advantage.', 'Why did I lose my last three matches?', 'What should I practise next?', 'Pokaži mi trenutak kad sam izgubio prednost.', 'How do I play jungle?', 'Which item should I buy first on Vi?']) assert.equal(commandOf(q).kind, 'ask', q);
  assert.equal(commandOf('Stop.').kind, 'stop'); assert.equal(commandOf('Dosta!').kind, 'stop'); assert.equal(commandOf('Ponovi.').kind, 'repeat');
  assert.equal(commandOf('How do I stop dying?').kind, 'ask');
});

// ------------------------------------------------------------------ microphone

const named = (name: string) => Object.assign(new Error(name), { name });
test('each device error has its own explanation', () => {
  assert.deepEqual(['NotAllowedError', 'NotFoundError', 'NotReadableError', 'OverconstrainedError', 'TypeError'].map((n) => deviceProblem(named(n))), ['denied', 'missing', 'busy', 'gone', 'unavailable']);
  assert.equal(deviceProblem(null), 'unavailable');
  for (const [k, t] of Object.entries(PROBLEMS)) assert.ok(t.en && t.sr && !/—|undefined/.test(t.en + t.sr), k);
});
test('an unplugged microphone falls back to the default one; a refused one does not', async () => {
  const asked: (string | null)[] = [];
  const got = await openMic(async (id) => { asked.push(id); if (id) throw named('OverconstrainedError'); return 'mic'; }, 'headset');
  assert.deepEqual([got, asked], [{ stream: 'mic', fellBack: true }, ['headset', null]]);
  let n = 0;
  await assert.rejects(openMic(async () => { n++; throw named('NotAllowedError'); }, 'headset'), /NotAllowed/);
  assert.equal(n, 1, 'a refusal is not asked again');
});
test('the recording is 16 kHz mono 16-bit, and silence is recognised', () => {
  const tone = Float32Array.from({ length: RATE }, (_, i) => 0.2 * Math.sin(i / 5)), b = wav(tone), v = new DataView(b);
  assert.deepEqual([b.byteLength, v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)], [44 + RATE * 2, 1, RATE, 16, RATE * 2]);
  assert.equal(new DataView(wav(Float32Array.of(2, -2))).getInt16(44, true), 32767);
  assert.equal(silent(tone), false); assert.equal(silent(new Float32Array(RATE)), true); assert.equal(silent(new Float32Array(0)), true);
  const late = new Float32Array(RATE); late.set(tone.subarray(0, 2000), RATE - 2000);
  assert.equal(silent(late), false, 'one word at the end counts');
});

// ------------------------------------------------------------------ one turn

const CLIP: Clip = { wav: new ArrayBuffer(44), ms: 1500, silent: false };
function rig(o: Partial<PipelineDeps> = {}) {
  const log: string[] = [], turns: TurnTimes[] = [], playing: AbortSignal[] = [];
  let t = 0;
  const take = (): Take => ({ fellBack: false, stop: async () => { log.push('mic closed'); return CLIP; }, cancel: () => { log.push('mic dropped'); } });
  const p = new VoicePipeline({
    record: async () => { log.push('mic open'); return take(); },
    hear: async () => { log.push('sent'); return 'What is my weakness?'; },
    answer: async (q, h) => { log.push(`asked ${q}`); h.onContext(3); h.onText('First part. Second part.'); },
    make: async (x) => { log.push(`make ${x}`); return new ArrayBuffer(1); },
    play: async (_, s, start) => { playing.push(s); start(); log.push('play'); },
    options: () => ({ spoken: true, maxMs: 29_500, blocked: null }), onTurn: (x) => turns.push(x), now: () => (t += 100), ...o,
  });
  return { p, log, turns, playing };
}
test('a whole turn: hold, release, answer, sound, and the five times', async () => {
  const { p, log, turns } = rig(), phases: string[] = [];
  p.subscribe(() => { const x = p.get().phase; if (phases[phases.length - 1] !== x) phases.push(x); });
  await p.press();
  assert.deepEqual([p.get().phase, log], ['listening', ['mic open']], 'nothing is sent while the key is held');
  await p.release();
  assert.deepEqual(log.slice(0, 4), ['mic open', 'mic closed', 'sent', 'asked What is my weakness?']);
  assert.deepEqual(phases, ['opening', 'listening', 'transcribing', 'thinking', 'speaking', 'idle']);
  const s = p.get();
  assert.deepEqual([s.heard, s.answer, s.problem, s.mute], ['What is my weakness?', ['First part. Second part.'], null, null]);
  assert.equal(turns.length, 1);
  assert.ok(Object.values(turns[0]!).every((x) => typeof x === 'number'));
  assert.ok(turns[0]!.stt! < turns[0]!.firstText! && turns[0]!.firstText! < turns[0]!.firstAudio!);
});
test('without consent the microphone is never opened, and typing still works', async () => {
  const { p, log, turns } = rig({ options: () => ({ spoken: false, maxMs: 1000, blocked: 'no_consent' }) });
  await p.press(); await p.release();
  assert.deepEqual([p.get().problem, p.get().phase, log], ['no_consent', 'idle', []]);
  await p.type('  How does interest work? ');
  assert.deepEqual([p.get().problem, p.get().answer.length, turns[0]!.stt, turns[0]!.firstAudio], [null, 1, null, null]);
  assert.ok(!log.some((x) => x.startsWith('make')), 'sound is off');
  const closed = rig({ options: () => ({ spoken: true, maxMs: 1000, blocked: 'match_running' }) });
  await closed.p.press(); await closed.p.type('What now?');
  assert.deepEqual([closed.p.get().problem, closed.log], ['match_running', []], 'nothing works during a match');
});
test('a package without voice, a full allowance and a lost connection are told, and nothing is answered', async () => {
  for (const code of ['upgrade_required', 'limit_input_seconds', 'offline', 'denied']) {
    const { p, log } = rig(code === 'denied' ? { record: async () => { throw new VoiceProblem(code); } } : { hear: async () => { throw new VoiceProblem(code); } });
    await p.press(); await p.release();
    assert.deepEqual([p.get().problem, p.get().phase], [code, 'idle']);
    assert.ok(code in PROBLEMS && !log.some((x) => x.startsWith('asked')));
    await p.type('And typed?');
    assert.deepEqual([p.get().problem, p.get().answer.length], [null, 1], 'the next question works');
  }
});
test('silence, a slip on the key and an empty result are not questions', async () => {
  for (const [clip, heard, code] of [[{ ...CLIP, silent: true }, 'x', 'nothing_heard'], [{ ...CLIP, ms: 120 }, 'x', 'too_short'], [CLIP, '  ', 'nothing_heard']] as const) {
    let sent = 0, answered = 0;
    const { p } = rig({ record: async () => ({ fellBack: false, stop: async () => clip, cancel: () => undefined }), hear: async () => { sent++; return heard; }, answer: async () => { answered++; } });
    await p.press(); await p.release();
    assert.deepEqual([p.get().problem, sent, answered], [code, clip === CLIP ? 1 : 0, 0]);
  }
});
test('a key released before the microphone started leaves it closed', async () => {
  const mic = gate<Take>(); let dropped = 0;
  const { p, log } = rig({ record: () => mic.p }), pressed = p.press();
  await p.release();
  mic.open({ fellBack: false, stop: async () => CLIP, cancel: () => { dropped++; } });
  await pressed;
  assert.deepEqual([dropped, p.get().phase, p.get().problem, log], [1, 'idle', 'too_short', []]);
});
test('closing while the microphone starts leaves it closed', async () => {
  const mic = gate<Take>(); let dropped = 0;
  const { p } = rig({ record: () => mic.p }), pressed = p.press();
  p.interrupt();
  mic.open({ fellBack: false, stop: async () => CLIP, cancel: () => { dropped++; } });
  await pressed;
  assert.deepEqual([dropped, p.get().phase], [1, 'idle']);
});
test('the longest recording ends by itself and is asked', async () => {
  let max = () => undefined as void;
  const { p } = rig({ record: async (o) => { max = o.onMax; return { fellBack: false, stop: async () => CLIP, cancel: () => undefined }; } });
  await p.press(); max(); await tick(); await tick();
  assert.equal(p.get().heard, 'What is my weakness?');
  await p.release();
  assert.equal(p.get().answer.length, 1, 'letting go later does not ask twice');
});

// ------------------------------------------------------------------ interrupted conversations

test('talking over the answer stops the sound at once and starts a new question', async () => {
  let signal: AbortSignal | null = null;
  const { p, log, turns } = rig({ play: (_, s, start) => new Promise<void>((done) => { signal = s; start(); s.addEventListener('abort', () => done()); }) });
  await p.press(); const first = p.release();
  while (p.get().phase !== 'speaking') await tick();
  await p.press();
  assert.equal(signal!.aborted, true);
  assert.deepEqual([p.get().phase, p.get().answer, p.get().heard], ['listening', [], '']);
  await first;
  assert.deepEqual([p.get().phase, turns.length], ['listening', 0], 'the old turn does not touch the new one');
  assert.equal(log.filter((x) => x === 'mic open').length, 2);
});
test('stopping during recognition cancels the request and drops a late result', async () => {
  const text = gate<string>(); let signal: AbortSignal | null = null;
  const { p, log } = rig({ hear: (_, s) => { signal = s; return text.p; } });
  await p.press(); const done = p.release();
  await tick(); p.interrupt();
  assert.deepEqual([signal!.aborted, p.get().phase, p.get().interrupted], [true, 'idle', true]);
  text.open('too late'); await done;
  assert.deepEqual([p.get().heard, p.get().problem, log.some((x) => x.startsWith('asked'))], ['', null, false]);
});
test('stopping during the answer keeps what was shown, and later parts are ignored', async () => {
  const more = gate<void>(); let late: ((t: string) => void) | null = null;
  const { p, log } = rig({ answer: async (_, h) => { late = h.onText; h.onText('One.'); await more.p; h.onText('Two.'); } });
  const done = p.type('Why?');
  await tick(); await tick(); p.interrupt(); late!('Three.'); more.open(); await done;
  assert.deepEqual([p.get().answer, p.get().phase, p.get().problem], [['One.'], 'idle', null]);
  assert.ok(!log.includes('make Two.') && !log.includes('make Three.'));
});
test('a new question waits until the interrupted one is saved', async () => {
  const save = gate<void>(), order: string[] = [];
  const { p } = rig({ answer: async (q) => { order.push(`start ${q}`); if (q === 'a') await save.p; order.push(`end ${q}`); } });
  const a = p.type('a'); await tick(); const b = p.type('b'); await tick();
  assert.deepEqual(order, ['start a']);
  save.open(); await a; await b;
  assert.deepEqual(order, ['start a', 'end a', 'start b', 'end b']);
});
test('an answer that fails does not block the next one', async () => {
  let n = 0;
  const { p } = rig({ answer: async (_, h) => { if (n++ === 0) throw new Error('broken'); h.onText('Fine.'); } });
  const warn = console.warn; console.warn = () => undefined;
  try { await p.type('a'); } finally { console.warn = warn; }
  assert.equal(p.get().problem, 'failed');
  await p.type('b');
  assert.deepEqual([p.get().problem, p.get().answer], [null, ['Fine.']]);
});
test('sound that fails leaves the written answer and says why', async () => {
  for (const [code, mute] of [['limit_output_seconds', 'limit_output_seconds'], ['offline', 'other']] as const) {
    const { p, turns } = rig({ make: async () => { throw new VoiceProblem(code); } });
    await p.type('Why?');
    assert.deepEqual([p.get().answer.length, p.get().mute, p.get().problem, p.get().phase, turns[0]!.firstAudio], [1, mute, null, 'idle', null]);
  }
});
test('sentences are prepared two ahead, played in order, and not made after a stop', async () => {
  const made: string[] = [], played: number[] = [], next: (() => void)[] = [];
  const s = new Speaker({ make: async (x) => { made.push(x); return new ArrayBuffer(Number(x)); }, play: (b, sig) => new Promise((r) => { played.push(b.byteLength); next.push(r); sig.addEventListener('abort', () => r()); }) });
  s.say(['1', '2', '3', '4', '5']); s.end();
  await tick();
  assert.deepEqual([made, played], [['1', '2', '3'], [1]]);
  next[0]!(); await tick();
  assert.deepEqual([made.length, played], [4, [1, 2]]);
  s.stop(); await s.done;
  assert.deepEqual([made.length, played.length], [4, 2]);
});

// ------------------------------------------------------------------ text and times

test('speech is cut at whole sentences and numbers stay whole', () => {
  const p = pieces('Your average is 2.5 deaths on patch 16.24. You die before objectives. That is **the main** thing [f1, f2].');
  assert.deepEqual(p, ['Your average is 2.5 deaths on patch 16.24.', 'You die before objectives. That is the main thing.'].map((x) => x));
  const long = pieces(`${'word '.repeat(200)}end.`);
  assert.ok(long.every((x) => x.length <= 281) && long.join(' ').split(' ').length === 201);
  assert.deepEqual(pieces(' ... '), []); assert.equal(spoken('a — b'), 'a, b');
});
test('times are median and nine of ten, and a step that did not happen is left out', () => {
  const t = (stt: number | null): TurnTimes => ({ stt, context: null, firstText: 1, firstAudio: null, total: 2 });
  assert.deepEqual(spread([...Array(10)].map((_, i) => t((i + 1) * 100)), 'stt'), { count: 10, median: 500, p90: 900 });
  assert.deepEqual(spread([t(null), t(70)], 'stt'), { count: 1, median: 70, p90: 70 });
  assert.equal(spread([t(1)], 'firstAudio'), null);
});
test('settings survive broken values, and a local program must be on this computer', () => {
  const s = readSettings({ speed: 9, volume: 0.3, lang: 'de', consentAt: 'yes', local: 5 });
  assert.deepEqual([s.speed, s.volume, s.lang, s.consentAt, s.provider, s.hotkey], [1, 0.3, 'sr', null, 'server', 'Alt+V']);
  assert.equal(readSettings(null).consentAt, null, 'the microphone is off until the player agrees');
  assert.ok(loopbackUrl('http://127.0.0.1:8080/v1/audio/transcriptions') && loopbackUrl('http://localhost:1/') && loopbackUrl('http://[::1]:1/'));
  for (const u of ['http://10.0.0.2/', 'https://example.com', 'http://127.0.0.1.example.com/', 'http://a:b@localhost/', 'file:///c:/x', 'x']) assert.equal(loopbackUrl(u), null, u);
});

// ------------------------------------------------------------------ answers from game data

const report = (events: object[]): VisionReport => ({ schema_version: 1, source: 'completed_recording', game: 'tft', module_version: '1', video: { container: 'mp4', codec: null, width: 1920, height: 1080, fps: 60, duration: 100, recorded_at: null }, calibration: { status: 'ok', confidence: 1, anchors_found: [] }, game_index: 0, games_found: 1, range: [0, 100], samples: 10, series: {}, boards: [], events, fields: { _coverage: { stage: 'real' } }, warnings: [] }) as unknown as VisionReport;
const event = (kind: string, confidence: number, o = {}) => ({ kind, t: 65, t_end: null, game_clock: null, stage: '3-2', before: 80, after: 71, confidence, evidence: [], ...o });
const src = (o: Partial<KnowledgeSource> = {}): KnowledgeSource => ({ patch: async () => patch, abilities: async () => null, saved: async () => [], tft: async () => ({ set: set19, rules, comps: library(set19, rules) }), recording: async () => 'none', ...o });
const say = async (q: string, game: 'lol' | 'tft' = 'lol', o: Partial<KnowledgeSource> = {}) => knowledge(q, src(o), game);
const en = (k: Awaited<ReturnType<typeof say>>) => [...(k?.lines ?? []), ...(k?.shown ?? [])].map((x) => x.en).join('\n');

test('items are compared with the numbers of the patch', async () => {
  const k = await say('Šta je bolje, Kraken ili BotRK?'), a = patch.items[6672]!, b = patch.items[3153]!;
  assert.equal(k?.topic, 'item_comparison');
  assert.match(en(k), new RegExp(`Kraken Slayer costs ${a.total} gold`)); assert.match(en(k), new RegExp(`Blade of The Ruined King costs ${b.total} gold`));
  assert.match(en(k), /depends on your champion/);
  assert.ok(k!.facts.every((f) => f.matchId === null) && k!.facts.length <= 24);
});
test('runes, abilities, TFT rules and boards come from their own data', async () => {
  assert.match(en(await say('Compare Conqueror and Lethal Tempo')), /only one keystone/);
  const cd = patch.kits.Nocturne!.spells[patch.kits.Nocturne!.slots.R.spell!]!.cd.slice(1, 4).join(', ');
  assert.match(en(await say("What is the cooldown of Nocturne's ultimate?")), new RegExp(`Paranoia: cooldown ${cd} seconds`));
  assert.match(en(await say('Objasni mi pasivnu sposobnost Nocturna')), /Umbra Blades/);
  assert.match(en(await say('How does interest work?', 'tft')), new RegExp(`up to ${rules.maxInterest}`));
  assert.match(en(await say('Kolike su šanse na nivou 7?', 'tft')), new RegExp(`${rules.odds.value[7]![2]}% a 3-cost`));
  assert.match(en(await say('Which comp is the best?', 'tft')), /no win rates/);
  assert.match(en(await say(`Tell me about the ${set19.data.traits[3]!.name} composition`, 'tft')), new RegExp(set19.data.traits[3]!.name));
});
test('what the app does not have is said, not made up', async () => {
  const ahri = await say('Explain the abilities of Ahri');
  assert.match(en(ahri), /could not be loaded/);
  assert.equal((await say('What is the cooldown of Ahri Q?'))?.status, 'not_enough_data');
  assert.equal((await say('What did the simulation say?'))?.status, 'not_enough_data');
  assert.equal((await say('What happened in my last recording?'))?.status, 'not_enough_data');
  assert.equal((await say('How does interest work?', 'tft', { tft: async () => null }))?.status, 'not_enough_data');
});
test('questions about own matches go to the coach, and short names are not found by accident', async () => {
  for (const q of ['Why did I lose my last three matches?', 'Which champion suits my playstyle?', 'What is my biggest weakness?', 'Da li vi mislite da napredujem?', 'Why did I die so much on Nocturne?']) assert.equal(await say(q), null, q);
  assert.equal(await say('How can I improve my economy?', 'tft'), null);
  const champs = Object.entries(patch.champions).map(([id, c]) => ({ id, name: c.name }));
  assert.deepEqual(namesIn('da li vi znate', champs), []);
  assert.deepEqual(namesIn('How does Vi Q work', champs).map((x) => x.id), ['Vi']);
  assert.deepEqual(namesIn('Nocturna protiv Volibeara', champs).map((x) => x.id), ['Nocturne', 'Volibear']);
});
test('saved simulations are compared only when they ran in the same fight', () => {
  const s = nocturneScenario(), other = { ...s, attacker: { ...s.attacker, items: s.attacker.items.slice(0, 2) } };
  const a = makeSaved('Four items', patch, s, evaluate(patch, s)), b = makeSaved('Two items', patch, other, evaluate(patch, other));
  assert.match(compareSaved([a, b]).lines.map((x) => x.en).join(' '), /Four items does \d+ more damage per second in this scenario/);
  const moved = { ...other, enemy: { ...other.enemy, level: other.enemy.level - 1 } }, c = makeSaved('Other enemy', patch, moved, evaluate(patch, moved));
  const t = compareSaved([a, c]).lines.map((x) => x.en).join(' ');
  assert.match(t, /do not say which build is better/); assert.doesNotMatch(t, /more damage per second/);
  assert.match(compareSaved([a]).lines.map((x) => x.en).join(' '), /only one saved simulation/);
});
test('a recording is described only by events the analysis is sure about', async () => {
  const k = await say('What happened in my last recording?', 'tft', { recording: async () => ({ name: 'game.mp4', report: report([event('health_loss', 0.9), event('health_loss', 0.3), event('level_up', 0.8, { before: 5, after: 6 })]) }) });
  assert.match(en(k), /lost rounds with a health loss: 1, level ups: 1/);
  assert.match(en(k), /3-2, video 1:05: health 80 → 71/);
});

// ------------------------------------------------------------------ history

test('voice history is deleted on its own; what was typed stays', async () => {
  const storage = memoryStorage(), store = new CoachStore(storage, new DataStore(storage), () => 1_800_000_000_000);
  const line = (by: 'player' | 'coach', text: string, voice: boolean) => ({ by, text, lines: [], facts: [], source: by === 'player' ? 'player' as const : 'rules' as const, status: 'ok' as const, confidence: null, topic: null, ...(voice ? { spoken: true as const } : {}) });
  const where = { game: 'lol' as const, playerId: 'p', matchId: null };
  const mixed = await store.say('me', { id: null, ...where, title: 'typed' }, [line('player', 'typed', false), line('coach', 'answer', false)]);
  await store.say('me', { id: mixed.id, ...where, title: 'typed' }, [line('player', 'said', true), line('coach', 'answer', true)]);
  await store.say('me', { id: null, ...where, title: 'only said' }, [line('player', 'only said', true), line('coach', 'answer', true)]);
  assert.equal(await store.removeSpoken('me'), 2);
  const left = (await store.read('me')).conversations;
  assert.deepEqual(left.map((c) => [c.title, c.messages.map((m) => m.text)]), [['typed', ['typed', 'answer']]]);
  assert.ok(!JSON.stringify(await storage.read('coach')).includes('said'));
});
test('the topic of a game-data answer reaches the server in its allowed form', async () => {
  const f = lolFacts({ playerId: 'p', now: 1, values: [] }), k = (await say('Kraken or BotRK?'))!;
  const r = { ...answerQuestion('x', f, { names: { champion: String, item: String, trait: String } }), intent: null, topic: k.topic, lines: k.lines, facts: k.facts };
  const p = packet('Kraken or BotRK?', r, f, 'en', null);
  assert.match(p.topic!, /^[a-z_]{2,40}$/); assert.ok(p.facts.length > 0 && p.facts.length <= 24);
});
