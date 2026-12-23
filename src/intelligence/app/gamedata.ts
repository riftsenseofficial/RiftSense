import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { apiFetch } from '../../coach/config';
import { isTauri } from '../../lib/tauri';
import { Updater, type SyncResult } from '../gamedata/updater.ts';
import { BUNDLED_PATCH } from '../tft/sets.ts';
import { PATCHES } from '../theory/patches.ts';
import { GAMEDATA_CHANGED } from './gamedataEvent.ts';

let playing = false;
const name = (doc: string) => `gamedata_${doc}`;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

const updater = new Updater({
  async get(path) {
    const r = await apiFetch(path, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  },
  async read(doc) {
    if (isTauri()) return invoke<unknown>('local_db_read', { collection: name(doc) });
    const raw = localStorage.getItem(`riftsense:localdb:${name(doc)}`);
    return raw ? JSON.parse(raw) : null;
  },
  async write(doc, value) {
    if (isTauri()) await invoke('local_db_write', { collection: name(doc), value });
    else if (value === null) localStorage.removeItem(`riftsense:localdb:${name(doc)}`);
    else localStorage.setItem(`riftsense:localdb:${name(doc)}`, JSON.stringify(value));
  },
  sha256: async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  mayRun: () => !playing,
  onProblem: (line, e) => console.warn('[game data]', line, e),
  bundled: { lol: PATCHES, ...Object.fromEntries(Object.entries(BUNDLED_PATCH).map(([s, p]) => [`tft-${s}`, [p]])) },
});

export const hydrateGameData = (): Promise<void> => updater.hydrate();
export const setPlaying = (p: boolean): void => { playing = p; };
export async function syncGameData(): Promise<SyncResult> {
  const r = await updater.sync();
  // The overlay is its own window and reads the new files itself.
  if (r === 'updated' && isTauri()) await emit(GAMEDATA_CHANGED);
  return r;
}
