import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './tauri';

/**
 * v2.5.0 local database (src-tauri/src/localdb.rs): JSON collections in the app data folder, so
 * the profile, preferred games, overlay panel positions and match history are on the PC itself
 * and the app works at once, also offline or while the server sleeps.
 *
 * In a plain browser (npm run dev) the same collections live in localStorage under
 * `riftsense:localdb:<name>`. Every call is fail-safe: an error never breaks the UI.
 */

export type Collection =
  | 'profiles'
  | 'preferences'
  | 'overlay_positions'
  | 'match_history'
  // RiftSense Intelligence: written only through src/intelligence/app/storage.ts, which reports errors.
  | 'intelligence_matches'
  | 'intelligence_timelines'
  | 'intelligence_memory'
  | 'intelligence_library'
  | 'intelligence_lol_values'
  | 'intelligence_lol_records'
  | 'intelligence_simulations';

const lsKey = (c: Collection) => `riftsense:localdb:${c}`;
const cache = new Map<Collection, unknown>();

export async function readLocal<T>(collection: Collection): Promise<T | null> {
  if (cache.has(collection)) return cache.get(collection) as T | null;
  let value: unknown = null;
  try {
    if (isTauri()) value = await invoke<unknown>('local_db_read', { collection });
    else {
      const raw = localStorage.getItem(lsKey(collection));
      value = raw ? JSON.parse(raw) : null;
    }
  } catch (e) {
    console.warn('[localDb] read failed', collection, e);
    return null;
  }
  cache.set(collection, value);
  return value as T | null;
}

export async function writeLocal<T>(collection: Collection, value: T): Promise<boolean> {
  cache.set(collection, value);
  try {
    if (isTauri()) await invoke('local_db_write', { collection, value });
    else localStorage.setItem(lsKey(collection), JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn('[localDb] write failed', collection, e);
    return false;
  }
}

/** Read, change, write back one collection (writes are queued per collection, so updates never race). */
const queues = new Map<Collection, Promise<unknown>>();
export function updateLocal<T>(collection: Collection, fn: (prev: T | null) => T): Promise<T> {
  const prev = queues.get(collection) ?? Promise.resolve();
  const next = prev.then(async () => {
    const value = fn(await readLocal<T>(collection));
    await writeLocal(collection, value);
    return value;
  });
  queues.set(collection, next.catch(() => undefined));
  return next;
}

/** Folder of the local database, or null outside the desktop app. */
export async function localDbPath(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<string>('local_db_path');
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ local match history

export interface LocalMatch {
  gameId: number;
  endedAt: string;
  win: boolean | null;
  gameMode: string;
  queueType: string;
  durationSec: number;
  /** Riot ID of the player who played it (several accounts on one PC). */
  riotId?: string | null;
}
const MAX_MATCHES = 200;

/** Adds a finished match to the local history (newest first, no duplicates, at most 200). */
export function recordLocalMatch(m: LocalMatch): Promise<LocalMatch[]> {
  return updateLocal<LocalMatch[]>('match_history', (prev) => {
    const list = Array.isArray(prev) ? prev.filter((x) => x.gameId !== m.gameId) : [];
    return [m, ...list].slice(0, MAX_MATCHES);
  });
}

export const localMatches = async (): Promise<LocalMatch[]> => {
  const v = await readLocal<LocalMatch[]>('match_history');
  return Array.isArray(v) ? v : [];
};
