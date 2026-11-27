import { useSyncExternalStore } from 'react';
import type { Component } from '../data/tftItems';
import type { Playstyle } from '../engine/tftTypes';

/**
 * TFT has no public live-board API (the 2999 Live Client API is League of Legends only), so the
 * Copilot works from this small state: edited in the TFT hub, read by the overlay window
 * (same origin, synced through localStorage + `storage` events).
 */
export interface TftState {
  stage: number;
  round: number;
  gold: number;
  hp: number;
  level: number;
  /** Units on board + bench (champion names as in tftComps). */
  ownedUnits: string[];
  /** Loose item components. */
  components: Component[];
  trackedCompId: string | null;
  /** Manual "next opponent" note. */
  opponent: { name: string; hp: number; note: string };
}

const KEY = 'companion:tftState';

const DEFAULT: TftState = {
  stage: 3, round: 2, gold: 34, hp: 62, level: 5,
  ownedUnits: ['Jinx', 'Vi', 'Braum', 'Ekko'],
  components: ['BF', 'GLOVES', 'BOW', 'ROD'],
  trackedCompId: null,
  opponent: { name: 'Opponent 4', hp: 71, note: 'Frontline-heavy board' },
};

function load(): TftState {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT, ...(JSON.parse(raw) as Partial<TftState>) } : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

let current = load();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { current = load(); emit(); }
  });
}

export const useTftState = (): TftState =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current, () => current);

export function patchTft(patch: Partial<TftState>): void {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* ignore */ }
  emit();
}

// ---------------------------------------------------------------- overlay mode (LoL | TFT)

export type OverlayMode = 'lol' | 'tft';
const MODE_KEY = 'companion:overlayMode';

const loadMode = (): OverlayMode => {
  try { return localStorage.getItem(MODE_KEY) === 'tft' ? 'tft' : 'lol'; } catch { return 'lol'; }
};
let mode = loadMode();
const modeListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === MODE_KEY) { mode = loadMode(); modeListeners.forEach((l) => l()); }
  });
}

export const useOverlayMode = (): OverlayMode =>
  useSyncExternalStore((l) => { modeListeners.add(l); return () => modeListeners.delete(l); }, () => mode, () => mode);

export function setOverlayMode(next: OverlayMode): void {
  mode = next;
  try { localStorage.setItem(MODE_KEY, next); } catch { /* ignore */ }
  modeListeners.forEach((l) => l());
}

export type { Playstyle };
