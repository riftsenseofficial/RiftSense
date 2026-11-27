import { useSyncExternalStore } from 'react';
import type { SearchHit } from '../services/searchIndex';
import type { PlayerQuery } from './searchNav';

/**
 * Everything opened from the title bar search (champions, items, comps, players...), newest first.
 * Kept in localStorage so it survives restarts; "Clear search history" empties it.
 */
export type HistoryEntry = { type: 'player'; key: string; player: PlayerQuery } | { type: 'hit'; key: string; hit: SearchHit };

const KEY = 'riftsense:search-history';
const MAX = 10;

function load(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
    return Array.isArray(list) ? list.filter((e) => e && (e.type === 'player' ? e.player?.gameName : e.hit?.title)).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

let entries: HistoryEntry[] = load();
const listeners = new Set<() => void>();

function save(next: HistoryEntry[]) {
  entries = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full / disabled: history just isn't kept */
  }
  listeners.forEach((l) => l());
}

export const useSearchHistory = (): HistoryEntry[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => entries,
    () => entries,
  );

const idOf = (e: HistoryEntry) => (e.type === 'player' ? `player:${e.player.gameName}#${e.player.tagLine}`.toLowerCase() : `hit:${e.hit.key}`);

/** Moves the entry to the top (no duplicates). */
export function rememberSearch(entry: HistoryEntry): void {
  const id = idOf(entry);
  const clean: HistoryEntry = entry.type === 'player' ? { type: 'player', key: id, player: entry.player } : { type: 'hit', key: id, hit: entry.hit };
  save([clean, ...entries.filter((e) => idOf(e) !== id)].slice(0, MAX));
}

export function clearSearchHistory(): void {
  save([]);
}
