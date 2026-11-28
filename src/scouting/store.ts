import { useSyncExternalStore } from 'react';
import type { ScoutingReport } from './api';

/**
 * Pre-Game Scouting state. The main window fetches it (it has the League client data) and saves it to
 * localStorage, so the overlay window (same origin) shows the same report without its own requests.
 */
export type ScoutingStatus =
  | 'idle' // not in champion select / loading screen
  | 'loading'
  | 'ready'
  | 'waiting' // loading screen: Riot doesn't list the game yet, retrying
  | 'locked' // no package, or a package below Standard
  | 'signed-out'
  | 'offline' // backend unreachable
  | 'error';

export interface ScoutingState {
  status: ScoutingStatus;
  report: ScoutingReport | null;
  /** Backend error code, e.g. "riot_rate_limited". */
  error: string | null;
  updatedAt: number;
}

const KEY = 'riftsense:scouting';
const IDLE: ScoutingState = { status: 'idle', report: null, error: null, updatedAt: 0 };

function load(): ScoutingState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return IDLE;
    const s = JSON.parse(raw) as ScoutingState;
    // An old report from a previous session (app closed mid game) is not shown.
    return Date.now() - (s.updatedAt || 0) > 90 * 60_000 ? IDLE : s;
  } catch {
    return IDLE;
  }
}

let current = load();
const listeners = new Set<() => void>();

export function setScouting(patch: Partial<ScoutingState>): void {
  current = { ...current, ...patch, updatedAt: Date.now() };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage unavailable */
  }
  listeners.forEach((l) => l());
}

export const clearScouting = () => setScouting({ ...IDLE });

export const getScouting = () => current;

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      current = load();
      listeners.forEach((l) => l());
    }
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useScouting(): ScoutingState {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
