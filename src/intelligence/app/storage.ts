import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../../lib/tauri';
import type { DocStorage } from '../data/store.ts';

/**
 * The app's local database (src-tauri/src/localdb.rs). Unlike src/lib/localDb.ts this passes every
 * error on: treating a failed read as "empty" would overwrite the user's memory on the next write.
 */
export const appStorage: DocStorage = {
  async read(doc) {
    const collection = `intelligence_${doc}`;
    if (isTauri()) return invoke<unknown>('local_db_read', { collection });
    const raw = localStorage.getItem(`riftsense:localdb:${collection}`);
    return raw ? JSON.parse(raw) : null;
  },
  async write(doc, value) {
    const collection = `intelligence_${doc}`;
    if (isTauri()) await invoke('local_db_write', { collection, value });
    else localStorage.setItem(`riftsense:localdb:${collection}`, JSON.stringify(value));
  },
};
