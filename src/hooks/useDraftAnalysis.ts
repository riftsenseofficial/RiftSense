import { useMemo } from 'react';
import { analyzeDraft } from '../engine/draftEngine';
import { generateAdaptiveBuild } from '../engine/buildGenerator';
import type { DraftAnalysis, DraftSession, Role } from '../engine/types';
import type { PoolEntry } from '../engine/championPool';
import type { Build } from '../types/build';
import { useDDragon } from './useDDragon';

/** Memoised `analyzeDraft` over a (real or simulated) session. Null until Data Dragon is ready. */
export function useDraftAnalysis(session: DraftSession | null, role: Role, pool?: PoolEntry[] | null): DraftAnalysis | null {
  const dd = useDDragon();
  return useMemo(() => (session && dd.ready ? analyzeDraft(session, dd, role, pool) : null), [session, dd, role, pool]);
}

/** Matchup-adjusted build for one champion; recomputed when the matchup or shard options change. */
export function useAdaptiveBuild(
  championId: number | null,
  analysis: DraftAnalysis | null,
  shardSlots: number[][] | null,
): Build | null {
  const dd = useDDragon();
  return useMemo(
    () => (championId && analysis && dd.ready ? generateAdaptiveBuild(championId, analysis, dd, { shardSlots }) : null),
    [championId, analysis, dd, shardSlots],
  );
}
