import type { MatchSummary } from '../types/match';

/**
 * Favourite champions = the ones played most in the recent games (League client). Kept on this PC,
 * so the right rail and the Home hero still show them while League is closed.
 */
const KEY = 'riftsense:favourite-champions';

/** Champion ids by number of games, the more recent one first on a tie. Remakes don't count. */
export function topPlayed(matches: MatchSummary[], count: number): number[] {
  const n = new Map<number, number>();
  for (const m of matches) if (m.championId && !m.remake) n.set(m.championId, (n.get(m.championId) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, count).map(([id]) => id);
}

export function savedFavourites(): number[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x > 0).slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function saveFavourites(ids: number[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable */
  }
}
