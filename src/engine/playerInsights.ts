import type { Lane, MatchSummary } from '../types/match';
import { analyzeMatch, baseline, type Badge } from './postMatchEngine';

/**
 * Multi-game read of a looked-up player: averages vs approximate rank baselines (same ones the
 * post-match engine uses), role mix, form, and plain-language strengths / weaknesses.
 * Baselines are community-style approximations, not Riot data: the UI says so.
 */

export interface Metric {
  key: 'kda' | 'cs' | 'gold' | 'vision' | 'dmg' | 'kp' | 'deaths';
  label: string;
  value: number;
  /** Rank average for the player's main role, null when there is no meaningful one. */
  avg: number | null;
  /** Formatted value / average. */
  text: string;
  avgText: string | null;
  /** -1..1, how far above (+) or below (-) the average, already flipped for "lower is better". */
  rel: number;
}

export interface PlayerInsights {
  games: number;
  wins: number;
  avgScore: number;
  badges: Record<Badge, number>;
  mainLane: Lane;
  lanes: { lane: Lane; games: number; wins: number }[];
  metrics: Metric[];
  /** Last games, newest first: true = win. */
  form: boolean[];
  streak: { win: boolean; count: number } | null;
  strengths: string[];
  weaknesses: string[];
  tier: string;
}

const LANE_NAME: Record<string, string> = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'bot', UTILITY: 'support', '': 'their role' };
const round1 = (x: number) => Math.round(x * 10) / 10;
const clamp1 = (x: number) => Math.max(-1, Math.min(1, x));

export function playerInsights(matches: MatchSummary[], tier: string | null): PlayerInsights | null {
  const games = matches.filter((m) => m.durationSec >= 300);
  if (games.length === 0) return null;

  const laneCount = new Map<Lane, { games: number; wins: number }>();
  for (const m of games) {
    const c = laneCount.get(m.lane) ?? { games: 0, wins: 0 };
    laneCount.set(m.lane, { games: c.games + 1, wins: c.wins + (m.win ? 1 : 0) });
  }
  const lanes = [...laneCount.entries()].map(([lane, c]) => ({ lane, ...c })).sort((a, b) => b.games - a.games);
  const mainLane = lanes.find((l) => l.lane !== '')?.lane ?? '';
  const base = baseline(tier, mainLane);

  const scores = games.map((m) => analyzeMatch(m, { tier }));
  const badges: Record<Badge, number> = { MVP: 0, Carry: 0, Solid: 0, 'Needs Review': 0 };
  scores.forEach((a) => (badges[a.badge] += 1));

  const mins = games.reduce((s, m) => s + m.durationSec / 60, 0);
  const sum = (f: (m: MatchSummary) => number) => games.reduce((s, m) => s + f(m), 0);
  const kills = sum((m) => m.kills);
  const deaths = sum((m) => m.deaths);
  const assists = sum((m) => m.assists);

  // Damage share and kill participation need the full roster (Match-V5 always has it).
  let dmgShares = 0;
  let kps = 0;
  let teamGames = 0;
  for (const m of games) {
    const mates = m.roster.filter((p) => p.teamId === m.teamId);
    const tk = mates.reduce((s, p) => s + p.kills, 0);
    const td = mates.reduce((s, p) => s + p.damage, 0);
    if (mates.length < 2) continue;
    teamGames += 1;
    dmgShares += td > 0 ? (100 * m.damage) / td : 0;
    kps += tk > 0 ? (100 * (m.kills + m.assists)) / tk : 0;
  }

  const kda = (kills + assists) / Math.max(1, deaths);
  const cs = sum((m) => m.cs) / mins;
  const gold = sum((m) => m.gold) / mins;
  const vision = sum((m) => m.visionScore) / mins;
  const dmg = teamGames ? dmgShares / teamGames : 0;
  const kp = teamGames ? kps / teamGames : 0;
  const dpg = deaths / games.length;
  const support = mainLane === 'UTILITY';

  const metrics: Metric[] = [
    { key: 'kda', label: 'KDA', value: kda, avg: 2.5, text: round1(kda).toFixed(1), avgText: '2.5', rel: clamp1((kda - 2.5) / 2) },
    { key: 'deaths', label: 'Deaths / game', value: dpg, avg: 5.5, text: round1(dpg).toFixed(1), avgText: '5.5', rel: clamp1((5.5 - dpg) / 3) },
    { key: 'kp', label: 'Kill participation', value: kp, avg: support || mainLane === 'JUNGLE' ? 55 : 48, text: `${Math.round(kp)}%`, avgText: `${support || mainLane === 'JUNGLE' ? 55 : 48}%`, rel: clamp1((kp - (support || mainLane === 'JUNGLE' ? 55 : 48)) / 15) },
    { key: 'cs', label: 'CS / min', value: cs, avg: support ? null : base.csPerMin, text: round1(cs).toFixed(1), avgText: support ? null : round1(base.csPerMin).toFixed(1), rel: support ? 0 : clamp1((cs - base.csPerMin) / 1.5) },
    { key: 'gold', label: 'Gold / min', value: gold, avg: base.goldPerMin, text: String(Math.round(gold)), avgText: String(Math.round(base.goldPerMin)), rel: clamp1((gold - base.goldPerMin) / 60) },
    { key: 'dmg', label: 'Damage share', value: dmg, avg: base.dmgShare, text: `${Math.round(dmg)}%`, avgText: `${base.dmgShare}%`, rel: clamp1((dmg - base.dmgShare) / 8) },
    { key: 'vision', label: 'Vision / min', value: vision, avg: base.visionPerMin, text: vision.toFixed(2), avgText: base.visionPerMin.toFixed(2), rel: clamp1((vision - base.visionPerMin) / Math.max(0.3, base.visionPerMin * 0.5)) },
  ];

  const role = LANE_NAME[mainLane];
  const PHRASE: Record<Metric['key'], [string, string]> = {
    kda: ['Survives fights and converts them: strong KDA.', 'Low KDA: trades badly or dies before contributing.'],
    deaths: ['Rarely dies: plays safe and respects the map.', 'Dies a lot: positioning and over-extending cost games.'],
    kp: ['Always around the action: high kill participation.', 'Often absent from fights: low kill participation.'],
    cs: [`Farms well above the ${role} average.`, `Farming is below the ${role} average: free gold left on the map.`],
    gold: ['Turns farm and fights into a gold lead.', 'Falls behind in gold income.'],
    dmg: ['Carries the team damage.', `Deals less of the team damage than a typical ${role}.`],
    vision: ['Above-average vision control.', 'Vision score is low: more wards and sweeps would help.'],
  };
  const ranked = [...metrics].filter((x) => x.avg !== null);
  const strengths = ranked.filter((x) => x.rel >= 0.25).sort((a, b) => b.rel - a.rel).slice(0, 3).map((x) => PHRASE[x.key][0]);
  const weaknesses = ranked.filter((x) => x.rel <= -0.25).sort((a, b) => a.rel - b.rel).slice(0, 3).map((x) => PHRASE[x.key][1]);

  // Champion pool depth and consistency.
  const champs = new Set(games.map((m) => m.championId)).size;
  if (games.length >= 8 && champs <= 3) strengths.push(`One-trick focus: ${champs} champion${champs === 1 ? '' : 's'} in ${games.length} games.`);
  if (games.length >= 8 && champs >= games.length * 0.75) weaknesses.push(`Very wide champion pool (${champs} in ${games.length} games): less mastery per pick.`);
  const lead = lanes[0];
  if (lead && lead.lane && lead.games / games.length < 0.5 && games.length >= 8) weaknesses.push('No fixed role: plays many positions.');

  const sorted = [...games].sort((a, b) => b.createdAt - a.createdAt);
  const form = sorted.map((m) => m.win);
  let streak: PlayerInsights['streak'] = null;
  if (form.length) {
    let n = 1;
    while (n < form.length && form[n] === form[0]) n++;
    streak = n >= 2 ? { win: form[0], count: n } : null;
  }

  return {
    games: games.length,
    wins: games.filter((m) => m.win).length,
    avgScore: Math.round(scores.reduce((s, a) => s + a.score, 0) / scores.length),
    badges,
    mainLane,
    lanes,
    metrics,
    form,
    streak,
    strengths,
    weaknesses,
    tier: scores[0]?.baselineTier ?? 'Gold',
  };
}
