import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { dynamicBuild, type DynamicPick } from '../engine/dynamicBuild';
import { apiFetch } from '../coach/config';
import { skillPlan } from '../engine/championGuide';
import { useChampionAbilities } from '../hooks/useChampionAbilities';
import { useDDragon } from '../hooks/useDDragon';
import { useLiveGame } from '../hooks/useLiveGame';
import { findLiveChampion } from '../lib/liveChampion';
import type { LiveGame, ObjectiveKind } from '../types/live';
import { loadCurrentBuild } from './buildStore';
import { DEFAULT_MAX, adviseSkills, type MaxRanks, type Ranks, type SkillKey } from './skillOrder';

/**
 * Voice Alerts (v2.2.0, natural voices since v2.3.1): each line is spoken by a Microsoft Edge neural
 * voice from the RiftSense server (POST /api/v1/tts, free, no login: hr-HR-SreckoNeural for SR,
 * en-US-AndrewNeural for EN). Only the alert text is sent. When the server can't be reached the
 * WebView's SpeechSynthesis (the Windows voices installed on this PC) speaks instead.
 *
 * Riot-safe by design, it only speaks about:
 *  - Dragon / Elder / Baron spawning in 30 s: the game's own objective timers (Live Client API);
 *  - an urgent change of YOUR next item (Live Dynamic Build: enemy healing, armor, magic damage...);
 *  - YOUR unspent skill point ("Pojačaj Q"), the same advice as the HUD Skill Level-Up highlight.
 * Never enemy summoner spell / ultimate cooldowns, never anything that plays the game for you.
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

const hasSpeech = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

/** Serbian, then Croatian / Bosnian (same language for the listener); English for EN. */
export function pickVoice(lang: VoiceLang): SpeechSynthesisVoice | null {
  if (!hasSpeech()) return null;
  const voices = speechSynthesis.getVoices();
  const re = lang === 'sr' ? [/^sr(-|_|$)/i, /^(hr|bs)(-|_|$)/i] : [/^en-(US|GB)/i, /^en(-|_|$)/i];
  for (const r of re) {
    const v = voices.find((x) => r.test(x.lang));
    if (v) return v;
  }
  return null;
}

/** The voices list fills in asynchronously; re-render when it does. */
export function useVoices(): SpeechSynthesisVoice[] {
  const sub = (l: () => void) => {
    if (!hasSpeech()) return () => undefined;
    speechSynthesis.addEventListener('voiceschanged', l);
    return () => speechSynthesis.removeEventListener('voiceschanged', l);
  };
  const snap = () => (hasSpeech() ? speechSynthesis.getVoices().length : 0);
  const n = useSyncExternalStore(sub, snap, snap);
  return useMemo(() => (hasSpeech() ? speechSynthesis.getVoices() : []), [n]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Marks an English name (item, objective, Q / W / E / R) inside a Serbian line. The server's
 * Croatian voice then says it the English way; the Windows fallback just reads the name.
 */
export const en = (name: string) => `<lang xml:lang="en-US">${name}</lang>`;
/** The line without the markup (what the Windows voice reads). */
export const plainText = (text: string) => text.replace(/<lang xml:lang="en-US">([^<>]*)<\/lang>/g, '$1');

/** The Windows voice (SpeechSynthesis): the fallback when the RiftSense server can't be reached. */
function speakLocal(text: string, s: VoiceSettings): boolean {
  if (!hasSpeech() || !text) return false;
  try {
    const u = new SpeechSynthesisUtterance(plainText(text));
    const v = pickVoice(s.lang);
    if (v) {
      u.voice = v;
      u.lang = v.lang;
    } else {
      u.lang = s.lang === 'sr' ? 'sr-RS' : 'en-US';
    }
    u.volume = s.volume;
    u.rate = 1.05;
    speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

/** Speech rate sent to the server, in percent (+5 % = the old 1.05). */
const TTS_RATE = 5;
/** An alert must not wait long: after this the Windows voice speaks instead. */
const TTS_TIMEOUT_MS = 6000;
/** After a failure the server is skipped for a minute (no 6 s delay on every alert). */
const TTS_OFFLINE_MS = 60_000;
const AUDIO_CACHE_MAX = 60;
let ttsOfflineUntil = 0;
/** `${lang}|${text}` -> object URL of the MP3, oldest first. */
const audioCache = new Map<string, string>();

/** MP3 of one line from POST /api/v1/tts (Microsoft Edge voices on the RiftSense server), or null. */
async function fetchSpeech(text: string, lang: VoiceLang, timeoutMs = TTS_TIMEOUT_MS): Promise<string | null> {
  const key = `${lang}|${text}`;
  const hit = audioCache.get(key);
  if (hit) {
    audioCache.delete(key);
    audioCache.set(key, hit);
    return hit;
  }
  if (Date.now() < ttsOfflineUntil || typeof fetch !== 'function') return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await apiFetch('/api/v1/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang, rate: TTS_RATE }),
      signal: ctrl.signal,
    });
    if (!r.ok) {
      // 404 (server not updated yet) / 5xx: Windows voice for a while. 429 / 422: only this line.
      if (r.status === 404 || r.status >= 500) ttsOfflineUntil = Date.now() + TTS_OFFLINE_MS;
      return null;
    }
    const blob = await r.blob();
    if (!blob.size) return null;
    const url = URL.createObjectURL(blob);
    audioCache.set(key, url);
    while (audioCache.size > AUDIO_CACHE_MAX) {
      const [oldKey, oldUrl] = audioCache.entries().next().value as [string, string];
      audioCache.delete(oldKey);
      URL.revokeObjectURL(oldUrl);
    }
    return url;
  } catch {
    ttsOfflineUntil = Date.now() + TTS_OFFLINE_MS;
    return null;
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
    const guard = setTimeout(() => finish(true), 20_000);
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

/** Alerts play one after another, never on top of each other. */
let chain: Promise<void> = Promise.resolve();

/**
 * Speak now (queued after anything already speaking): the Microsoft neural voice from the RiftSense
 * server (Srećko for SR, Andrew for EN), or the Windows voice when the server can't be reached.
 * Returns false only when neither is possible.
 */
export function speak(text: string, s: VoiceSettings = current): boolean {
  if (!text) return false;
  if (typeof Audio === 'undefined' && !hasSpeech()) return false;
  chain = chain
    .then(async () => {
      const url = typeof Audio === 'undefined' ? null : await fetchSpeech(text, s.lang);
      if (url && (await playAudio(url, s.volume))) return;
      speakLocal(text, s);
    })
    .catch(() => undefined);
  return true;
}

/** Fetch lines ahead of time (not played), so the first call in a game is instant. */
export function prefetchSpeech(lines: string[], lang: VoiceLang): void {
  if (typeof Audio === 'undefined') return;
  void (async () => {
    // One at a time; a sleeping server gets a longer first wait.
    for (const [i, line] of lines.entries()) if (!(await fetchSpeech(line, lang, i === 0 ? 45_000 : TTS_TIMEOUT_MS))) return;
  })();
}

// ------------------------------------------------------------------ phrases

/** Objective names stay in English in both languages. */
export const objectivePhrase = (lang: VoiceLang, kind: ObjectiveKind) =>
  lang === 'sr' ? `${en(kind)} se pojavljuje za 30 sekundi.` : `${kind} spawns in 30 seconds.`;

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
  },
  sr: {
    antiHeal: 'protivnici se mnogo leče',
    antiShield: 'protivnici imaju jake štitove',
    antiCrit: `protivnički ${en('carry')} gradi kritične udarce`,
    vsAd: 'njihova šteta je uglavnom fizička',
    vsAp: 'njihova magijska šteta je opasna',
    armorPen: 'protivnici skupljaju oklop',
    magicPen: 'protivnici skupljaju magijski otpor',
  },
};

export const isCounterPick = (p: DynamicPick | undefined): p is DynamicPick & { kind: CounterKind } => Boolean(p && p.kind !== 'core' && p.kind !== 'boots');

/** Item names stay in English (Data Dragon en_US). */
export const itemPhrase = (lang: VoiceLang, p: DynamicPick & { kind: CounterKind }) =>
  lang === 'sr' ? `Promena itema: kupi ${en(p.name)}, ${WHY.sr[p.kind]}.` : `Item change: buy ${p.name}, ${WHY.en[p.kind]}.`;

/** Skill level-up: "Pojačaj Q" / "Level up Q", the letter stays a letter. */
export const skillPhrase = (lang: VoiceLang, key: SkillKey) => (lang === 'sr' ? `Pojačaj ${en(key)}.` : `Level up ${key}.`);

export const testPhrase = (lang: VoiceLang) =>
  lang === 'sr'
    ? `${en('RiftSense')} glasovna obaveštenja su uključena. ${en('Baron')} se pojavljuje za 30 sekundi. Pojačaj ${en('Q')}.`
    : 'RiftSense voice alerts are on. Baron spawns in 30 seconds. Level up Q.';

// ------------------------------------------------------------------ live hook

const SPOKEN_OBJECTIVES: ObjectiveKind[] = ['Dragon', 'Elder Dragon', 'Baron'];
/** Item calls: not in the first minutes, at most one per ITEM_GAP_S of game time. */
const ITEM_MIN_TIME_S = 180;
const ITEM_GAP_S = 90;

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
  const lastItem = useRef<{ id: number; at: number }>({ id: 0, at: -Infinity });
  const lastTime = useRef(0);
  const build = useMemo(() => loadCurrentBuild(), [game?.active?.championName]); // eslint-disable-line react-hooks/exhaustive-deps
  const champ = useMemo(
    () => (game?.active ? findLiveChampion(dd.allChampions(), game.active) : undefined),
    [dd, game?.active?.championName, game?.active?.championId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const abilities = useChampionAbilities(champ?.id);
  const prefetched = useRef<string>('');

  // A game is running: fetch the usual lines now, so the first call is instant (and a sleeping
  // server wakes up long before Dragon spawns).
  const inGame = Boolean(game) && game?.gameMode !== 'TFT';
  useEffect(() => {
    if (!inGame || !s.enabled || prefetched.current === s.lang) return;
    prefetched.current = s.lang;
    const lines = [
      ...(s.objectives ? SPOKEN_OBJECTIVES.map((k) => objectivePhrase(s.lang, k)) : []),
      ...(s.skills ? (['Q', 'W', 'E', 'R'] as SkillKey[]).map((k) => skillPhrase(s.lang, k)) : []),
    ];
    prefetchSpeech(lines, s.lang);
  }, [inGame, s.enabled, s.lang, s.objectives, s.skills]);

  useEffect(() => {
    if (!game) return;
    // A new game (clock went back): forget what was said.
    if (game.gameTime + 5 < lastTime.current) {
      said.current.clear();
      lastItem.current = { id: 0, at: -Infinity };
    }
    lastTime.current = game.gameTime;
    if (!s.enabled || game.gameMode === 'TFT') return;

    // Unspent skill point: the same planner as the HUD Skill Level-Up highlight, once per level.
    const me = game.active;
    if (s.skills && me && champ) {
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
        if (advice.unspent > 0 && advice.next && !said.current.has(key)) {
          said.current.add(key);
          speak(skillPhrase(s.lang, advice.next), s);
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

    if (s.items && dd.ready && game.active && game.gameTime >= ITEM_MIN_TIME_S) {
      const top = dynamicBuild(game, dd, build)?.picks[0];
      if (isCounterPick(top) && top.itemId !== lastItem.current.id && game.gameTime - lastItem.current.at >= ITEM_GAP_S) {
        lastItem.current = { id: top.itemId, at: game.gameTime };
        speak(itemPhrase(s.lang, top), s);
      }
    }
  }, [game, s, dd, build, champ, abilities]);
}
