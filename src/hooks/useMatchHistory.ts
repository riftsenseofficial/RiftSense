import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useLcu } from '../context/LcuContext';
import { isTauri } from '../lib/tauri';
import type { MatchEnded, MatchSummary } from '../types/match';

export interface MatchHistory {
  matches: MatchSummary[];
  /** true = League client not connected (the list is then empty) */
  offline: boolean;
  loading: boolean;
  /** More games of this season may exist ("Load more"). */
  more: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
}

/** First day of the current season (epoch ms): older games are not part of the history. */
const SEASON_START_MS = 1767830400 * 1000;
const inSeason = (list: MatchSummary[]) => list.filter((m) => m.createdAt >= SEASON_START_MS);

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/**
 * This season's games from the League client (`get_recent_matches`), refreshed when a game ends,
 * with "Load more" for older pages. Without a connected client the list is empty.
 */
export function useMatchHistory(count = 20): MatchHistory {
  const lcu = useLcu();
  const live = isTauri() && lcu.status === 'connected';
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  /** Games requested so far (season filter can hide some): the next page starts here. */
  const fetched = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    if (!live) {
      setMatches([]);
      setMore(false);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const list = await invoke<MatchSummary[]>('get_recent_matches', { count });
      fetched.current = count;
      const season = inSeason(list);
      if (alive.current) { setMatches(season); setMore(list.length >= count && season.length === list.length); setError(null); }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [live, count]);

  useEffect(() => { void refresh(); }, [refresh]);

  const loadMore = useCallback(async () => {
    if (!live || loading) return;
    setLoading(true);
    try {
      const page = await invoke<MatchSummary[]>('get_recent_matches', { count, beg: fetched.current });
      fetched.current += count;
      const season = inSeason(page);
      if (!alive.current) return;
      setMatches((cur) => {
        const seen = new Set(cur.map((m) => m.gameId));
        return [...cur, ...season.filter((m) => !seen.has(m.gameId))];
      });
      // A short page or a game from last season: nothing older belongs to this season.
      setMore(page.length >= count && season.length === page.length);
      setError(null);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [live, loading, count]);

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
          fetched.current = count;
          setMatches(inSeason(list));
          setMore(list.length >= count);
          if (e.payload.gameId === null || list.some((m) => m.gameId === e.payload.gameId)) return;
        } catch {
          /* try again */
        }
      }
    }).then((u) => { if (cancelled) u(); else un = u; });
    return () => { cancelled = true; un?.(); };
  }, [live, count]);

  return { matches, offline: !live, loading, more, error, refresh, loadMore };
}

/** Latest finished game (for the "Match review ready" toast). */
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
