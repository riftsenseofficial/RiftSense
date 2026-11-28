import type { MatchSummary } from '../types/match';

export interface ChampStat {
  championId: number;
  games: number;
  wins: number;
  winRate: number;
  /** (K + A) / max(1, D) */
  kda: number;
  csPerMin: number;
}

export interface ProfileStats {
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  top: ChampStat[];
}

/**
 * Aggregate recent games into the sidebar numbers (record + top champions).
 * Remakes are not real wins or losses (the client doesn't count them either), so they are skipped.
 */
export function summarizeMatches(all: MatchSummary[], topN = 3): ProfileStats {
  const matches = all.filter((m) => !m.remake);
  const wins = matches.filter((m) => m.win).length;
  const by = new Map<number, MatchSummary[]>();
  matches.forEach((m) => by.set(m.championId, [...(by.get(m.championId) ?? []), m]));

  const top = [...by.entries()]
    .map(([championId, ms]): ChampStat => {
      const k = ms.reduce((s, m) => s + m.kills + m.assists, 0);
      const d = ms.reduce((s, m) => s + m.deaths, 0);
      const mins = ms.reduce((s, m) => s + m.durationSec / 60, 0);
      const cs = ms.reduce((s, m) => s + m.cs, 0);
      const w = ms.filter((m) => m.win).length;
      return {
        championId,
        games: ms.length,
        wins: w,
        winRate: Math.round((100 * w) / ms.length),
        kda: Math.round((k / Math.max(1, d)) * 10) / 10,
        csPerMin: mins > 0 ? Math.round((cs / mins) * 10) / 10 : 0,
      };
    })
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
    .slice(0, topN);

  return {
    games: matches.length,
    wins,
    losses: matches.length - wins,
    winRate: matches.length ? Math.round((100 * wins) / matches.length) : 0,
    top,
  };
}
