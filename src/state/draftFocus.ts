import { useSyncExternalStore } from 'react';

/**
 * "Open Live Draft now": set when a game starts loading (scouting/autoOpen.ts), consumed by
 * LolPage, which switches to the Live Draft tab (the Pre-Game Scouting panel lives there).
 */
let token = 0;
const listeners = new Set<() => void>();

export const useDraftFocus = (): number =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => token, () => token);

export function openLiveDraft(): void {
  token += 1;
  listeners.forEach((l) => l());
}
