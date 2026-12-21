import type { MatchSummary } from '../types/match.ts';
import type { Role } from './types.ts';

/**
 * v2.11.0 Your champion pool: champion select (and Home) only ever suggest champions YOU play and
 * win with, from your own match history (League client). Never a champion you haven't played, never
 * one with a poor win rate on it.
 *
 * A champion is in your pool for a role when, in the last `days` days of Summoner's Rift PvP games
 * (`queues`, remakes left out), you played it in that role at least `minGames` times AND its
 * win rate pulled towards the champion's normal win rate (Bayes: `prior` games worth of the base
 * rate, so 3-0 is not "100 %") is at least `minWr` percent.
 *
 * The numbers are defaults the user can change (localStorage `riftsense.poolSettings`).
 */

export interface PoolSettings {
  minGames: number;
  days: number;
  /** Percent, after the Bayes pull. */
  minWr: number;
  /** Games worth of the base win rate added to your own record. */
  prior: number;
  /** 420 Ranked Solo/Duo, 440 Ranked Flex, 400 Normal Draft, 490 Quickplay. */
  queues: number[];
}

export const DEFAULT_POOL: PoolSettings = { minGames: 5, days: 90, minWr: 48, prior: 15, queues: [420, 440, 400, 490] };

const KEY = 'riftsense.poolSettings';

export function loadPoolSettings(): PoolSettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return DEFAULT_POOL;
    const v = JSON.parse(raw) as Partial<PoolSettings>;
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    return {
      minGames: Math.max(1, num(v.minGames, DEFAULT_POOL.minGames)),
      days: Math.max(7, num(v.days, DEFAULT_POOL.days)),
      minWr: num(v.minWr, DEFAULT_POOL.minWr),
      prior: Math.max(0, num(v.prior, DEFAULT_POOL.prior)),
      queues: Array.isArray(v.queues) && v.queues.length ? v.queues.filter((q) => typeof q === 'number') : DEFAULT_POOL.queues,
    };
  } catch {
    return DEFAULT_POOL;
  }
}

export interface PoolEntry {
  championId: number;
  role: Role;
  games: number;
  wins: number;
  /** Raw win rate, percent. */
  wr: number;
  /** Win rate pulled towards the base rate, percent (the number the rules use). */
  shrunkWr: number;
  /** Passes minGames and minWr. */
  eligible: boolean;
}

export interface PlayerPool {
  settings: PoolSettings;
  /** Games inside the window that counted. */
  counted: number;
  /** Per role, best first (eligible first, then by shrunk win rate). */
  byRole: Map<Role, PoolEntry[]>;
}

const ROLES: Role[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const DAY_MS = 86_400_000;

/** Bayes pull: `prior` games of `basePct` added to your record. */
export function shrunkWinRate(wins: number, games: number, basePct: number, prior: number): number {
  const p = (wins + (prior * basePct) / 100) / (games + prior);
  return Math.round(p * 1000) / 10;
}

/**
 * Pure. `baseWr(championId, role)` is the champion's normal win rate in percent when known (meta),
 * else 50 is used.
 */
export function buildPool(
  matches: MatchSummary[],
  nowMs: number,
  s: PoolSettings = DEFAULT_POOL,
  baseWr: (championId: number, role: Role) => number | null = () => null,
): PlayerPool {
  const since = nowMs - s.days * DAY_MS;
  const seen = new Set<string>();
  const tally = new Map<string, { championId: number; role: Role; games: number; wins: number }>();
  let counted = 0;
  for (const m of matches) {
    if (m.remake || m.createdAt < since || !s.queues.includes(m.queueId)) continue;
    const role = m.lane as Role;
    if (!ROLES.includes(role) || !m.championId) continue;
    const id = `${m.platformId ?? ''}_${m.gameId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    counted++;
    const k = `${m.championId}|${role}`;
    const t = tally.get(k) ?? { championId: m.championId, role, games: 0, wins: 0 };
    t.games++;
    if (m.win) t.wins++;
    tally.set(k, t);
  }
  const byRole = new Map<Role, PoolEntry[]>(ROLES.map((r) => [r, []]));
  for (const t of tally.values()) {
    const base = baseWr(t.championId, t.role) ?? 50;
    const shrunk = shrunkWinRate(t.wins, t.games, base, s.prior);
    byRole.get(t.role)!.push({
      ...t,
      wr: Math.round((t.wins / t.games) * 1000) / 10,
      shrunkWr: shrunk,
      eligible: t.games >= s.minGames && shrunk >= s.minWr,
    });
  }
  for (const list of byRole.values()) {
    list.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.shrunkWr - a.shrunkWr || b.games - a.games || a.championId - b.championId);
  }
  return { settings: s, counted, byRole };
}

/** The champions that may be suggested for `role` (eligible only). */
export const eligibleFor = (pool: PlayerPool, role: Role): PoolEntry[] => (pool.byRole.get(role) ?? []).filter((e) => e.eligible);

/** One line for a pick card: "your 62.5% win rate over 8 games (5-3)". */
export const poolReason = (e: PoolEntry): string =>
  `your ${e.wr.toFixed(0)}% win rate over ${e.games} games (${e.wins}-${e.games - e.wins})`;
