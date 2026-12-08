import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLcu } from '../context/LcuContext';
import { isTauri } from '../lib/tauri';
import { getOverlaySettings } from '../overlay/settings';
import { openLiveGame } from '../state/liveGameFocus';

const LOADING = new Set(['GameStart', 'InProgress', 'Reconnect']);
const OVER = new Set(['EndOfGame', 'PreEndOfGame', 'WaitingForStats', 'None', 'Lobby']);

/**
 * When champion select ends and the loading screen starts: open League > Live Game in the main
 * window (Pre-Game Scouting of all 10 players) and bring up the in-game overlay, where the
 * Pre-Game Scouting module draws over the loading screen. When the game is over, the overlay is
 * hidden again (only if this hook showed it). Mount once in the main window.
 */
export function useLoadingScreenAutoOpen(navigateToLol: () => void): void {
  const lcu = useLcu();
  const phase = lcu.gameflow;
  const prev = useRef<string | null>(null);
  const shownByUs = useRef(false);
  const nav = useRef(navigateToLol);
  nav.current = navigateToLol;

  useEffect(() => {
    const was = prev.current;
    prev.current = phase;
    if (was === null) return; // app (re)started mid-game: don't jump around
    const entering = LOADING.has(phase) && !LOADING.has(was);
    if (entering) {
      nav.current();
      openLiveGame();
      // v2.2.0: a new match always starts click-through (clicks go to the game) until F9 unlocks the panels.
      if (isTauri()) void invoke('overlay_set_click_through', { enabled: true }).catch(() => undefined);
      const st = getOverlaySettings();
      if (isTauri() && st.enabled['tactical-loading']) {
        void (async () => {
          const info = await invoke<{ visible: boolean }>('overlay_state').catch(() => null);
          if (info?.visible) return; // already up (the player opened it): leave it to them
          await invoke('overlay_show');
          shownByUs.current = true;
        })().catch(() => undefined);
      }
    } else if (OVER.has(phase) && LOADING.has(was) && shownByUs.current) {
      shownByUs.current = false;
      if (isTauri()) void invoke('overlay_hide').catch(() => undefined);
    }
  }, [phase]);
}
