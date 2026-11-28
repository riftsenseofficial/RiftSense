import { useEffect, useSyncExternalStore } from 'react';
import { COACH_API_URL } from '../coach/config';
import type { PatchEntry, PatchGame } from './patchNotes';

/**
 * Public meta data from the RiftSense backend (backend/app/routers/meta_public.py):
 *  - the tier list per role, computed from ranked solo games of Challenger / Grandmaster players
 *    that the backend samples from the Riot API (real numbers, never placeholders), and
 *  - a short AI tip for one patch change (Gemini on the server, cached per change).
 * No login is needed. When the backend isn't running, callers get null and the UI says so.
 */

export type MetaRole = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY';
export const META_ROLES: MetaRole[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
export const META_ROLE_LABEL: Record<MetaRole, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };

export interface TierEntry {
  champion: string;
  champion_key: number;
  games: number;
  wins: number;
  win_rate: number;
  pick_rate: number;
  ban_rate: number;
  score: number;
  tier: 'S+' | 'S' | 'A' | 'B';
}

export interface TierList {
  patch: string | null;
  display_patch: string | null;
  games: number;
  platforms: string[];
  sample_ok: boolean;
  min_games: number;
  source: string;
  roles: Record<MetaRole, TierEntry[]>;
  champion_roles: Record<string, MetaRole[]>;
}

export interface PatchTip {
  title: string;
  text: string;
  /** gemini = AI text; rules = built from the numbers (no AI available); local = backend offline. */
  source: 'gemini' | 'rules' | 'local';
}

async function call<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const res = await fetch(`${COACH_API_URL}${path}`, init);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null; // backend not running
  }
}

// ------------------------------------------------------------------------------- tier list store

interface TierState {
  status: 'idle' | 'loading' | 'ready' | 'offline';
  data: TierList | null;
}
const TIER_KEY = 'riftsense:meta-tierlist:v1';
const TIER_REFRESH_MS = 10 * 60 * 1000;

function cachedTier(): { data: TierList; at: number } | null {
  try {
    const raw = localStorage.getItem(TIER_KEY);
    const p = raw ? (JSON.parse(raw) as { data: TierList; at: number }) : null;
    return p && p.data && typeof p.at === 'number' && p.data.roles ? p : null;
  } catch {
    return null;
  }
}

const boot = cachedTier();
let tierState: TierState = { status: boot ? 'ready' : 'idle', data: boot?.data ?? null };
let tierAt = boot?.at ?? 0;
let tierJob: Promise<void> | null = null;
const tierListeners = new Set<() => void>();
const setTier = (next: TierState) => {
  tierState = next;
  tierListeners.forEach((l) => l());
};

export function loadTierList(force = false): Promise<void> {
  if (tierJob) return tierJob;
  if (!force && tierState.data && Date.now() - tierAt < TIER_REFRESH_MS) return Promise.resolve();
  if (!tierState.data) setTier({ status: 'loading', data: null });
  tierJob = (async () => {
    const data = await call<TierList>('/api/v1/meta/tierlist');
    if (data) {
      tierAt = Date.now();
      try {
        localStorage.setItem(TIER_KEY, JSON.stringify({ data, at: tierAt }));
      } catch {
        /* ignore */
      }
      setTier({ status: 'ready', data });
    } else {
      // Offline: keep the last real list if we have one (it says which patch it is).
      setTier(tierState.data ? { ...tierState, status: 'ready' } : { status: 'offline', data: null });
    }
    tierJob = null;
  })();
  return tierJob;
}

export function useTierList(): TierState & { reload: () => void } {
  const s = useSyncExternalStore(
    (l) => {
      tierListeners.add(l);
      return () => tierListeners.delete(l);
    },
    () => tierState,
    () => tierState,
  );
  useEffect(() => {
    void loadTierList();
  }, []);
  return { ...s, reload: () => void loadTierList(true) };
}

// ------------------------------------------------------------------------------------ AI tips

const tipMemo = new Map<string, Promise<PatchTip>>();

/** Plain tip from the parsed numbers, used only when the backend can't be reached. */
function localTip(entry: PatchEntry): PatchTip {
  const line = entry.groups.flatMap((g) => g.lines).find((l) => l.explain && l.verdict !== 'neutral');
  const verdict = entry.tag === 'buff' ? 'stronger' : entry.tag === 'nerf' ? 'weaker' : entry.tag === 'new' ? 'new' : 'changed';
  return {
    title: `${entry.name} is ${verdict}`,
    text: line?.explain ?? entry.summary ?? entry.context ?? 'See the exact numbers below.',
    source: 'local',
  };
}

export function fetchPatchTip(game: PatchGame, patch: string, entry: PatchEntry): Promise<PatchTip> {
  const key = `${game}:${patch}:${entry.id}`;
  const hit = tipMemo.get(key);
  if (hit) return hit;
  const changes = entry.groups
    .flatMap((g) => g.lines.map((l) => ({ group: g.title.slice(0, 80) || null, attr: (l.attr || l.text).slice(0, 100), before: l.before?.slice(0, 160) ?? null, after: l.after?.slice(0, 160) ?? null })))
    .slice(0, 15);
  const job = (async () => {
    if (!changes.length) return localTip(entry);
    const kind = entry.kind === 'other' ? (game === 'tft' ? 'unit' : 'other') : game === 'tft' && entry.kind === 'champion' ? 'unit' : entry.kind;
    const tip = await call<PatchTip>('/api/v1/meta/patch-tip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game, patch, name: entry.name.slice(0, 40), kind, tag: entry.tag, changes }),
    });
    return tip ?? localTip(entry);
  })();
  tipMemo.set(key, job);
  job.then((t) => t.source === 'local' && tipMemo.delete(key)); // retry next time if the backend was down
  return job;
}

export const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
