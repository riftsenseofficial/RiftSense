import type { PlayerScout } from '../../scouting/api';

/**
 * Live Game (v2.2.0) numbers computed from REAL player data (scouting report: League client /
 * RiftSense backend). Pure functions, no I/O.
 */

const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIV: Record<string, number> = { IV: 0, III: 1, II: 2, I: 3 };

/** Rank as a number of divisions above Iron IV (Master+ = Diamond I + 1 + LP / 100). Null = unranked. */
export function rankScore(p: Pick<PlayerScout, 'tier' | 'division' | 'lp'>): number | null {
  if (!p.tier) return null;
  const t = TIERS.indexOf(p.tier.toUpperCase());
  if (t < 0) return null;
  const lp = Math.max(0, p.lp ?? 0);
  if (t >= 7) return 7 * 4 + (t - 7) + lp / 400;
  return t * 4 + (DIV[p.division ?? 'IV'] ?? 0) + Math.min(lp, 100) / 100;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** Win rate pulled towards 50 % when there are few games (k phantom games at 50 %). */
const shrunk = (wins: number, games: number, k: number) => (wins + k * 0.5) / (games + k);

export interface WinChance {
  /** 0-1 for your team (the "ally" side). */
  ally: number;
  /** How many of the 10 players had real data in the estimate. */
  known: number;
  /** Average rank label per side, e.g. "Emerald II". */
  allyRank: string | null;
  enemyRank: string | null;
}

function rankLabel(score: number | null): string | null {
  if (score === null) return null;
  if (score >= 28) return score >= 30 ? 'Challenger' : score >= 29 ? 'Grandmaster' : 'Master';
  const t = Math.floor(score / 4);
  const d = Math.floor(score % 4);
  const name = TIERS[t] ?? 'IRON';
  return `${name.charAt(0)}${name.slice(1).toLowerCase()} ${['IV', 'III', 'II', 'I'][d]}`;
}

/**
 * Predicted win chance: a logistic estimate from the two teams' average rank, recent form (last
 * ~20 games) and experience on the champion they play. Clamped to 25-75 %: it is an estimate from
 * player history, not a certainty, and the UI says so.
 */
export function predictWinChance(ally: PlayerScout[], enemy: PlayerScout[]): WinChance {
  const side = (list: PlayerScout[]) => {
    const ranks = list.map(rankScore).filter((x): x is number => x !== null);
    const form = list.filter((p) => p.recent_games > 0).map((p) => shrunk(p.recent_wins, p.recent_games, 6));
    const champ = list.filter((p) => p.champion_id).map((p) => shrunk(p.champion_wins, p.champion_games, 8) + Math.min(p.champion_games, 30) * 0.002);
    const known = list.filter((p) => p.tier || p.recent_games > 0 || p.champion_games > 0).length;
    return { rank: avg(ranks), form: avg(form), champ: avg(champ), known };
  };
  const a = side(ally);
  const e = side(enemy);
  let logit = 0;
  // ~1 division of average rank ≈ 2.5 % win chance.
  if (a.rank !== null && e.rank !== null) logit += 0.1 * (a.rank - e.rank);
  if (a.form !== null && e.form !== null) logit += 2.2 * (a.form - e.form);
  if (a.champ !== null && e.champ !== null) logit += 2.6 * (a.champ - e.champ);
  const p = 1 / (1 + Math.exp(-logit));
  return {
    ally: Math.min(0.75, Math.max(0.25, p)),
    known: a.known + e.known,
    allyRank: rankLabel(a.rank),
    enemyRank: rankLabel(e.rank),
  };
}

export type LiveBadge = 'ONE-TRICK' | 'HOT STREAK' | 'VETERAN';

/**
 * Automatic badges from the player's real stats:
 *  ONE-TRICK  - the report's OTP tag, or 60 %+ of the last 8+ games on this champion;
 *  HOT STREAK - the report's win-streak tag, Riot's hotStreak flag or 3+ wins in a row;
 *  VETERAN    - 300+ ranked games this season, or 500k+ mastery points on the champion.
 */
export function badgesFor(p: PlayerScout): LiveBadge[] {
  const out: LiveBadge[] = [];
  const otpShare = p.recent_games >= 8 ? p.champion_games / p.recent_games : 0;
  if (p.badges.some((b) => b.id === 'otp') || otpShare >= 0.6) out.push('ONE-TRICK');
  if (p.badges.some((b) => b.id === 'win_streak') || p.hot_streak || p.streak >= 3) out.push('HOT STREAK');
  const season = (p.wins ?? 0) + (p.losses ?? 0);
  if (season >= 300 || (p.mastery_points ?? 0) >= 500_000) out.push('VETERAN');
  return out;
}

export const BADGE_HINT: Record<LiveBadge, string> = {
  'ONE-TRICK': 'Plays this champion in most of their recent games',
  'HOT STREAK': 'On a win streak right now',
  VETERAN: '300+ ranked games this season or 500k+ mastery on this champion',
};
