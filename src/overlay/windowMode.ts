import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { isTauri } from '../lib/tauri';
import { useOverlaySettings, type GameKind } from './settings';

/**
 * Game window mode (Rust `gamecfg.rs`). Overlays can't draw over EXCLUSIVE fullscreen, so the
 * main window switches the game to Borderless automatically (setting on by default), and the
 * In-Game Overlays tab shows the state with a one-click fix. Game-agnostic: pass the game id.
 */
export interface WindowModeInfo {
  game: string;
  mode: 'fullscreen' | 'windowed' | 'borderless' | 'unknown';
  configPath: string | null;
  gameRunning: boolean;
}

export const getWindowMode = (game: GameKind) => invoke<WindowModeInfo>('game_window_mode', { game });
export const setBorderless = (game: GameKind) => invoke<WindowModeInfo>('game_set_borderless', { game });

/** Last automatic switch (shown in the tab: "switched to Borderless at 21:04"). */
let lastAuto: { at: number; game: string } | null = null;
const listeners = new Set<() => void>();
export const useLastAutoSwitch = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => lastAuto, () => lastAuto);

/** Polls the window mode of `game` while mounted. */
export function useWindowMode(game: GameKind, everyMs = 10_000) {
  const [info, setInfo] = useState<WindowModeInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    try {
      setInfo(await getWindowMode(game));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [game]);
  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), everyMs);
    return () => window.clearInterval(id);
  }, [refresh, everyMs]);
  const fix = useCallback(async () => {
    try {
      setInfo(await setBorderless(game));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [game]);
  return { info, error, refresh, fix };
}

/** Main window only (App.tsx): Blitz-style automatic Borderless, checked every 30 s. */
export function useAutoBorderless(): void {
  const { autoBorderless } = useOverlaySettings();
  useEffect(() => {
    if (!isTauri() || !autoBorderless) return;
    let alive = true;
    const check = async () => {
      try {
        const m = await getWindowMode('lol');
        if (alive && m.mode === 'fullscreen') {
          await setBorderless('lol');
          lastAuto = { at: Date.now(), game: 'lol' };
          listeners.forEach((l) => l());
        }
      } catch (e) {
        console.warn('[overlay] auto borderless:', e);
      }
    };
    void check();
    const id = window.setInterval(() => void check(), 30_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [autoBorderless]);
}
