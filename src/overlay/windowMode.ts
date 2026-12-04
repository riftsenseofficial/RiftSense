import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { isTauri } from '../lib/tauri';
import { overlayActions, useOverlaySettings, type GameKind } from './settings';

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
  /** League client or game running: the config is only changed once both are closed (v2.1.1). */
  clientRunning: boolean;
}

/** Shown when the switch is refused because League is still open (Rust `LEAGUE_RUNNING`). */
export const LEAGUE_RUNNING_MSG =
  'Close League first (client and game): game.cfg can only be changed while League is not running. With Auto Borderless on, RiftSense switches it as soon as League is closed.';

const isLeagueRunning = (e: unknown) => String(e).includes('LEAGUE_RUNNING');

export const getWindowMode = (game: GameKind) => invoke<WindowModeInfo>('game_window_mode', { game });
export const setBorderless = (game: GameKind) =>
  invoke<WindowModeInfo>('game_set_borderless', { game }).catch((e: unknown) => {
    throw new Error(isLeagueRunning(e) ? LEAGUE_RUNNING_MSG : String(e));
  });

/**
 * "Switch to Borderless automatically" (Fullscreen warning, v2.1.1): turns Auto Borderless on and
 * switches right away when League is closed. While League runs the switch waits for the
 * auto check (every 30 s), which applies it once client and game are closed.
 */
export async function switchBorderlessAutomatically(game: GameKind): Promise<'done' | 'waiting'> {
  overlayActions.setAutoBorderless(true);
  const m = await getWindowMode(game);
  if (m.mode === 'borderless' || m.mode === 'windowed') return 'done';
  if (m.clientRunning) return 'waiting';
  try {
    await setBorderless(game);
    markAuto(game);
    return 'done';
  } catch (e) {
    if (String(e).includes(LEAGUE_RUNNING_MSG)) return 'waiting';
    throw e;
  }
}

/** Last automatic switch (shown in the tab: "switched to Borderless at 21:04"). */
let lastAuto: { at: number; game: string } | null = null;
const listeners = new Set<() => void>();
function markAuto(game: string) {
  lastAuto = { at: Date.now(), game };
  listeners.forEach((l) => l());
}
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
      setError(e instanceof Error ? e.message : String(e));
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
        // Only while League (client and game) is closed; the next check after closing applies it.
        if (alive && m.mode === 'fullscreen' && !m.clientRunning) {
          await setBorderless('lol');
          markAuto('lol');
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
