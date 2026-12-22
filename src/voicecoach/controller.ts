import { invoke } from '@tauri-apps/api/core';
import { useSyncExternalStore } from 'react';
import { CoachApiError, voiceAnswer, voiceSpeak, voiceTranscribe } from '../coach/api';
import type { Coach } from '../components/personalcoach/useCoach';
import { text, type Text } from '../intelligence/lol';
import { PROBLEMS, VoicePipeline, VoiceProblem, commandOf, knowledge, loopbackUrl, type AnswerHooks, type Clip, type VoiceState } from '../intelligence/voice';
import { isTauri } from '../lib/tauri';
import { goTo, type Where } from './actions';
import { play, record } from './devices';
import { localSpeak, localTranscribe, source } from './sources';
import { addTimes, checkAccess, codeOfApi, getAccess, getTalk, getVoiceCoach, setPanel, setTalk } from './store';

/** What the app gives the voice coach: the page it can move, and the player's coach once it is loaded. */
interface Host { game: 'lol' | 'tft'; navigate: Where['navigate']; playing: boolean }
let host: Host = { game: 'lol', navigate: () => undefined, playing: false };
export const hostOf = (): Host => host;
let coach: { ready: Coach | null; failed: boolean } = { ready: null, failed: false };
let waiting: (() => void)[] = [];
export function setHost(h: Host): void {
  host = h;
  // A match started: nothing of the coach goes on into it.
  if (h.playing) pipeline.clear();
}
export function setCoach(c: typeof coach): void { coach = c; if (c.ready || c.failed) { waiting.forEach((r) => r()); waiting = []; } }

/** The player's matches are read when the panel opens; a question waits for them, but not forever. */
async function coachReady(signal: AbortSignal): Promise<Coach | null> {
  if (!coach.ready && !coach.failed) {
    await new Promise<void>((done) => {
      const end = setTimeout(done, 15_000), go = () => { clearTimeout(end); done(); };
      waiting.push(go);
      signal.addEventListener('abort', go, { once: true });
    });
  }
  return coach.ready;
}

const NO_GAME = text('I do not play for you, and nothing in the game or its client is clicked or typed for you. I can explain, look into your finished matches and open pages of RiftSense.', 'Ne igram umjesto tebe i ništa u igri ni u klijentu ne klikćem i ne kucam. Mogu da objašnjavam, gledam tvoje završene mečeve i otvaram stranice RiftSense-a.');
const NO_LIVE = text('I do not give instructions during a match. Ask me about it when the match is over.', 'Ne dajem uputstva tokom meča. Pitaj me kad se meč završi.');
const NOTHING = text('There is nothing to repeat yet.', 'Još nema šta da se ponovi.');
const NO_MATCHES = text('There are no saved matches yet, so I cannot answer that. Questions about champions, items, runes, TFT rules and your saved simulations work without them.', 'Još nema sačuvanih mečeva, pa na to ne mogu da odgovorim. Pitanja o šampionima, itemima, runama, TFT pravilima i sačuvanim simulacijama rade i bez njih.');

let last: string[] = [];
let byMic = false;
async function answer(question: string, h: AnswerHooks): Promise<void> {
  const lang = getVoiceCoach().lang, start = performance.now(), found = () => h.onContext(performance.now() - start), mic = byMic;
  const say = (l: Text[], quiet = false) => l.forEach((x) => h.onText(x[lang], quiet));
  const cmd = commandOf(question);
  if (cmd.kind === 'stop') return;
  if (cmd.kind === 'repeat') { if (last.length) last.forEach((x) => h.onText(x)); else say([NOTHING]); return; }
  const said: string[] = [], hooks = (p: string, quiet?: boolean) => { if (!quiet) said.push(p); h.onText(p, quiet); };
  const keep = () => { if (said.length) last = said; };
  if (cmd.kind === 'refuse') { found(); say([cmd.why === 'control' ? NO_GAME : NO_LIVE]); return; }
  if (cmd.kind === 'open') {
    // Only these pages need the player's matches.
    const c = cmd.to === 'jungle_analysis' || cmd.to === 'last_death' ? await coachReady(h.signal) : coach.ready;
    if (h.signal.aborted) return;
    const lines = await goTo(cmd.to, { ...host, coach: c });
    found(); say(lines);
    return;
  }
  const known = await knowledge(question, source, host.game);
  if (h.signal.aborted) return;
  const c = await coachReady(h.signal);
  if (h.signal.aborted) return;
  if (!c?.facts) {
    found();
    if (known) { known.lines.forEach((x) => hooks(x[lang])); say(known.shown, true); } else say([coach.failed ? PROBLEMS.failed! : NO_MATCHES]);
    keep();
    return;
  }
  const t = getTalk(), same = t?.game === c.game ? t : null, allowed = (await checkAccess()).state === 'ok';
  const id = await c.ask(question, {
    conversationId: same?.conversationId ?? null, matchId: same?.matchId ?? null, known,
    spoken: { signal: h.signal, lang, mic, onContext: found, onText: hooks, write: (p, signal, on) => allowed ? voiceAnswer(p, signal, on) : Promise.reject(new CoachApiError(403, 'subscription_required')) },
  });
  keep();
  if (id) setTalk({ game: c.game, conversationId: id, matchId: same?.matchId ?? null });
  else if (!h.signal.aborted && !said.length) throw new VoiceProblem('failed');
}

async function need(): Promise<void> {
  const a = await checkAccess();
  if (a.state !== 'ok') throw new VoiceProblem(a.code && a.code in PROBLEMS ? a.code : 'offline');
}
const problem = (e: unknown, signal: AbortSignal, other: string): VoiceProblem | unknown => {
  if (signal.aborted) return e;
  const code = e instanceof VoiceProblem ? e.code : e instanceof CoachApiError ? codeOfApi(e) : typeof e === 'string' ? e : other;
  return new VoiceProblem(code in PROBLEMS || code === 'limit_output_seconds' ? code : other);
};
async function hear(clip: Clip, signal: AbortSignal): Promise<string> {
  // The package is checked before the recording leaves this computer.
  await need();
  if (signal.aborted) return '';
  const s = getVoiceCoach();
  try {
    if (s.provider === 'server') return await voiceTranscribe(clip.wav, s.lang, signal);
    const url = loopbackUrl(s.local.sttUrl);
    if (!url || !isTauri()) throw new VoiceProblem('local_url');
    return await localTranscribe(clip.wav, url, s.local.sttModel, s.lang);
  } catch (e) { throw problem(e, signal, 'stt_failed'); }
}

/** Sound of sentences said in this session: the same explanation is not made and counted twice. */
const sounds = new Map<string, ArrayBuffer>();
async function make(piece: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const s = getVoiceCoach(), local = s.provider === 'local' ? loopbackUrl(s.local.ttsUrl) : null;
  const key = JSON.stringify([local, s.local.ttsVoice, s.lang, s.voice[s.lang], piece]), had = sounds.get(key);
  if (had) { sounds.delete(key); sounds.set(key, had); return had; }
  await need();
  try {
    // Without an address for speech the local setup is written answers only; nothing goes to the server instead.
    if (s.provider === 'local' && (!local || !isTauri())) throw new VoiceProblem('local_url');
    const sound = local ? await localSpeak(piece, local, s.local.ttsModel, s.local.ttsVoice) : await voiceSpeak(piece, s.lang, s.voice[s.lang], signal);
    sounds.set(key, sound);
    if (sounds.size > 80) sounds.delete(sounds.keys().next().value!);
    return sound;
  } catch (e) { throw problem(e, signal, 'failed'); }
}

export const pipeline = new VoicePipeline({
  record: (o) => record(getVoiceCoach().micId, o),
  hear, answer, make,
  play: (sound, signal, onStart) => { const s = getVoiceCoach(); return play(sound, { volume: s.volume, speed: s.speed, outputId: s.outputId }, signal, onStart); },
  options: () => {
    const s = getVoiceCoach(), a = getAccess(), refused = a.state === 'no' && Date.now() - a.at < 10_000 && a.code !== 'offline' ? a.code : null;
    return { spoken: s.spoken && s.volume > 0, maxMs: (a.status?.max_clip_seconds ?? 30) * 1000 - 500, blocked: host.playing ? 'match_running' : s.consentAt === null ? 'no_consent' : refused && refused in PROBLEMS ? refused : null };
  },
  onTurn: addTimes,
});
export const useVoice = (): VoiceState => useSyncExternalStore(pipeline.subscribe, pipeline.get, pipeline.get);

/** Push to talk from the shortcut and the buttons. The panel shows at once what is going on. */
export function press(): void {
  if (host.playing) return;
  byMic = true;
  setPanel(true);
  void checkAccess();
  void pipeline.press();
}
export const release = (): void => { void pipeline.release(); };
export function ask(question: string): void { byMic = false; setPanel(true); void pipeline.type(question); }
export function closePanel(): void { pipeline.clear(); setPanel(false); }
/** Forgets everything of this session that came from the microphone. */
export function forget(): void { pipeline.clear(); last = []; sounds.clear(); }

/** Voice that starts by key. Errors: "invalid", "reserved", "taken". */
export const bindHotkey = (accelerator: string | null): Promise<void> => (isTauri() ? invoke<void>('voice_set_hotkey', { accelerator }) : Promise.resolve());
