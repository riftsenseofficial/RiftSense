import { useCallback, useEffect, useState } from 'react';
import { useSearchNav } from '../state/searchNav';
import type { View } from '../types';

interface NavState {
  stack: View[];
  index: number;
}

const VIEW_KEY = 'riftsense:view';
const VIEWS: View[] = ['home', 'live', 'champions', 'history', 'overlays', 'settings', 'tft', 'player', 'valorant', 'coach'];

function savedView(): View | null {
  try {
    const v = sessionStorage.getItem(VIEW_KEY) ?? localStorage.getItem(VIEW_KEY);
    // v2.2 saved 'lol' for the old combined League page: its closest v2.3 view is Live Game.
    if (v === 'lol') return 'live';
    return VIEWS.includes(v as View) ? (v as View) : null;
  } catch {
    return null;
  }
}

/**
 * Minimal in-app navigation with history, so the title bar back / forward arrows work.
 * The current page is remembered, so a reload (or a dev-mode restart) reopens it instead of Home.
 */
export function useNavigation(initial: View = 'home') {
  const [state, setState] = useState<NavState>(() => {
    const v = savedView();
    return v && v !== initial ? { stack: [initial, v], index: 1 } : { stack: [initial], index: 0 };
  });
  const view = state.stack[state.index];
  useEffect(() => {
    try {
      sessionStorage.setItem(VIEW_KEY, view);
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* storage disabled: just don't remember */
    }
  }, [view]);

  const navigate = useCallback((next: View) => {
    setState((s) => {
      if (s.stack[s.index] === next) return s;
      const stack = [...s.stack.slice(0, s.index + 1), next];
      return { stack, index: stack.length - 1 };
    });
  }, []);

  // Any "open this player" (title bar search, loading screen card, post-game scoreboard) shows the Player page.
  const { playerToken } = useSearchNav();
  useEffect(() => {
    if (playerToken > 0) navigate('player');
  }, [playerToken, navigate]);

  const back = useCallback(() => {
    setState((s) => (s.index > 0 ? { ...s, index: s.index - 1 } : s));
  }, []);

  const forward = useCallback(() => {
    setState((s) => (s.index < s.stack.length - 1 ? { ...s, index: s.index + 1 } : s));
  }, []);

  return {
    view,
    navigate,
    back,
    forward,
    canBack: state.index > 0,
    canForward: state.index < state.stack.length - 1,
  };
}
