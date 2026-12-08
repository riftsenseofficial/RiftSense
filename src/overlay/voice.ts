import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { dynamicBuild, type DynamicPick } from '../engine/dynamicBuild';
import { useDDragon } from '../hooks/useDDragon';
import { useLiveGame } from '../hooks/useLiveGame';
import type { LiveGame, ObjectiveKind } from '../types/live';
import { loadCurrentBuild } from './buildStore';

/**
 * Voice Alerts (v2.2.0): free, local text-to-speech through the WebView's SpeechSynthesis (the
 * Windows voices installed on this PC). No paid API, nothing leaves the computer.
 *
 * Riot-safe by design, it only speaks about:
 *  - Dragon / Elder / Baron spawning in 30 s: the game's own objective timers (Live Client API);
 *  - an urgent change of YOUR next item (Live Dynamic Build: enemy healing, armor, magic damage...).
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
}

const KEY = 'riftsense:voiceAlerts';
const DEFAULTS: VoiceSettings = { enabled: true, lang: 'sr', volume: 0.8, objectives: true, items: true };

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

/** Speak now (queued after anything already speaking). Returns false when no speech engine. */
export function speak(text: string, s: VoiceSettings = current): boolean {
  if (!hasSpeech() || !text) return false;
  try {
    const u = new SpeechSynthesisUtterance(text);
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

// ------------------------------------------------------------------ phrases

const OBJ_NAME: Record<VoiceLang, Partial<Record<ObjectiveKind, string>>> = {
  en: { Dragon: 'Dragon', 'Elder Dragon': 'Elder Dragon', Baron: 'Baron' },
  sr: { Dragon: 'Zmaj', 'Elder Dragon': 'Elder zmaj', Baron: 'Baron' },
};

export const objectivePhrase = (lang: VoiceLang, kind: ObjectiveKind) =>
  lang === 'sr' ? `${OBJ_NAME.sr[kind] ?? kind} se pojavljuje za 30 sekundi.` : `${OBJ_NAME.en[kind] ?? kind} spawns in 30 seconds.`;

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
    antiCrit: 'protivnički carry gradi kritične udarce',
    vsAd: 'njihova šteta je uglavnom fizička',
    vsAp: 'njihova magijska šteta je opasna',
    armorPen: 'protivnici skupljaju oklop',
    magicPen: 'protivnici skupljaju magijski otpor',
  },
};

export const isCounterPick = (p: DynamicPick | undefined): p is DynamicPick & { kind: CounterKind } => Boolean(p && p.kind !== 'core' && p.kind !== 'boots');

export const itemPhrase = (lang: VoiceLang, p: DynamicPick & { kind: CounterKind }) =>
  lang === 'sr' ? `Promena itema: kupi ${p.name}, ${WHY.sr[p.kind]}.` : `Item change: buy ${p.name}, ${WHY.en[p.kind]}.`;

export const testPhrase = (lang: VoiceLang) =>
  lang === 'sr' ? 'RiftSense glasovna obaveštenja su uključena. Baron se pojavljuje za 30 sekundi.' : 'RiftSense voice alerts are on. Baron spawns in 30 seconds.';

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
 * the 30 s objective warnings and urgent item changes according to the Voice Alerts settings.
 */
export function useVoiceAlerts(): void {
  const { game } = useLiveGame();
  const s = useVoiceSettings();
  const dd = useDDragon();
  const said = useRef<Set<string>>(new Set());
  const lastItem = useRef<{ id: number; at: number }>({ id: 0, at: -Infinity });
  const lastTime = useRef(0);
  const build = useMemo(() => loadCurrentBuild(), [game?.active?.championName]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!game) return;
    // A new game (clock went back): forget what was said.
    if (game.gameTime + 5 < lastTime.current) {
      said.current.clear();
      lastItem.current = { id: 0, at: -Infinity };
    }
    lastTime.current = game.gameTime;
    if (!s.enabled || game.gameMode === 'TFT') return;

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
  }, [game, s, dd, build]);
}
