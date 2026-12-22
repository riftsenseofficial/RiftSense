import { useSyncExternalStore } from 'react';
import { CoachApiError, isOffline, voiceStatus, type VoiceStatus } from '../coach/api';
import { KEEP_TURNS, readSettings, type TurnTimes, type VoiceSettings } from '../intelligence/voice';

/** Small stores of the voice coach. Settings and times stay on this computer. */
function cell<T>(value: T) {
  const listeners = new Set<() => void>(), get = (): T => value;
  return {
    get, set: (v: T) => { value = v; listeners.forEach((l) => l()); },
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}
const use = <T,>(c: ReturnType<typeof cell<T>>): T => useSyncExternalStore(c.subscribe, c.get, c.get);
const KEY = 'riftsense:voice-coach', TIMES = 'riftsense:voice-coach-times';
const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
const write = (key: string, v: unknown): void => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or off: the setting holds until the app closes */ } };

const settings = cell<VoiceSettings>(readSettings(read(KEY)));
export const getVoiceCoach = settings.get;
export const useVoiceCoach = (): VoiceSettings => use(settings);
export function setVoiceCoach(p: Partial<VoiceSettings>): void { settings.set(readSettings({ ...settings.get(), ...p })); write(KEY, settings.get()); }

/** Until the player starts using it, the spoken language is the language of the app. */
export function followLang(lang: VoiceSettings['lang']): void { if (read(KEY) === null) settings.set({ ...settings.get(), lang }); }

const times = cell<TurnTimes[]>((() => { const t = read(TIMES); return Array.isArray(t) ? (t as TurnTimes[]).slice(-KEEP_TURNS) : []; })());
export const useTimes = (): TurnTimes[] => use(times);
export function addTimes(t: TurnTimes): void { times.set([...times.get(), t].slice(-KEEP_TURNS)); write(TIMES, times.get()); }
export function clearTimes(): void { times.set([]); try { localStorage.removeItem(TIMES); } catch { /* nothing to remove */ } }

/** Whether the shortcut works: "invalid", "reserved" or "taken" when it could not be set. */
const hotkeyError = cell<string | null>(null);
export const setHotkeyError = hotkeyError.set;
export const useHotkeyError = (): string | null => use(hotkeyError);

/** The panel is on the screen. */
const open = cell(false);
export const setPanel = open.set;
export const usePanel = (): boolean => use(open);

/** What a spoken question continues. The coach page sets it, so a question by voice lands in the open conversation. */
export interface Talk { game: 'lol' | 'tft'; conversationId: string | null; matchId: string | null }
const talk = cell<Talk | null>(null);
export const getTalk = talk.get;
export const setTalk = talk.set;
export const useTalk = (): Talk | null => use(talk);

export interface Access { state: 'unknown' | 'loading' | 'ok' | 'no'; code: string | null; status: VoiceStatus | null; at: number }
const access = cell<Access>({ state: 'unknown', code: null, status: null, at: 0 });
export const getAccess = access.get;
export const useAccess = (): Access => use(access);
export const codeOfApi = (e: unknown): string => (!(e instanceof CoachApiError) ? 'failed' : e.detail === 'cancelled' ? 'cancelled' : isOffline(e) || e.status >= 502 ? 'offline' : e.detail);
let running: Promise<Access> | null = null;
/** Asks the server whether this package has the voice coach. The answer is kept for five minutes, a refusal for ten seconds. */
export function checkAccess(fresh = false): Promise<Access> {
  const a = access.get(), age = Date.now() - a.at;
  if (running) return running;
  if (!fresh && ((a.state === 'ok' && age < 300_000) || (a.state === 'no' && age < 10_000))) return Promise.resolve(a);
  access.set({ ...a, state: a.state === 'ok' ? 'ok' : 'loading' });
  running = voiceStatus()
    .then((status): Access => ({ state: 'ok', code: null, status, at: Date.now() }), (e: unknown): Access => ({ state: 'no', code: codeOfApi(e), status: null, at: Date.now() }))
    .then((next) => { access.set(next); return next; }).finally(() => { running = null; });
  return running;
}
