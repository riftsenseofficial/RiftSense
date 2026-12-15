import { useEffect, useState } from 'react';
import { apiFetch } from '../coach/config';
import { ACTS } from './catalog/world';
import { previewAgentStats, previewLeaderboard, previewProfile } from './preview';
import type { AgentStatsResult, DataSource, LeaderboardResult, PlayerProfile, RankFilter, Region } from './types';

/**
 * VALORANT service layer (v2.8.0). Every section reads its data through `ValorantDataSource`:
 *
 *   preview  built-in realistic data (src/valorant/preview.ts), instant and offline
 *   remote   the RiftSense backend, `/api/v1/valorant/*` (backend/app/routers/valorant.py), which
 *            talks to the VALORANT API with the server-side production key
 *
 * The backend says which one it can serve on `/api/v1/valorant/status`. Until it answers
 * `source: "riot"` (key connected), the app stays on the preview data, so nothing flickers and
 * nothing breaks offline. A failed remote call falls back to preview for that request.
 */
export interface ValorantDataSource {
  readonly kind: DataSource;
  agentStats(rank: RankFilter, map: string | 'all'): Promise<AgentStatsResult>;
  leaderboard(region: Region, act: string): Promise<LeaderboardResult>;
  profile(gameName: string, tagLine: string, region: Region): Promise<PlayerProfile>;
}

export const previewSource: ValorantDataSource = {
  kind: 'preview',
  agentStats: async (rank, map) => previewAgentStats(rank, map),
  leaderboard: async (region, act) => previewLeaderboard(region, act),
  profile: async (name, tag, region) => previewProfile(name, tag, region),
};

async function getJson<T>(path: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await apiFetch(path, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

const q = encodeURIComponent;
export const remoteSource: ValorantDataSource = {
  kind: 'riot',
  agentStats: (rank, map) => getJson(`/api/v1/valorant/agents/stats?rank=${q(rank)}&map=${q(map)}`),
  leaderboard: (region, act) => getJson(`/api/v1/valorant/leaderboard?region=${q(region)}&act=${q(act)}`),
  profile: (name, tag, region) => getJson(`/api/v1/valorant/players/${q(name)}/${q(tag)}?region=${q(region)}`),
};

let active: Promise<ValorantDataSource> | null = null;
/** Asks the backend once per app start which source to use. */
export function dataSource(): Promise<ValorantDataSource> {
  active ??= getJson<{ source: DataSource }>('/api/v1/valorant/status')
    .then((s) => (s.source === 'riot' ? remoteSource : previewSource))
    .catch(() => previewSource);
  return active;
}

/** Runs one request on the active source, falling back to preview if the backend fails. */
async function load<T>(call: (src: ValorantDataSource) => Promise<T>): Promise<T> {
  const src = await dataSource();
  if (src.kind === 'preview') return call(previewSource);
  try {
    return await call(src);
  } catch {
    return call(previewSource);
  }
}

/** Shows `initial` (preview, synchronous) at once and swaps in the remote answer if there is one. */
function useValData<T>(key: string, initial: () => T, call: (src: ValorantDataSource) => Promise<T>): { data: T; loading: boolean } {
  const [state, setState] = useState<{ key: string; data: T; loading: boolean }>(() => ({ key, data: initial(), loading: true }));
  const current = state.key === key ? state : { key, data: initial(), loading: true };
  useEffect(() => {
    let alive = true;
    setState((s) => (s.key === key ? s : { key, data: initial(), loading: true }));
    void load(call).then((data) => alive && setState({ key, data, loading: false }));
    return () => {
      alive = false;
    };
    // `key` encodes every argument of `call`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data: current.data, loading: current.loading };
}

export function useAgentStats(rank: RankFilter, map: string | 'all') {
  return useValData(`stats:${rank}:${map}`, () => previewAgentStats(rank, map), (s) => s.agentStats(rank, map));
}

export function useLeaderboard(region: Region, act: string = ACTS[0]) {
  return useValData(`lb:${region}:${act}`, () => previewLeaderboard(region, act), (s) => s.leaderboard(region, act));
}

export function usePlayerProfile(gameName: string, tagLine: string, region: Region) {
  return useValData(`p:${gameName}#${tagLine}:${region}`, () => previewProfile(gameName, tagLine, region), (s) => s.profile(gameName, tagLine, region));
}

/** "Name#TAG" -> parts; null if it is not a Riot ID. */
export function parseRiotId(v: string): { gameName: string; tagLine: string } | null {
  const m = /^\s*([^#]{3,16})#([A-Za-z0-9]{2,5})\s*$/.exec(v);
  return m ? { gameName: m[1].trim(), tagLine: m[2] } : null;
}
