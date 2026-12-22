import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useLcu } from '../context/LcuContext';
import { isTauri } from '../lib/tauri';
import { buildPool, loadPoolSettings, type PlayerPool } from '../engine/championPool';
import type { Role } from '../engine/types';
import type { MatchSummary } from '../types/match';
import { tierRows, useTierList } from '../services/metaApi';
import { useDDragon } from './useDDragon';

/**
 * v2.11.0 Your champion pool (engine/championPool.ts) from the League client's match history:
 * up to MAX_GAMES games of the last `days` days, read once per app run and again after each game.
 *
 * status: 'offline' = no League client (no history, so no pick suggestions), 'loading', 'ready'.
 */
export type PoolStatus = 'offline' | 'loading' | 'ready';

const PAGE = 50;
const MAX_GAMES = 200;

/** Shared by every screen: the history is read once, not per component. */
let cache: { at: number; matches: MatchSummary[] } | null = null;
let inflight: Promise<MatchSummary[]> | null = null;
const subscribers = new Set<() => void>();

async function readHistory(days: number): Promise<MatchSummary[]> {
  const since = Date.now() - days * 86_400_000;
  const out: MatchSummary[] = [];
  for (let beg = 0; beg < MAX_GAMES; beg += PAGE) {
    const page = await invoke<MatchSummary[]>('get_recent_matches', { count: PAGE, beg });
    out.push(...page);
    // A short page or a game older than the window: nothing older is needed.
    if (page.length < PAGE || page.some((m) => m.createdAt < since)) break;
  }
  return out;
}

function load(days: number, force = false): Promise<MatchSummary[]> {
  if (cache && !force) return Promise.resolve(cache.matches);
  if (inflight) return inflight;
  inflight = readHistory(days)
    .then((matches) => {
      cache = { at: Date.now(), matches };
      subscribers.forEach((f) => f());
      return matches;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function usePlayerPool(): { status: PoolStatus; pool: PlayerPool | null } {
  const lcu = useLcu();
  const live = isTauri() && lcu.status === 'connected';
  const dd = useDDragon();
  const tl = useTierList('ranked');
  const settings = useMemo(() => loadPoolSettings(), []);
  const [matches, setMatches] = useState<MatchSummary[] | null>(cache?.matches ?? null);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    const update = () => { if (alive && cache) setMatches(cache.matches); };
    subscribers.add(update);
    load(settings.days).then(update).catch(() => { if (alive) setMatches((m) => m ?? []); });
    // A finished game changes your record: read again once the client has it.
    let un: (() => void) | null = null;
    void listen('lcu:match-ended', () => {
      window.setTimeout(() => void load(settings.days, true).catch(() => undefined), 6000);
    }).then((u) => { if (!alive) u(); else un = u; });
    return () => { alive = false; subscribers.delete(update); un?.(); };
  }, [live, settings.days]);

  const pool = useMemo(() => {
    if (!matches) return null;
    const meta = tierRows(tl.data);
    const base = (championId: number, role: Role) => {
      const c = dd.champion(championId);
      const row = c ? meta.find((r) => r.slug === c.id && r.role === role) : undefined;
      return row ? row.winRate : null;
    };
    return buildPool(matches, Date.now(), settings, base);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, tl.data, settings, dd.ready, dd.version]);

  const status: PoolStatus = !live ? 'offline' : pool ? 'ready' : 'loading';
  return { status, pool: live ? pool : null };
}
