import { useSyncExternalStore } from 'react';
import type { CoachTab } from '../components/lolcoach/tabs';

/**
 * "Open this match in My Profile": set from Home ("Match Insight") or from the match-ended toast,
 * consumed by LolPage (switches to the My Profile tab) and ProfileTab (selects the match).
 * `token` changes on every request so asking for the same match twice still re-opens the tab.
 */
export interface ProfileFocus {
  /** null = the most recent match */
  gameId: number | null;
  /** Tab of the match to open. */
  tab: CoachTab;
  token: number;
}

let current: ProfileFocus = { gameId: null, tab: 'overview', token: 0 };
const listeners = new Set<() => void>();

export const useProfileFocus = (): ProfileFocus =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current, () => current);

export function openMatchInsight(gameId: number | null, tab: CoachTab = 'overview'): void {
  current = { gameId, tab, token: current.token + 1 };
  listeners.forEach((l) => l());
}
