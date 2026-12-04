import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef } from 'react';
import { useLcu } from '../context/LcuContext';
import { useToast } from '../context/ToastContext';
import { isTauri } from '../lib/tauri';
import { useOverlaySettings } from './settings';
import { getWindowMode, switchBorderlessAutomatically } from './windowMode';

/** While a game runs: how often we ask Windows whether it is in exclusive fullscreen. */
const IN_GAME_CHECK_MS = 15_000;

export const FS_IN_GAME =
  'League is running in exclusive Fullscreen: in-game overlays can’t be shown. Switch to Borderless (Settings → Video → Window Mode).';
export const FS_IN_GAME_AUTO =
  'League is running in exclusive Fullscreen: in-game overlays can’t be shown. RiftSense switches it to Borderless as soon as League is closed (applies from the next game).';
export const FS_SWITCH_LABEL = 'Switch to Borderless automatically';
export const FS_SWITCH_DONE = 'League is set to Borderless. In-game overlays will show from the next game start.';
export const FS_SWITCH_WAITING =
  'Auto Borderless is on: RiftSense switches League to Borderless as soon as you close League (client and game).';
export const FS_SWITCH_FAILED = 'Could not switch League to Borderless. Use Settings → Video → Window Mode in League.';
export const FS_CONFIG =
  'League is set to Fullscreen: in-game overlays won’t be visible. Use Borderless (Settings → Video → Window Mode) or turn on Auto Borderless in In-Game Overlays.';

/**
 * Fullscreen warning (v2.1.0, main window only):
 *  - in game: Windows reports a Direct3D app in EXCLUSIVE fullscreen (Rust
 *    `game_exclusive_fullscreen`) -> one warning per game. Exclusive fullscreen games minimize when
 *    they lose focus, so the check runs in the background (the window may sit in the tray) and the
 *    toast waits until the player can actually see RiftSense.
 *  - in champion select: League's config says Fullscreen and Auto Borderless is off -> one warning.
 */
export function useFullscreenWarning(): void {
  const { status, gameflow } = useLcu();
  const toast = useToast();
  const { autoBorderless } = useOverlaySettings();
  const pending = useRef<string | null>(null);
  const warnedGame = useRef(false);
  const warnedConfig = useRef(false);

  const deliver = useRef<() => void>(() => undefined);
  deliver.current = () => {
    if (!pending.current || document.visibilityState !== 'visible') return;
    // v2.1.1: one button next to the warning that switches League to Borderless (now, or as
    // soon as League is closed: game.cfg is never touched while client or game run).
    toast('error', pending.current, {
      label: FS_SWITCH_LABEL,
      onClick: () => {
        switchBorderlessAutomatically('lol')
          .then((r) => toast(r === 'done' ? 'success' : 'info', r === 'done' ? FS_SWITCH_DONE : FS_SWITCH_WAITING))
          .catch((e) => {
            console.warn('[fullscreen] switch failed:', e);
            toast('error', FS_SWITCH_FAILED);
          });
      },
    });
    pending.current = null;
  };

  // Shown as soon as the window is on screen again (tray / alt-tab).
  useEffect(() => {
    const on = () => deliver.current();
    document.addEventListener('visibilitychange', on);
    window.addEventListener('focus', on);
    return () => {
      document.removeEventListener('visibilitychange', on);
      window.removeEventListener('focus', on);
    };
  }, []);

  const inGame = status === 'connected' && gameflow === 'InProgress';
  useEffect(() => {
    if (!inGame) {
      warnedGame.current = false; // next game warns again
      return;
    }
    if (!isTauri()) return;
    let alive = true;
    const check = async () => {
      if (warnedGame.current) return;
      try {
        const exclusive = await invoke<boolean>('game_exclusive_fullscreen');
        if (!alive || !exclusive) return;
        warnedGame.current = true;
        pending.current = autoBorderless ? FS_IN_GAME_AUTO : FS_IN_GAME;
        deliver.current();
      } catch (e) {
        console.warn('[fullscreen] check failed:', e);
      }
    };
    void check();
    const id = window.setInterval(() => void check(), IN_GAME_CHECK_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [inGame, autoBorderless]);

  const inChampSelect = status === 'connected' && gameflow === 'ChampSelect';
  useEffect(() => {
    if (!inChampSelect || autoBorderless || warnedConfig.current || !isTauri()) return;
    let alive = true;
    void getWindowMode('lol')
      .then((m) => {
        if (!alive || m.mode !== 'fullscreen') return;
        warnedConfig.current = true;
        pending.current = FS_CONFIG;
        deliver.current();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [inChampSelect, autoBorderless]);
}
