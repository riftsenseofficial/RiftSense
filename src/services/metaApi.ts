import { useEffect, useState, useSyncExternalStore } from 'react';
import { COACH_API_URL } from '../coach/config';
import { fetchOpggBuild, fetchOpggTierList, type OpggBuild } from './opgg';
import type { PatchEntry, PatchGame } from './patchNotes';

/**
 * Public meta data. First source: OP.GG's public champion statistics (services/opgg.ts, read
 * through Rust), which works in the installed app with no server and no Riot key. Second source,
 * when OP.GG can't be reached: the RiftSense backend (backend/app/routers/meta_public.py):
 *  - the tier list per role, computed from ranked solo games of Challenger / Grandmaster players
 *    that the backend samples from the Riot API (real numbers, never placeholders), and
 *  - a short tip for one patch change (generated on the server, cached per change).
 * No login is needed. When the backend isn't running, callers get null and the UI says so.
 */

export type MetaRole = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY';
export const META_ROLES: MetaRole[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
export const META_ROLE_LABEL: Record<MetaRole, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };

export type Tier = 'S+' | 'S' | 'A' | 'B' | 'C' | 'D';
export const TIERS: Tier[] = ['S+', 'S', 'A', 'B', 'C', 'D'];

export interface TierEntry {
  champion: string;
  champion_key: number;
  games: number;
  wins: number;
  win_rate: number;
  pick_rate: number;
  ban_rate: number;
  score: number;
  tier: Tier;
  /** Champion keys this one struggles against most in its role (from the same source). */
  counters?: number[];
}

/** Game modes with their own tier list (backend META_MODES). Ranked is split by role. */
export type MetaMode = 'ranked' | 'aram' | 'aram_mayhem' | 'urf' | 'arena' | 'arena_3v3';
export const META_MODES: { id: MetaMode; label: string }[] = [
  { id: 'ranked', label: 'Ranked Solo/Duo' },
  { id: 'aram', label: 'ARAM' },
  { id: 'aram_mayhem', label: 'ARAM Mayhem' },
  { id: 'urf', label: 'URF / ARURF' },
  { id: 'arena', label: 'Arena' },
  { id: 'arena_3v3', label: 'Arena 3v3' },
];

export interface TierList {
  mode?: MetaMode;
  /** False when the server has no queue for this mode yet. */
  available?: boolean;
  patch: string | null;
  display_patch: string | null;
  games: number;
  platforms: string[];
  sample_ok: boolean;
  min_games: number;
  source: string;
  /** Ranked: TOP..UTILITY. Other modes: a single "ALL" list. */
  roles: Record<string, TierEntry[]>;
  champion_roles: Record<string, MetaRole[]>;
}

export interface PatchTip {
  title: string;
  text: string;
  /** gemini = generated text; rules = built from the numbers; local = backend offline. */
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
const TIER_REFRESH_MS = 10 * 60 * 1000;
const tierKey = (mode: MetaMode) => (mode === 'ranked' ? 'riftsense:meta-tierlist:v1' : `riftsense:meta-tierlist:${mode}:v1`);

function cachedTier(mode: MetaMode): { data: TierList; at: number } | null {
  try {
    const raw = localStorage.getItem(tierKey(mode));
    const p = raw ? (JSON.parse(raw) as { data: TierList; at: number }) : null;
    return p && p.data && typeof p.at === 'number' && p.data.roles ? p : null;
  } catch {
    return null;
  }
}

interface ModeStore {
  state: TierState;
  at: number;
  job: Promise<void> | null;
}
const stores = new Map<MetaMode, ModeStore>();
const tierListeners = new Set<() => void>();
function store(mode: MetaMode): ModeStore {
  let st = stores.get(mode);
  if (!st) {
    const boot = cachedTier(mode);
    st = { state: { status: boot ? 'ready' : 'idle', data: boot?.data ?? null }, at: boot?.at ?? 0, job: null };
    stores.set(mode, st);
  }
  return st;
}
const setTier = (mode: MetaMode, next: TierState) => {
  store(mode).state = next;
  tierListeners.forEach((l) => l());
};

export function loadTierList(force = false, mode: MetaMode = 'ranked'): Promise<void> {
  const st = store(mode);
  if (st.job) return st.job;
  if (!force && st.state.data && Date.now() - st.at < TIER_REFRESH_MS) return Promise.resolve();
  if (!st.state.data) setTier(mode, { status: 'loading', data: null });
  st.job = (async () => {
    const data = (await fetchOpggTierList(mode)) ?? (await call<TierList>(`/api/v1/meta/tierlist?mode=${mode}`));
    if (data) {
      st.at = Date.now();
      try {
        localStorage.setItem(tierKey(mode), JSON.stringify({ data, at: st.at }));
      } catch {
        /* ignore */
      }
      setTier(mode, { status: 'ready', data });
    } else {
      // Offline: keep the last real list if we have one (it says which patch it is).
      const cur = store(mode).state;
      setTier(mode, cur.data ? { ...cur, status: 'ready' } : { status: 'offline', data: null });
    }
    st.job = null;
  })();
  return st.job;
}

export function useTierList(mode: MetaMode = 'ranked'): TierState & { reload: () => void } {
  const s = useSyncExternalStore(
    (l) => {
      tierListeners.add(l);
      return () => tierListeners.delete(l);
    },
    () => store(mode).state,
    () => store(mode).state,
  );
  useEffect(() => {
    void loadTierList(false, mode);
  }, [mode]);
  return { ...s, reload: () => void loadTierList(true, mode) };
}

// ------------------------------------------------------------------------------- build stats

export interface StatRow {
  games: number;
  wins: number;
  win_rate: number;
  pick_rate: number;
  score: number;
}
export interface BuildStats {
  champion_key: number;
  role: MetaRole | null;
  patch: string | null;
  display_patch: string | null;
  games: number;
  wins: number;
  min_games: number;
  spells: (StatRow & { ids: [number, number] })[];
  runes: (StatRow & { primary_style: number; sub_style: number; perks: number[] })[];
  /** Per item: games that finished with it (the app picks boots / legendaries with Data Dragon). */
  items: (StatRow & { id: number })[];
}

const buildMemo = new Map<string, { at: number; job: Promise<BuildStats | null> }>();

/**
 * Real spells / rune pages / items of one champion in ranked solo: OP.GG (Emerald+, works without
 * a server), else the RiftSense backend (Challenger + GM). null when neither has the champion.
 */
export function fetchBuildStats(championKey: number, role: MetaRole | null): Promise<BuildStats | OpggBuild | null> {
  const key = `${championKey}:${role ?? ''}`;
  const hit = buildMemo.get(key);
  if (hit && Date.now() - hit.at < TIER_REFRESH_MS) return hit.job;
  const job = (async () =>
    (await fetchOpggBuild(championKey, role)) ??
    (await call<BuildStats>(`/api/v1/meta/builds?champion_key=${championKey}${role ? `&role=${role}` : ''}`)))();
  buildMemo.set(key, { at: Date.now(), job });
  job.then((b) => b === null && buildMemo.delete(key));
  return job;
}

export const isOpggBuild = (b: BuildStats | null | undefined): b is OpggBuild => Boolean(b && 'source' in b && 'core' in b);

export function useBuildStats(championKey: number | null, role: MetaRole | null): BuildStats | OpggBuild | null {
  const [stats, setStats] = useState<{ key: string; data: BuildStats | OpggBuild | null }>({ key: '', data: null });
  const key = championKey ? `${championKey}:${role ?? ''}` : '';
  useEffect(() => {
    if (!championKey) return;
    let alive = true;
    void fetchBuildStats(championKey, role).then((data) => alive && setStats({ key, data }));
    return () => {
      alive = false;
    };
  }, [championKey, role, key]);
  return stats.key === key ? stats.data : null;
}

// ------------------------------------------------------------------------------------ patch tips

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

// ------------------------------------------------------------------------------- table rows

/** One tier list line in the shape the app's tables use (percentages 0-100). */
export interface MetaRow {
  slug: string;
  championKey: number;
  /** Ranked: the role. Other modes: 'ALL'. */
  role: MetaRole | 'ALL';
  tier: Tier;
  winRate: number;
  pickRate: number;
  banRate: number;
  games: number;
  counters?: number[];
}

export function tierRows(data: TierList | null): MetaRow[] {
  if (!data) return [];
  const out: MetaRow[] = [];
  for (const [role, list] of Object.entries(data.roles)) {
    for (const e of list ?? []) {
      out.push({
        slug: e.champion,
        championKey: e.champion_key,
        role: role as MetaRow['role'],
        tier: e.tier,
        winRate: e.win_rate * 100,
        pickRate: e.pick_rate * 100,
        banRate: e.ban_rate * 100,
        games: e.games,
        counters: e.counters,
      });
    }
  }
  return out;
}
