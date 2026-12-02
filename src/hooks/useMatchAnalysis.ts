import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { analyzeMatch, type MatchAnalysis } from '../engine/postMatchEngine';
import { isTauri } from '../lib/tauri';
import type { MatchSummary, MatchTimeline } from '../types/match';

export interface AnalysisState {
  /** The match with the full roster when the detail call worked, else the list entry. */
  match: MatchSummary | null;
  analysis: MatchAnalysis | null;
  loading: boolean;
}

/**
 * Loads the detail + timeline for one game (when the League client is connected) and runs the engine.
 * Both extra calls are best effort: if either fails the engine falls back to the summary-based estimate.
 */
export function useMatchAnalysis(entry: MatchSummary | null, live: boolean, tier: string | null): AnalysisState {
  const [detail, setDetail] = useState<MatchSummary | null>(null);
  const [timeline, setTimeline] = useState<MatchTimeline | null>(null);
  const [loading, setLoading] = useState(false);
  const id = entry?.gameId ?? null;

  useEffect(() => {
    setDetail(null);
    setTimeline(null);
    // A load cancelled by switching games must not leave "Loading timeline…" on screen.
    setLoading(false);
    if (!entry || id === null) return;
    if (!live || !isTauri()) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const [d, t] = await Promise.allSettled([
        invoke<MatchSummary>('get_match_detail', { gameId: id }),
        invoke<MatchTimeline | null>('get_match_timeline', { gameId: id, participantId: entry.participantId }),
      ]);
      if (cancelled) return;
      if (d.status === 'fulfilled') setDetail(d.value);
      if (t.status === 'fulfilled') setTimeline(t.value);
      setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, live]);

  const match = detail ?? entry;
  const analysis = useMemo(() => (match ? analyzeMatch(match, { timeline, tier }) : null), [match, timeline, tier]);
  return { match, analysis, loading };
}
