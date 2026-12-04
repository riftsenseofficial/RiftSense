import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { analyzeMatch, type MatchAnalysis } from '../engine/postMatchEngine';
import { isTauri } from '../lib/tauri';
import { riotCall, timelinePath } from '../services/playerApi';
import type { MatchSummary, MatchTimeline } from '../types/match';

export interface AnalysisState {
  /** The match with the full roster when the detail call worked, else the list entry. */
  match: MatchSummary | null;
  analysis: MatchAnalysis | null;
  loading: boolean;
}

/** Match-V5 id ("EUW1_123") of a League client game, when the client told us its platform. */
export const matchV5Id = (m: MatchSummary): string | null =>
  m.platformId && m.gameId ? `${m.platformId.toUpperCase()}_${m.gameId}` : null;

const hasFrames = (t: MatchTimeline | null | undefined): t is MatchTimeline =>
  Boolean(t && (t.frames.length > 1 || t.events.length > 0));

/**
 * Timeline of one game. v2.1.1: Riot Match-V5 timeline first (RiftSense API, or the app's own Riot
 * key), the League client's copy as fallback. Null when neither answers.
 */
async function loadTimeline(entry: MatchSummary, live: boolean): Promise<MatchTimeline | null> {
  const id = matchV5Id(entry);
  if (id) {
    try {
      const t = await riotCall<MatchTimeline>(timelinePath(id, entry.participantId), 'riot_match_timeline', {
        matchId: id,
        participantId: entry.participantId,
      });
      if (hasFrames(t)) return t;
    } catch {
      /* no key / offline / rate limited: the League client below */
    }
  }
  if (live && isTauri()) {
    try {
      const t = await invoke<MatchTimeline | null>('get_match_timeline', { gameId: entry.gameId, participantId: entry.participantId });
      if (hasFrames(t)) return t;
    } catch {
      /* best effort */
    }
  }
  return null;
}

/**
 * Loads the detail + timeline for one game and runs the engine. Both extra calls are best effort:
 * if either fails the engine falls back to the summary-based estimate.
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
    if (!isTauri() || (!live && !matchV5Id(entry))) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const [d, t] = await Promise.allSettled([
        live ? invoke<MatchSummary>('get_match_detail', { gameId: id }) : Promise.reject(new Error('offline')),
        loadTimeline(entry, live),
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
