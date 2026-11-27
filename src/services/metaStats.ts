import { PROFILES } from '../engine/profiles';
import type { Role } from '../engine/types';

/**
 * Meta statistics (tier / win / pick / ban rate) for the Tier List tab.
 *
 * Riot's Data Dragon and public APIs do NOT publish aggregate win/pick/ban rates, so there are
 * two sources, and the UI always says which one is showing:
 *
 *  1. FEED   - a JSON file you host (or a community stats export converted to this shape) and
 *              paste into Tier List > Data source. Format below.
 *  2. SAMPLE - deterministic placeholder numbers derived from the curated champion profiles.
 *              They are a plausible-looking layout/test dataset, NOT real match statistics.
 *
 * Feed format (rank is optional; entries without one apply to every rank):
 *   {
 *     "patch": "26.23", "updated": "2026-11-25", "source": "my stats site",
 *     "entries": [
 *       { "champion": "Ahri", "role": "MIDDLE", "rank": "EMERALD_PLUS",
 *         "winRate": 52.1, "pickRate": 8.4, "banRate": 3.2, "tier": "S" }
 *     ]
 *   }
 *   "champion" = Data Dragon id ("MissFortune") or numeric key. "role" = TOP|JUNGLE|MIDDLE|BOTTOM|UTILITY
 *   (also accepts MID, ADC, BOT, SUPPORT). "tier" is optional: when missing it is computed from the
 *   numbers, relative to the other champions in the same role and rank.
 */

export type Tier = 'S+' | 'S' | 'A' | 'B';
export const TIERS: Tier[] = ['S+', 'S', 'A', 'B'];

export interface RankFilter {
  id: string;
  label: string;
  /** Sample data only: how skill brackets move win rates (higher ranks reward high-skill picks). */
  skill: number;
}
export const RANKS: RankFilter[] = [
  { id: 'ALL', label: 'All ranks', skill: 0 },
  { id: 'IRON_BRONZE', label: 'Iron - Bronze', skill: -1 },
  { id: 'SILVER_GOLD', label: 'Silver - Gold', skill: -0.4 },
  { id: 'PLATINUM_PLUS', label: 'Platinum+', skill: 0 },
  { id: 'EMERALD_PLUS', label: 'Emerald+', skill: 0.3 },
  { id: 'DIAMOND_PLUS', label: 'Diamond+', skill: 0.6 },
  { id: 'MASTER_PLUS', label: 'Master+', skill: 1 },
];

export interface MetaEntry {
  slug: string;
  role: Role;
  tier: Tier;
  winRate: number;
  pickRate: number;
  banRate: number;
}

export interface MetaDataset {
  entries: MetaEntry[];
  source: 'sample' | 'feed';
  label: string;
  patch?: string;
  updated?: string;
  /** Set when a feed was configured but could not be used (the sample is shown instead). */
  warning?: string;
}

// ---------------------------------------------------------------- feed URL setting

const FEED_KEY = 'riftsense:metaFeedUrl';
export function getFeedUrl(): string {
  try {
    return localStorage.getItem(FEED_KEY) ?? '';
  } catch {
    return '';
  }
}
export function setFeedUrl(url: string): void {
  try {
    if (url) localStorage.setItem(FEED_KEY, url);
    else localStorage.removeItem(FEED_KEY);
  } catch {
    /* storage unavailable: setting just won't persist */
  }
}

// ---------------------------------------------------------------- tiering

/** Relative tiers inside one (role, rank) group: top 8% S+, next 17% S, next 35% A, rest B. */
function assignTiers<T extends { winRate: number; pickRate: number; banRate: number }>(group: T[]): Map<T, Tier> {
  const score = (e: T) => e.winRate * 1.0 + Math.min(e.pickRate, 15) * 0.12 + Math.min(e.banRate, 30) * 0.05;
  const sorted = [...group].sort((a, b) => score(b) - score(a));
  const out = new Map<T, Tier>();
  sorted.forEach((e, i) => {
    const f = (i + 0.5) / sorted.length;
    out.set(e, f <= 0.08 ? 'S+' : f <= 0.25 ? 'S' : f <= 0.6 ? 'A' : 'B');
  });
  return out;
}

// ---------------------------------------------------------------- sample dataset

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295; // 0..1
}
const r1 = (n: number) => Math.round(n * 10) / 10;
const ROLE_POP: Record<Role, number> = { TOP: 1, JUNGLE: 1, MIDDLE: 1.05, BOTTOM: 1.1, UTILITY: 0.95 };

export function sampleMeta(rankId: string): MetaDataset {
  const rank = RANKS.find((r) => r.id === rankId) ?? RANKS[0]!;
  const raw: Omit<MetaEntry, 'tier'>[] = [];
  for (const [slug, p] of Object.entries(PROFILES)) {
    for (const role of p.roles) {
      const j = hash(`${slug}:${role}`) - 0.5; // role-stable jitter
      const jr = hash(`${slug}:${role}:${rank.id}`) - 0.5; // per-rank jitter
      // Hard-to-play champions (low power, high scaling) gain with rank, easy ones lose.
      const skillTilt = rank.skill * ((p.scaling - 3) * 0.35 - (p.power - 3) * 0.1);
      const winRate = 47.6 + p.power * 0.95 + j * 1.6 + jr * 0.5 + skillTilt;
      const pickRate = Math.max(0.4, (2.2 + hash(`${slug}:pr`) * 9) * ROLE_POP[role] * (role === p.roles[0] ? 1 : 0.55));
      const banRate = Math.max(0.1, (p.power - 2) * 2.4 + hash(`${slug}:br`) * 7 - 1.5);
      raw.push({ slug, role, winRate: r1(winRate), pickRate: r1(pickRate), banRate: r1(banRate) });
    }
  }
  const byRole = new Map<Role, typeof raw>();
  raw.forEach((e) => byRole.set(e.role, [...(byRole.get(e.role) ?? []), e]));
  const entries: MetaEntry[] = [];
  for (const group of byRole.values()) {
    const tiers = assignTiers(group);
    group.forEach((e) => entries.push({ ...e, tier: tiers.get(e) ?? 'B' }));
  }
  return { entries, source: 'sample', label: 'Sample meta (not live stats)' };
}

// ---------------------------------------------------------------- feed loader

interface RawEntry {
  champion?: string | number;
  role?: string;
  rank?: string;
  tier?: string;
  winRate?: number;
  pickRate?: number;
  banRate?: number;
}
interface RawFeed {
  patch?: string;
  updated?: string;
  source?: string;
  entries?: RawEntry[];
}

const ROLE_ALIAS: Record<string, Role> = {
  TOP: 'TOP', JUNGLE: 'JUNGLE', JG: 'JUNGLE', MIDDLE: 'MIDDLE', MID: 'MIDDLE', BOTTOM: 'BOTTOM', BOT: 'BOTTOM', ADC: 'BOTTOM', UTILITY: 'UTILITY', SUPPORT: 'UTILITY', SUP: 'UTILITY',
};
const TIER_ALIAS: Record<string, Tier> = { 'S+': 'S+', SPLUS: 'S+', S: 'S', A: 'A', B: 'B', C: 'B', D: 'B' };

const feedCache = new Map<string, { at: number; feed: RawFeed }>();
const FEED_TTL_MS = 30 * 60 * 1000;

/** Resolve a feed's "champion" field (slug or numeric key) to a Data Dragon slug. */
export type SlugResolver = (champion: string | number) => string | undefined;

export async function loadMeta(rankId: string, resolve: SlugResolver): Promise<MetaDataset> {
  const url = getFeedUrl().trim();
  if (!url) return sampleMeta(rankId);

  try {
    let hit = feedCache.get(url);
    if (!hit || Date.now() - hit.at > FEED_TTL_MS) {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 10_000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        hit = { at: Date.now(), feed: (await res.json()) as RawFeed };
        feedCache.set(url, hit);
      } finally {
        window.clearTimeout(timer);
      }
    }
    const feed = hit.feed;
    if (!feed || !Array.isArray(feed.entries)) throw new Error('missing "entries" array');

    const wanted = feed.entries.filter((e) => !e.rank || e.rank === rankId || (rankId === 'ALL' && !e.rank));
    // A feed with per-rank rows but nothing for this rank would otherwise render empty.
    const usable = wanted.length ? wanted : feed.entries.filter((e) => !e.rank || e.rank === 'ALL');
    const draft: { e: Omit<MetaEntry, 'tier'>; tier?: Tier }[] = [];
    for (const e of usable) {
      const slug = e.champion !== undefined ? resolve(e.champion) : undefined;
      const role = e.role ? ROLE_ALIAS[e.role.toUpperCase()] : undefined;
      if (!slug || !role || typeof e.winRate !== 'number') continue;
      draft.push({
        e: { slug, role, winRate: r1(e.winRate), pickRate: r1(e.pickRate ?? 0), banRate: r1(e.banRate ?? 0) },
        tier: e.tier ? TIER_ALIAS[e.tier.toUpperCase()] : undefined,
      });
    }
    if (!draft.length) throw new Error('no usable entries (check champion / role / winRate fields)');

    const byRole = new Map<Role, typeof draft>();
    draft.forEach((d) => byRole.set(d.e.role, [...(byRole.get(d.e.role) ?? []), d]));
    const entries: MetaEntry[] = [];
    for (const group of byRole.values()) {
      const tiers = assignTiers(group.map((g) => g.e));
      group.forEach((g) => entries.push({ ...g.e, tier: g.tier ?? tiers.get(g.e) ?? 'B' }));
    }
    return { entries, source: 'feed', label: feed.source ? `Feed: ${feed.source}` : 'Custom feed', patch: feed.patch, updated: feed.updated };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ...sampleMeta(rankId), warning: `Feed unavailable (${msg}). Showing the sample dataset instead.` };
  }
}
