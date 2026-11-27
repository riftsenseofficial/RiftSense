import { useSyncExternalStore } from 'react';

/**
 * "Open this match in My Profile": set from Home ("AI Match Insight") or from the match-ended toast,
 * consumed by LolPage (switches to the My Profile tab) and ProfileTab (selects the match).
 * `token` changes on every request so asking for the same match twice still re-opens the tab.
 */
export interface ProfileFocus {
  /** null = the most recent match */
  gameId: number | null;
  token: number;
}

let current: ProfileFocus = { gameId: null, token: 0 };
const listeners = new Set<() => void>();

export const useProfileFocus = (): ProfileFocus =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current, () => current);

export function openMatchInsight(gameId: number | null): void {
  current = { gameId, token: current.token + 1 };
  listeners.forEach((l) => l());
}
