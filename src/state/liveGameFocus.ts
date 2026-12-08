import { useSyncExternalStore } from 'react';

/**
 * "Open League > Live Game now" (v2.2.0): set when a game starts loading (scouting/autoOpen.ts)
 * and by anything that wants the Live Game screen, consumed by LolPage.
 */
let token = 0;
const listeners = new Set<() => void>();

export const useLiveGameFocus = (): number =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => token, () => token);

export function openLiveGame(): void {
  token += 1;
  listeners.forEach((l) => l());
}
