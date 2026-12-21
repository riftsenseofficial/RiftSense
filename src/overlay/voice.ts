import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { dynamicBuild, gamePlanFor, macroSnapshotOf, planSourceFor, type DynamicPick } from '../engine/dynamicBuild';
import { calcPhrase, inFight, skillCallDue, talkAllowed } from '../engine/coach/talk';
export { calcPhrase, inFight, skillCallDue, talkAllowed, TALK_GAP_S } from '../engine/coach/talk';
import { planPhrase } from '../engine/coach/gamePlan';
import { goldLine, macroCall, macroLines, newMacroState, type MacroState } from '../engine/coach/macro';
import { dangerLine, nameMatcher, sellFor, sellPhrase, splitForVoice, winConditionLine, type OwnedItem } from '../engine/coach/coachLines';
import { computeTeamBalance } from '../engine/draftEngine';
import { invoke } from '@tauri-apps/api/core';
import { COACH_API_URL, apiFetch } from '../coach/config';
import { skillPlan } from '../engine/championGuide';
import { useChampionAbilities } from '../hooks/useChampionAbilities';
import { useDDragon } from '../hooks/useDDragon';
import { useLiveGame } from '../hooks/useLiveGame';
import { findLiveChampion } from '../lib/liveChampion';
import { isTauri } from '../lib/tauri';
import type { LiveGame, ObjectiveKind } from '../types/live';
import { loadCurrentBuild } from './buildStore';
import { DEFAULT_MAX, adviseSkills, type MaxRanks, type Ranks, type SkillKey } from './skillOrder';

/**
 * Voice Alerts (v2.2.0, natural voices since v2.3.1): each line is spoken by a Microsoft Edge neural
 * voice from the RiftSense server (POST /api/v1/tts, free, no login: hr-HR-SreckoNeural for SR,
 * en-US-AndrewNeural for EN). Only the alert text is sent, as plain text. Since v2.3.3 the Windows
 * voices are never used: when the server can't deliver, the line is skipped and the Voice settings
 * say why.
 *
 * Riot-safe by design, it only speaks about:
 *  - Dragon / Elder / Baron spawning in 30 s: the game's own objective timers (Live Client API);
 *  - an urgent change of YOUR next item (Live Dynamic Build: enemy healing, armor, magic damage...);
 *  - YOUR unspent skill point ("Pojačaj Q"), the same advice as the HUD Skill Level-Up highlight.
 * v2.8.2: nothing is said before the match clock runs (loading screen), skill points only when
 * forgotten, item calls only with a cause in this game, the gold to buy it and a stable pick.
 * v2.9.0: the game plan once at 0:20 (core items + the main "if they ..." swap), the defensive
 * item when YOU are being hit hard (your HP drops / deaths), and map calls from who is dead and the
 * objective state (engine/coach/macro.ts), each with its own cooldown.
 * v2.9.1 (no more "random" talk): every line has a cause from THIS game and the plan, and the
 * coach keeps quiet in between (TALK_GAP_S between any two lines except objective timers):
 *  - the plan uses your Live Draft build only when it is for the champion you play (else the meta
 *    build of that champion, never the last game's build);
 *  - item calls say the number behind them ("Malphite ima oko 210 oklopa: 31% više štete");
 *  - skill points only when really forgotten (R 10 s, others 30 s) and never while you are losing HP;
 *  - map calls only with HP to act on them.
 * v2.10.0 (Riot policy, phase 0): map lines are facts only ("2 protivnika mrtva još 25 sekundi.
 * Baron je gore."), never orders like "take Baron" / "push your lane" / "go back"; the split-push
 * call is removed. Riot forbids notifications that dictate an action from the game state.
 * Never enemy summoner spell / ultimate cooldowns, never enemy power spikes, never anything that
 * plays the game for you.
 */

export type VoiceLang = 'en' | 'sr';

export interface VoiceSettings {
  enabled: boolean;
  lang: VoiceLang;
  /** 0 - 1 */
  volume: number;
  objectives: boolean;
  items: boolean;
  /** "Pojačaj Q / W / E / R" when you have an unspent skill point. */
  skills: boolean;
}

const KEY = 'riftsense:voiceAlerts';
const DEFAULTS: VoiceSettings = { enabled: true, lang: 'sr', volume: 0.8, objectives: true, items: true, skills: true };

function load(): VoiceSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<VoiceSettings>;
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULTS.enabled,
      lang: p.lang === 'en' ? 'en' : 'sr',
      volume: typeof p.volume === 'number' && Number.isFinite(p.volume) ? Math.min(1, Math.max(0, p.volume)) : DEFAULTS.volume,
      objectives: typeof p.objectives === 'boolean' ? p.objectives : DEFAULTS.objectives,
      items: typeof p.items === 'boolean' ? p.items : DEFAULTS.items,
      skills: typeof p.skills === 'boolean' ? p.skills : DEFAULTS.skills,
    };
  } catch {
    return DEFAULTS;
  }
}

let current = load();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setVoiceSettings(patch: Partial<VoiceSettings>): void {
  current = { ...current, ...patch, volume: Math.min(1, Math.max(0, patch.volume ?? current.volume)) };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage unavailable */
  }
  emit();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      current = load();
      emit();
    }
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useVoiceSettings = (): VoiceSettings => useSyncExternalStore(subscribe, () => current, () => current);
export const getVoiceSettings = (): VoiceSettings => current;

// ------------------------------------------------------------------ speech

/**
 * Since v2.3.3 every line is spoken ONLY by the Microsoft neural voice (Srećko for SR, Andrew for
 * EN): never the Windows SpeechSynthesis voice. In the desktop app the MP3 is fetched by Rust
 * (`fetch_tts_audio`, 25 s timeout), so the WebView's CORS / CSP never block it; in a plain browser
 * (npm run dev) it is a normal fetch. Plain text only: names and "Pojačaj Q" go to the voice as written.
 */
export const neuralVoiceName = (lang: VoiceLang) => (lang === 'sr' ? 'Srećko Neural (HD)' : 'Andrew Neural (HD)');

export type VoiceStatus =
  | { state: 'idle' }
  | { state: 'loading'; message: string }
  | { state: 'ok'; lang: VoiceLang }
  | { state: 'error'; message: string };

let status: VoiceStatus = { state: 'idle' };
const statusListeners = new Set<() => void>();
function setStatus(next: VoiceStatus): void {
  status = next;
  statusListeners.forEach((l) => l());
}
const subscribeStatus = (l: () => void) => {
  statusListeners.add(l);
  return () => statusListeners.delete(l);
};
/** Last result of the neural voice: what the Voice settings show ("Glas: Srećko Neural (HD)" or the error). */
export const useVoiceStatus = (): VoiceStatus => useSyncExternalStore(subscribeStatus, () => status, () => status);

/** Error codes from Rust `fetch_tts_audio` (and the browser path), as a sentence for the settings. */
export function voiceErrorMessage(code: string): string {
  if (code === 'timeout') return 'Server se budi (besplatni Render server treba ~30 s posle pauze). Pokušaj ponovo za pola minuta.';
  if (code === 'offline') return 'Nema veze sa RiftSense serverom. Proveri internet konekciju.';
  if (code === 'empty') return 'Server nije poslao zvuk. Pokušaj ponovo.';
  if (code === 'play') return 'Zvuk je stigao, ali ga Windows nije pustio (proveri izlazni uređaj i jačinu).';
  const http = /^http_(\d+)$/.exec(code);
  if (http) {
    const n = Number(http[1]);
    if (n === 404) return 'Server još nema glasovni servis (čeka se novo puštanje servera na Render). Greška 404.';
    if (n === 429) return 'Previše novih rečenica za kratko vreme. Pokušaj ponovo za minut. Greška 429.';
    if (n === 503) return 'Microsoftov glasovni servis trenutno ne odgovara. Pokušaj ponovo kasnije. Greška 503.';
    if (n === 502 || n === 504) return `Server se budi ili je preopterećen (Render). Pokušaj ponovo za pola minuta. Greška ${n}.`;
    return `Server je vratio grešku ${n}.`;
  }
  return `Glas nije dostupan (${code}).`;
}

class TtsError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

/** Speech rate sent to the server, in percent. */
const TTS_RATE = 5;
/** An in-game alert must not wait long; the request keeps running and its MP3 is kept for next time. */
const ALERT_WAIT_MS = 12_000;
/**
 * v2.10.0 (no delay): how late a line may still be spoken, counted from the moment it was decided
 * (queue + server). A fact said 10 s late is wrong ("2 enemies dead" when they are back), so a
 * line that is not ready in time is dropped, not played late. Lines that are known ahead (objective
 * timers, skill keys, map facts, the next item) are fetched before they are needed and play at once.
 */
export const LIVE_MAX_DELAY_MS = 3_000;
const ITEM_MAX_DELAY_MS = 5_000;
const PLAN_MAX_DELAY_MS = 15_000;
/** Lines without digits are the same every game: kept on disk (Cache Storage) between app starts. */
const DISK_CACHE = 'riftsense-voice-v1';
const diskKey = (key: string) => `https://voice.riftsense.local/${encodeURIComponent(key)}`;
const persistable = (text: string) => !/\d/.test(text);

async function diskGet(key: string): Promise<Blob | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const r = await (await caches.open(DISK_CACHE)).match(diskKey(key));
    return r ? await r.blob() : null;
  } catch {
    return null;
  }
}

function diskPut(key: string, blob: Blob): void {
  if (typeof caches === 'undefined') return;
  void caches
    .open(DISK_CACHE)
    .then((c) => c.put(diskKey(key), new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } })))
    .catch(() => undefined);
}
/** Test Voice waits for the full Rust timeout (25 s) plus the trip back. */
const TEST_WAIT_MS = 28_000;
const AUDIO_CACHE_MAX = 60;
/** `${lang}|${text}` -> object URL of the MP3, oldest first. */
const audioCache = new Map<string, string>();
/** Requests on their way: the same line asked twice shares one request. */
const inflight = new Map<string, Promise<string>>();

function remember(key: string, url: string): void {
  audioCache.set(key, url);
  while (audioCache.size > AUDIO_CACHE_MAX) {
    const [oldKey, oldUrl] = audioCache.entries().next().value as [string, string];
    audioCache.delete(oldKey);
    URL.revokeObjectURL(oldUrl);
  }
}

/** MP3 bytes of one line: Rust in the desktop app, fetch() in a browser. Throws TtsError. */
async function requestAudio(text: string, lang: VoiceLang): Promise<Blob> {
  if (isTauri()) {
    let data: ArrayBuffer | number[];
    try {
      data = await invoke<ArrayBuffer | number[]>('fetch_tts_audio', { text, lang, rate: TTS_RATE, api: COACH_API_URL });
    } catch (e) {
      throw new TtsError(String(e ?? 'offline'));
    }
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data);
    if (!bytes.length) throw new TtsError('empty');
    return new Blob([bytes], { type: 'audio/mpeg' });
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    let r: Response;
    try {
      r = await apiFetch('/api/v1/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, lang, rate: TTS_RATE }),
        signal: ctrl.signal,
      });
    } catch {
      throw new TtsError(ctrl.signal.aborted ? 'timeout' : 'offline');
    }
    if (!r.ok) throw new TtsError(`http_${r.status}`);
    const blob = await r.blob();
    if (!blob.size) throw new TtsError('empty');
    return blob;
  } finally {
    clearTimeout(timer);
  }
}

/** Object URL of one line's MP3 (cached). Throws TtsError ('timeout' when `waitMs` passes first). */
async function fetchSpeech(text: string, lang: VoiceLang, waitMs: number): Promise<string> {
  const key = `${lang}|${text}`;
  const hit = audioCache.get(key);
  if (hit) {
    audioCache.delete(key);
    audioCache.set(key, hit);
    return hit;
  }
  let p = inflight.get(key);
  if (!p) {
    const keep = persistable(text);
    p = (keep ? diskGet(key) : Promise.resolve(null))
      .then(async (stored) => {
        if (stored) return stored;
        const blob = await requestAudio(text, lang);
        if (keep) diskPut(key, blob);
        return blob;
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        remember(key, url);
        return url;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TtsError('timeout')), waitMs);
  });
  try {
    return await Promise.race([p, wait]);
  } finally {
    clearTimeout(timer);
  }
}

/** Plays one MP3 to the end; false when it can't be played. */
function playAudio(url: string, volume: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      resolve(ok);
    };
    // A stuck player must not block the alerts after it.
    const guard = setTimeout(() => finish(true), 30_000);
    try {
      const a = new Audio(url);
      a.volume = Math.min(1, Math.max(0, volume));
      a.onended = () => finish(true);
      a.onerror = () => finish(false);
      a.play().catch(() => finish(false));
    } catch {
      finish(false);
    }
  });
}

const codeOf = (e: unknown) => (e instanceof TtsError ? e.code : 'offline');

/** v2.11.0: English names (items, champions, objectives) the Serbian voice must not read. */
const voiceNames = new Set<string>(['Elder Dragon', 'Voidgrubs', 'Rift Herald']);
let nameRe: RegExp | null = nameMatcher(voiceNames);
export function addVoiceNames(names: Iterable<string>): void {
  const before = voiceNames.size;
  for (const n of names) if (n) voiceNames.add(n);
  if (voiceNames.size !== before) nameRe = nameMatcher(voiceNames);
}

/** Alerts play one after another, never on top of each other. */
let chain: Promise<void> = Promise.resolve();

/**
 * Speak with the neural voice (queued after anything already speaking). When the server can't
 * deliver in time the line is skipped (no robotic Windows voice) and the reason is shown in the
 * Voice settings. Returns false only when audio can't play in this window at all.
 */
export function speak(text: string, s: VoiceSettings = current, maxDelayMs = LIVE_MAX_DELAY_MS): boolean {
  if (!text || typeof Audio === 'undefined') return false;
  const decidedAt = Date.now();
  // v2.11.0: item / champion names are spoken by the English voice (correct pronunciation).
  const parts = splitForVoice(text, s.lang, nameRe);
  // Starts the download now, not when the line before it has finished playing.
  for (const part of parts) fetchSpeech(part.text, part.lang, ALERT_WAIT_MS).catch(() => undefined);
  chain = chain
    .then(async () => {
      // v2.10.0: too late to be true any more (queue or slow server): drop it, never play it late.
      const left = Math.min(ALERT_WAIT_MS, maxDelayMs - (Date.now() - decidedAt));
      if (left <= 100) return;
      try {
        const urls = await Promise.all(parts.map((part) => fetchSpeech(part.text, part.lang, left)));
        for (const url of urls) if (!(await playAudio(url, s.volume))) throw new TtsError('play');
        setStatus({ state: 'ok', lang: s.lang });
      } catch (e) {
        // A line dropped for being late is not a voice error (its audio is still cached for next time).
        if (codeOf(e) !== 'timeout' || maxDelayMs >= ALERT_WAIT_MS) setStatus({ state: 'error', message: voiceErrorMessage(codeOf(e)) });
      }
    })
    .catch(() => undefined);
  return true;
}

/**
 * Test Voice: waits for a sleeping server (one retry after a timeout, ~55 s at most) and reports
 * every step in the Voice settings. Resolves to null when it was spoken, else the error message.
 */
export async function testVoice(s: VoiceSettings = current): Promise<string | null> {
  if (typeof Audio === 'undefined') {
    const message = 'Ovaj prozor ne može da pusti zvuk.';
    setStatus({ state: 'error', message });
    return message;
  }
  const text = testPhrase(s.lang);
  setStatus({ state: 'loading', message: `Povezujem se sa glasom ${neuralVoiceName(s.lang)}...` });
  let result: string | null = null;
  const run = chain.then(async () => {
    try {
      let url: string;
      try {
        url = await fetchSpeech(text, s.lang, TEST_WAIT_MS);
      } catch (e) {
        if (codeOf(e) !== 'timeout' && !/^http_50[24]$/.test(codeOf(e))) throw e;
        setStatus({ state: 'loading', message: 'Server se budi (besplatni Render server, ~30 s). Sačekaj još malo...' });
        url = await fetchSpeech(text, s.lang, TEST_WAIT_MS);
      }
      if (!(await playAudio(url, s.volume))) throw new TtsError('play');
      setStatus({ state: 'ok', lang: s.lang });
    } catch (e) {
      result = voiceErrorMessage(codeOf(e));
      setStatus({ state: 'error', message: result });
    }
  });
  chain = run.catch(() => undefined);
  await run.catch(() => undefined);
  return result;
}

/** Fetch lines ahead of time (not played), so the first call in a game is instant. */
export function prefetchSpeech(lines: string[], lang: VoiceLang): void {
  if (typeof Audio === 'undefined') return;
  void (async () => {
    // One at a time; the first line gets a second try, which wakes a sleeping server (~30 s).
    const parts = lines.flatMap((line) => splitForVoice(line, lang, nameRe));
    for (const [i, part] of parts.entries()) {
      try {
        await fetchSpeech(part.text, part.lang, TEST_WAIT_MS).catch((e) => {
          if (i === 0 && codeOf(e) === 'timeout') return fetchSpeech(part.text, part.lang, TEST_WAIT_MS);
          throw e;
        });
      } catch {
        return;
      }
    }
  })();
}

// ------------------------------------------------------------------ phrases

/** Objective names stay in English in both languages. */
export const objectivePhrase = (lang: VoiceLang, kind: ObjectiveKind) =>
  lang === 'sr' ? `${kind} se pojavljuje za 30 sekundi.` : `${kind} spawns in 30 seconds.`;

type CounterKind = Exclude<DynamicPick['kind'], 'core' | 'boots'>;
const WHY: Record<VoiceLang, Record<CounterKind, string>> = {
  en: {
    antiHeal: 'the enemies heal a lot',
    antiShield: 'the enemies have big shields',
    antiCrit: 'an enemy carry builds critical strike',
    vsAd: 'their damage is mostly physical',
    vsAp: 'their magic damage is a threat',
    armorPen: 'the enemies are stacking armor',
    magicPen: 'the enemies are stacking magic resist',
    survive: 'you are taking too much damage',
  },
  sr: {
    antiHeal: 'protivnici se mnogo leče',
    antiShield: 'protivnici imaju jake štitove',
    antiCrit: 'protivnički carry gradi kritične udarce',
    vsAd: 'njihova šteta je uglavnom fizička',
    vsAp: 'njihova magijska šteta je opasna',
    armorPen: 'protivnici skupljaju oklop',
    magicPen: 'protivnici skupljaju magijski otpor',
    survive: 'primaš previše štete',
  },
};

export const isCounterPick = (p: DynamicPick | undefined): p is DynamicPick & { kind: CounterKind } => Boolean(p && p.kind !== 'core' && p.kind !== 'boots');

/** Item names stay in English (Data Dragon en_US). v2.8.2: names the enemies the item answers. */
export function itemPhrase(lang: VoiceLang, p: DynamicPick & { kind: CounterKind }): string {
  const who = (p.who ?? []).slice(0, 2);
  const names = who.length ? (lang === 'sr' ? ` (${who.join(' i ')})` : ` (${who.join(' and ')})`) : '';
  const num = calcPhrase(lang, p.calc);
  // v2.9.0: the defensive item when YOU are being hit hard names who is killing you.
  if (p.kind === 'survive')
    return lang === 'sr' ? `Prvo kupi ${p.name}, ${WHY.sr.survive}${names}.${num}` : `Buy ${p.name} first, ${WHY.en.survive}${names}.${num}`;
  return lang === 'sr'
    ? `Sledeći item: ${p.name}, ${WHY.sr[p.kind]}${names}.${num}`
    : `Next item: ${p.name}, ${WHY.en[p.kind]}${names}.${num}`;
}

/** Skill level-up: "Pojačaj Q" / "Level up Q", the letter stays a letter. */
export const skillPhrase = (lang: VoiceLang, key: SkillKey) => (lang === 'sr' ? `Pojačaj ${key}.` : `Level up ${key}.`);

export const testPhrase = (lang: VoiceLang) =>
  lang === 'sr'
    ? 'RiftSense glasovna obaveštenja su uključena. Baron se pojavljuje za 30 sekundi. Pojačaj Q.'
    : 'RiftSense voice alerts are on. Baron spawns in 30 seconds. Level up Q.';

// ------------------------------------------------------------------ live hook

const SPOKEN_OBJECTIVES: ObjectiveKind[] = ['Dragon', 'Elder Dragon', 'Baron'];

/**
 * v2.8.2: the match is really running, not the loading screen. During loading the Live Client
 * already answers with the champions, level 1 and an unspent skill point, but its clock stands at
 * 0 and there is no GameStart event yet.
 */
export function gameStarted(game: LiveGame | null | undefined): boolean {
  if (!game || game.gameMode === 'TFT' || !game.active) return false;
  if (game.gameTime < 3) return false;
  return Boolean(game.events?.some((e) => e.name === 'GameStart')) || game.gameTime >= 15;
}

/**
 * Item calls (v2.8.2): not "random" any more. A call needs all of:
 *  - a counter pick from the Live Dynamic Build with a real cause in THIS game (priority >= 70:
 *    enemy healing / shields / crit stacked, a fed carry, armor or MR stacking), never the generic
 *    "their team is mostly AD" guess from champion profiles;
 *  - the same pick on top for ITEM_STABLE_S of game time (no flip-flop as KDA changes);
 *  - gold to act on it now: the item, or at least ITEM_GOLD_STEP for a big component of it;
 *  - not said before in this game, and ITEM_GAP_S since the last item call.
 */
const ITEM_MIN_TIME_S = 180;
const ITEM_GAP_S = 150;
const ITEM_STABLE_S = 20;
const ITEM_MIN_PRIORITY = 70;
const ITEM_GOLD_STEP = 1100;

export interface ItemCallState {
  /** Item on top and the game time it got there. */
  topId: number;
  topSince: number;
  lastAt: number;
  said: Set<number>;
}

export const newItemCallState = (): ItemCallState => ({ topId: 0, topSince: 0, lastAt: -Infinity, said: new Set() });

/** Pure: the pick to speak now (and updates `st`), or null. */
export function itemCallDue(
  st: ItemCallState,
  top: DynamicPick | undefined,
  gameTime: number,
  gold: number,
): (DynamicPick & { kind: CounterKind }) | null {
  if (!isCounterPick(top) || top.priority < ITEM_MIN_PRIORITY) {
    st.topId = 0;
    return null;
  }
  if (top.itemId !== st.topId) {
    st.topId = top.itemId;
    st.topSince = gameTime;
  }
  if (gameTime < ITEM_MIN_TIME_S || gameTime - st.topSince < ITEM_STABLE_S) return null;
  if (gameTime - st.lastAt < ITEM_GAP_S || st.said.has(top.itemId)) return null;
  if (gold < Math.min(top.cost, ITEM_GOLD_STEP)) return null;
  st.said.add(top.itemId);
  st.lastAt = gameTime;
  return top;
}

/** v2.9.0: the plan line comes after the first minion wave talk, once. */
const PLAN_CALL_AT_S = 20;

/** Pure: which objectives cross the "30 s to spawn" line in this sample. */
export function objectivesDue(game: LiveGame): { key: string; kind: ObjectiveKind }[] {
  const out: { key: string; kind: ObjectiveKind }[] = [];
  for (const o of game.objectives) {
    if (!SPOKEN_OBJECTIVES.includes(o.kind) || o.spawnAt === null || o.status === 'up' || o.status === 'expired') continue;
    const until = o.spawnAt - game.gameTime;
    if (until <= 31 && until > 24) out.push({ key: `${o.kind}@${Math.round(o.spawnAt)}`, kind: o.kind });
  }
  return out;
}

/**
 * Runs in the main window for the whole game (the Live Client feed reaches every window): speaks
 * the 30 s objective warnings, urgent item changes and unspent skill points according to the
 * Voice Alerts settings.
 */
export function useVoiceAlerts(): void {
  const { game } = useLiveGame();
  const s = useVoiceSettings();
  const dd = useDDragon();
  const said = useRef<Set<string>>(new Set());
  const items = useRef<ItemCallState>(newItemCallState());
  const macro = useRef<MacroState>(newMacroState());
  const skillPending = useRef<{ level: number; since: number }>({ level: 0, since: 0 });
  const lastTime = useRef(0);
  const lastTalk = useRef(-Infinity);
  const hpSamples = useRef<{ t: number; hp: number }[]>([]);
  const build = useMemo(() => loadCurrentBuild(), [game?.active?.championName]); // eslint-disable-line react-hooks/exhaustive-deps
  const champ = useMemo(
    () => (game?.active ? findLiveChampion(dd.allChampions(), game.active) : undefined),
    [dd, game?.active?.championName, game?.active?.championId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const abilities = useChampionAbilities(champ?.id);
  const prefetched = useRef<string>('');
  /** v2.10.0: dynamic lines (next item, plan, gold) already fetched ahead in this game. */
  const ahead = useRef<Set<string>>(new Set());
  /** v2.11.0: "you have the gold for X" said once per item; low-HP danger fact at most once a minute. */
  const goldSaid = useRef<Set<number>>(new Set());
  const lastDanger = useRef(-Infinity);
  const fetchAhead = (line: string | null | undefined, lang: VoiceLang) => {
    if (!line || ahead.current.has(line)) return;
    ahead.current.add(line);
    prefetchSpeech([line], lang);
  };

  // A game is running: fetch the usual lines now, so the first call is instant (and a sleeping
  // server wakes up long before Dragon spawns).
  // (Loading screen included: nothing is spoken there, but the lines are ready when the match starts.)
  const inGame = Boolean(game?.active) && game?.gameMode !== 'TFT';
  useEffect(() => {
    if (!inGame || !s.enabled || prefetched.current === s.lang) return;
    prefetched.current = s.lang;
    const lines = [
      ...(s.objectives ? SPOKEN_OBJECTIVES.map((k) => objectivePhrase(s.lang, k)) : []),
      ...(s.skills ? (['Q', 'W', 'E', 'R'] as SkillKey[]).map((k) => skillPhrase(s.lang, k)) : []),
      // v2.10.0: every map fact is known ahead, so it plays the second it becomes true.
      ...(s.objectives ? macroLines(s.lang) : []),
    ];
    prefetchSpeech(lines, s.lang);
  }, [inGame, s.enabled, s.lang, s.objectives, s.skills]);

  // v2.11.0: champion names in Serbian lines are spoken by the English voice; fetch this game's 10 ahead.
  const roster = game?.players.map((p) => p.championName).join('|') ?? '';
  useEffect(() => {
    if (!dd.ready) return;
    addVoiceNames(dd.allChampions().map((c) => c.name));
    if (inGame && s.enabled && s.lang === 'sr' && roster) prefetchSpeech(roster.split('|'), 'sr');
  }, [dd.ready, dd.version, inGame, s.enabled, s.lang, roster]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!game) return;
    // A new game (clock went back): forget what was said.
    if (game.gameTime + 5 < lastTime.current) {
      said.current.clear();
      ahead.current.clear();
      goldSaid.current.clear();
      lastDanger.current = -Infinity;
      items.current = newItemCallState();
      macro.current = newMacroState();
      skillPending.current = { level: 0, since: 0 };
      lastTalk.current = -Infinity;
      hpSamples.current = [];
    }
    lastTime.current = game.gameTime;
    // v2.9.1: start fetching the meta build during the loading screen (when no Live Draft build fits).
    if (dd.ready && game.active) planSourceFor(game, dd, build);
    // v2.8.2: silent in the loading screen and until the match clock really runs.
    if (!s.enabled || !gameStarted(game)) return;

    const hpNow = game.active?.currentHealth;
    if (hpNow !== undefined) {
      const last = hpSamples.current[hpSamples.current.length - 1];
      if (!last || last.t < game.gameTime) hpSamples.current.push({ t: game.gameTime, hp: hpNow });
      while (hpSamples.current.length && hpSamples.current[0].t < game.gameTime - 6) hpSamples.current.shift();
    }
    const fighting = inFight(hpSamples.current, game.active?.maxHealth, game.gameTime);
    /** Every line except objective timers goes through the talk budget. */
    const say = (line: string, maxDelayMs = LIVE_MAX_DELAY_MS): boolean => {
      if (!talkAllowed(lastTalk.current, game.gameTime)) return false;
      lastTalk.current = game.gameTime;
      speak(line, s, maxDelayMs);
      return true;
    };

    // Unspent skill point: the same planner as the HUD Skill Level-Up highlight, once per level,
    // and only when it was forgotten (not the second you level up).
    const me = game.active;
    const meDead = game.players.find((p) => p.isActive)?.isDead ?? false;
    if (s.skills && me && champ && !meDead) {
      const plan = skillPlan(dd, champ.key);
      if (plan) {
        const ranks: Ranks = { Q: 0, W: 0, E: 0, R: 0 };
        for (const a of me.abilities) if (a.key in ranks) ranks[a.key as SkillKey] = a.level;
        const max: MaxRanks = {
          Q: abilities.maxRank('Q') ?? DEFAULT_MAX.Q,
          W: abilities.maxRank('W') ?? DEFAULT_MAX.W,
          E: abilities.maxRank('E') ?? DEFAULT_MAX.E,
          R: abilities.maxRank('R') ?? DEFAULT_MAX.R,
        };
        const advice = adviseSkills(plan.priority, ranks, max, me.level, 0);
        const key = `skill@${me.level}`;
        if (advice.unspent > 0 && advice.next) {
          if (skillPending.current.level !== me.level) skillPending.current = { level: me.level, since: game.gameTime };
          if (!said.current.has(key) && skillCallDue(me.level, game.gameTime, skillPending.current.since, advice.next, fighting) && say(skillPhrase(s.lang, advice.next))) {
            said.current.add(key);
          }
        } else {
          skillPending.current = { level: 0, since: 0 };
        }
      }
    }

    if (s.objectives) {
      for (const due of objectivesDue(game)) {
        if (said.current.has(due.key)) continue;
        said.current.add(due.key);
        speak(objectivePhrase(s.lang, due.kind), s);
      }
    }

    if (dd.ready && game.active) {
      const top = dynamicBuild(game, dd, build)?.picks[0];
      const meP = game.players.find((p) => p.isActive);
      const owned: OwnedItem[] = (meP?.items ?? []).map((i) => {
        const it = dd.item(i.id);
        return { id: i.id, name: it?.name ?? i.name, gold: (it?.gold ?? 0) * Math.max(1, i.count), slot: i.slot, boots: Boolean(it?.tags.includes('Boots')) };
      });
      // v2.11.0: every item name in this game is spoken by the English voice.
      addVoiceNames([...game.players.flatMap((p) => p.items.map((i) => dd.item(i.id)?.name ?? '')), top?.name ?? '', ...(top?.alts.map((a) => a.name) ?? [])]);

      // v2.11.0 danger fact (your own HP + the TAB scoreboard): low HP while losing HP and your lane
      // opponent is ahead. Not an order, nothing hidden (no positions, no enemy HP, no cooldowns).
      if (s.objectives && meP && game.gameTime - lastDanger.current >= 60) {
        const opp = game.players.find((p) => p.team !== meP.team && p.position && p.position === meP.position);
        const gold = (p: typeof meP) => p.items.reduce((sum, i) => sum + (dd.item(i.id)?.gold ?? 0) * Math.max(1, i.count), 0);
        const line = dangerLine(s.lang, {
          meAlive: !meDead,
          meHpPct: me && me.currentHealth !== undefined && me.maxHealth ? me.currentHealth / me.maxHealth : null,
          losingHp: fighting,
          myLevel: meP.level,
          myItemGold: gold(meP),
          opponent: opp ? { champion: opp.championName, level: opp.level, itemGold: gold(opp), dead: opp.isDead } : null,
        });
        if (line) {
          lastDanger.current = game.gameTime;
          lastTalk.current = game.gameTime;
          speak(line, s);
        }
      }
      // v2.9.0: the plan decided before the match, said once when the match has started.
      if (s.items && !said.current.has('plan') && game.gameTime < PLAN_CALL_AT_S + 60) {
        const plan = gamePlanFor(game, dd, build);
        const head = plan ? planPhrase(plan, { item: (id) => { const it = dd.item(id); return it ? { id, name: it.name, gold: it.gold, from: it.from, tags: it.tags } : undefined; }, idByName: () => null }, s.lang) : null;
        if (plan) addVoiceNames(plan.core.map((id) => dd.item(id)?.name ?? ''));
        // v2.11.0: with the plan, one fact about the two drafts (who scales better).
        const keyOf = (p: { championName: string; championId?: string }) => findLiveChampion(dd.allChampions(), p)?.key ?? 0;
        const team = meP ? game.players.filter((p) => p.team === meP.team).map(keyOf).filter(Boolean) : [];
        const foes = meP ? game.players.filter((p) => p.team !== meP.team).map(keyOf).filter(Boolean) : [];
        const win = team.length >= 3 && foes.length >= 3 ? winConditionLine(s.lang, computeTeamBalance(team, dd).scaling.value, computeTeamBalance(foes, dd).scaling.value) : null;
        const line = head ? (win ? `${head} ${win}` : head) : null;
        // v2.10.0: before 0:20 only fetch its voice, so it plays on time.
        if (game.gameTime < PLAN_CALL_AT_S) fetchAhead(line, s.lang);
        // The meta build may still be loading: try again on the next sample inside the minute.
        else if (line && say(line, PLAN_MAX_DELAY_MS)) said.current.add('plan');
      }
      // The talk budget is checked first, so a pick is not marked "said" when it was not spoken.
      if (!talkAllowed(lastTalk.current, game.gameTime)) return;
      // v2.10.0: an item call waits ITEM_STABLE_S for a stable pick: fetch its voice during that wait.
      if (s.items && isCounterPick(top)) fetchAhead(itemPhrase(s.lang, top), s.lang);
      if (s.objectives && top) fetchAhead(goldLine(s.lang, top.name), s.lang);
      const due = s.items ? itemCallDue(items.current, top, game.gameTime, game.active.currentGold) : null;
      // v2.11.0: all 6 slots full: which item to sell for it (cheapest one that is not boots / plan).
      const keep = new Set(gamePlanFor(game, dd, build)?.core ?? []);
      const sell = due ? sellFor(owned, keep) : null;
      if (due) {
        say(sell ? `${sellPhrase(s.lang, sell.name, due.name)} ${itemPhrase(s.lang, due)}` : itemPhrase(s.lang, due), ITEM_MAX_DELAY_MS);
        goldSaid.current.add(due.itemId);
      }
      // v2.11.0: the moment you have the gold to finish your next item (once per item, not in a fight).
      else if (s.items && top && !meDead && !fighting && game.gameTime >= 90 && top.cost > 0 && game.active.currentGold >= top.cost && !goldSaid.current.has(top.itemId)) {
        goldSaid.current.add(top.itemId);
        say(goldLine(s.lang, top.name));
      }
      // v2.10.0: map facts (numbers / teammates down / your HP + gold), never orders, each with its own cooldown.
      else if (s.objectives && !fighting) {
        const snap = macroSnapshotOf(game, top);
        const call = snap ? macroCall(macro.current, snap) : null;
        // v2.11.0: the gold fact may already have been said for this item.
        if (call && !(call.rule === 'back' && top && goldSaid.current.has(top.itemId))) say(s.lang === 'sr' ? call.sr : call.en);
      }
    }
  }, [game, s, dd, build, champ, abilities]);
}
