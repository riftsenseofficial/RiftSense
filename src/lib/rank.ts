import type { RankEntry } from '../types/lcu';

const APEX = new Set(['Master', 'Grandmaster', 'Challenger']);

/** "Emerald II • 64 LP", "Master • 212 LP", or "Unranked". */
export function formatRank(entry: RankEntry | null | undefined): string {
  if (!entry) return 'Unranked';
  const name = APEX.has(entry.tier) || !entry.division ? entry.tier : `${entry.tier} ${entry.division}`;
  return `${name} • ${entry.leaguePoints} LP`;
}
