import { useSyncExternalStore } from 'react';
import type { Side } from './types';

/**
 * Where the player is inside the VALORANT module: shared by the left icon rail (which shows the
 * five VALORANT sections while the module is open) and the page itself.
 */
export type ValSection = 'home' | 'stats' | 'agents' | 'guides' | 'profile';
export const VAL_SECTIONS: ValSection[] = ['home', 'stats', 'agents', 'guides', 'profile'];

export interface ValNavState {
  section: ValSection;
  /** Agents: open detail. */
  agentId: string | null;
  /** Guides filters. */
  guideMap: string | 'all';
  guideAgent: string | 'all';
  guideSide: Side | 'all';
  /** Profile: Riot ID shown (null = the linked account / sample). */
  riotId: string | null;
  /** Stats: 'agents' table or 'leaderboard'. */
  statsTab: 'agents' | 'leaderboard';
}

const KEY = 'riftsense:val-nav';
function initial(): ValNavState {
  const base: ValNavState = { section: 'home', agentId: null, guideMap: 'all', guideAgent: 'all', guideSide: 'all', riotId: null, statsTab: 'agents' };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ValNavState> | null;
    if (v && VAL_SECTIONS.includes(v.section as ValSection)) return { ...base, ...v };
  } catch {
    /* ignore */
  }
  return base;
}

let state = initial();
const listeners = new Set<() => void>();

export function setValNav(patch: Partial<ValNavState>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export const openValSection = (section: ValSection, extra: Partial<ValNavState> = {}) => setValNav({ section, ...extra });

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useValNav(): ValNavState {
  return useSyncExternalStore(subscribe, () => state);
}
