import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Per-game "marks" (id -> game time), e.g. "Flash used at 12:31" or "relic taken at 4:02".
 * Kept in sessionStorage so an overlay reload mid game keeps them, and wiped when a new game
 * starts (the game clock jumps back). Countdowns are computed from the game clock the Live Client
 * sends every second, so no module needs a timer of its own.
 */
const MARKS_EVENT = 'rs-game-marks';

export function useGameMarks(storeKey: string, gameTime: number | undefined) {
  const load = (): { start?: number; marks: Record<string, number> } => {
    try {
      const raw = sessionStorage.getItem(storeKey);
      if (raw) return JSON.parse(raw) as { start?: number; marks: Record<string, number> };
    } catch {
      /* ignore */
    }
    return { marks: {} };
  };
  const [state, setState] = useState(load);
  const timeRef = useRef(gameTime ?? 0);
  timeRef.current = gameTime ?? 0;

  useEffect(() => {
    if (gameTime === undefined) return;
    const start = Date.now() / 1000 - gameTime;
    setState((s) => (s.start === undefined ? { ...s, start } : Math.abs(s.start - start) > 300 ? { start, marks: {} } : s));
  }, [gameTime]);

  useEffect(() => {
    try {
      const json = JSON.stringify(state);
      if (sessionStorage.getItem(storeKey) === json) return;
      sessionStorage.setItem(storeKey, json);
      // v2.5.0: two widgets can share one key (ARAM Health Timers panel + Health Relic pills).
      window.dispatchEvent(new CustomEvent(MARKS_EVENT, { detail: storeKey }));
    } catch {
      /* ignore */
    }
  }, [storeKey, state]);

  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== storeKey) return;
      const next = load();
      setState((s) => (JSON.stringify(s) === JSON.stringify(next) ? s : next));
    };
    window.addEventListener(MARKS_EVENT, on);
    return () => window.removeEventListener(MARKS_EVENT, on);
  }, [storeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Mark `id` now; marking it again while it is still running takes the mark back. */
  const toggle = useCallback((id: string, runningUntil?: number) => {
    setState((s) => {
      const marks = { ...s.marks };
      if (runningUntil !== undefined && runningUntil > timeRef.current) delete marks[id];
      else marks[id] = timeRef.current;
      return { ...s, marks };
    });
  }, []);

  return { marks: state.marks, toggle };
}
