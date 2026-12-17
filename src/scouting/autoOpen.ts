import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLcu } from '../context/LcuContext';
import { isTauri } from '../lib/tauri';
import { MODULES, getOverlaySettings } from '../overlay/settings';
import { openLiveDraft } from '../state/draftFocus';
import { openLiveGame } from '../state/liveGameFocus';

const LOADING = new Set(['GameStart', 'InProgress', 'Reconnect']);
const OVER = new Set(['EndOfGame', 'PreEndOfGame', 'WaitingForStats', 'None', 'Lobby']);

/**
 * Is any League overlay module switched on? Before, only Pre-Game Scouting brought the overlay up,
 * so with that module off the in-game pop-ups (runes, shop, objectives, trinket) never showed.
 */
function anyLolModuleOn(): boolean {
  const { enabled } = getOverlaySettings();
  return MODULES.some((m) => m.game === 'lol' && m.available && enabled[m.id]);
}

/**
 * The client follows the match in order:
 *  1. champion select starts      -> League > Live Draft
 *  2. loading screen / game       -> League > Live Game (Pre-Game Scouting of all 10 players) and
 *                                    the in-game overlay, where the modules and pop-ups draw
 *  3. game over                   -> the overlay hides again (only if this hook showed it); the
 *                                    match review card comes from MatchEndedToast
 * Mount once in the main window.
 */
export function useLoadingScreenAutoOpen(navigateToLive: () => void): void {
  const lcu = useLcu();
  const phase = lcu.gameflow;
  const prev = useRef<string | null>(null);
  const shownByUs = useRef(false);
  const nav = useRef(navigateToLive);
  nav.current = navigateToLive;

  useEffect(() => {
    const was = prev.current;
    prev.current = phase;

    const showOverlay = () => {
      if (!isTauri() || !anyLolModuleOn()) return;
      void (async () => {
        const info = await invoke<{ visible: boolean }>('overlay_state').catch(() => null);
        if (info?.visible) return; // already up (the player opened it): leave it to them
        await invoke('overlay_show');
        shownByUs.current = true;
      })().catch(() => undefined);
    };

    // App (re)started while a game is already running: don't jump between pages, but the overlay
    // (and with it the pop-ups) must still come up.
    if (was === null) {
      if (LOADING.has(phase)) showOverlay();
      return;
    }

    if (phase === 'ChampSelect' && was !== 'ChampSelect') {
      nav.current();
      openLiveDraft();
      return;
    }

    const entering = LOADING.has(phase) && !LOADING.has(was);
    if (entering) {
      nav.current();
      openLiveGame();
      // v2.2.0: a new match always starts click-through (clicks go to the game) until F9 unlocks the panels.
      if (isTauri()) void invoke('overlay_set_click_through', { enabled: true }).catch(() => undefined);
      showOverlay();
    } else if (OVER.has(phase) && LOADING.has(was) && shownByUs.current) {
      shownByUs.current = false;
      if (isTauri()) void invoke('overlay_hide').catch(() => undefined);
    }
  }, [phase]);
}
