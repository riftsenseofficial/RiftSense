import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useLcu } from '../context/LcuContext';
import { mockMatches } from '../data/mockMatches';
import { isTauri } from '../lib/tauri';
import type { MatchEnded, MatchSummary } from '../types/match';

export interface MatchHistory {
  matches: MatchSummary[];
  /** true = demo data (League client not connected / browser dev) */
  isDemo: boolean;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/**
 * Recent games from the League client (`get_recent_matches`), refreshed when a game ends.
 * Without a connected client it serves a clearly flagged demo set, so the screens always work.
 */
export function useMatchHistory(count = 20): MatchHistory {
  const lcu = useLcu();
  const live = isTauri() && lcu.status === 'connected';
  const [matches, setMatches] = useState<MatchSummary[]>(() => mockMatches());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (!live) {
      setMatches(mockMatches());
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const list = await invoke<MatchSummary[]>('get_recent_matches', { count });
      if (alive.current) { setMatches(list); setError(null); }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [live, count]);

  useEffect(() => { void refresh(); }, [refresh]);

  // A game just ended: the client needs a few seconds before the game shows up in the history.
  useEffect(() => {
    if (!live) return;
    let un: (() => void) | null = null;
    let cancelled = false;
    void listen<MatchEnded>('lcu:match-ended', async (e) => {
      for (let i = 0; i < 5; i++) {
        await wait(i === 0 ? 1500 : 3000);
        if (cancelled) return;
        try {
          const list = await invoke<MatchSummary[]>('get_recent_matches', { count });
          if (!alive.current) return;
          setMatches(list);
          if (e.payload.gameId === null || list.some((m) => m.gameId === e.payload.gameId)) return;
        } catch {
          /* try again */
        }
      }
    }).then((u) => { if (cancelled) u(); else un = u; });
    return () => { cancelled = true; un?.(); };
  }, [live, count]);

  return { matches, isDemo: !live, loading, error, refresh };
}

/** Latest finished game (for the "AI Review ready" toast). */
export function useMatchEnded(): { ended: MatchEnded | null; dismiss: () => void } {
  const [ended, setEnded] = useState<MatchEnded | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | null = null;
    let cancelled = false;
    void listen<MatchEnded>('lcu:match-ended', (e) => setEnded(e.payload)).then((u) => { if (cancelled) u(); else un = u; });
    return () => { cancelled = true; un?.(); };
  }, []);
  return { ended, dismiss: () => setEnded(null) };
}
