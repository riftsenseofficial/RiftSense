import type { MatchSummary } from '../core/index.ts';

export interface Metric {
  id: string;
  game: 'lol' | 'tft';
  label: string;
  /** null = more is neither good nor bad. */
  better: 'higher' | 'lower' | null;
  /** null when this match does not have the data. */
  of(m: MatchSummary): number | null;
}

const lol = (id: string, label: string, better: Metric['better'], f: (s: Extract<MatchSummary['stats'], { game: 'lol' }>, min: number | null) => number | null): Metric => ({
  id, game: 'lol', label, better,
  of: (m) => (m.stats.game === 'lol' ? f(m.stats, m.durationSec === null ? null : m.durationSec / 60) : null),
});
const per = (v: number | null, min: number | null, x = 1): number | null => (v === null || min === null ? null : (v / min) * x);
const tft = (id: string, label: string, better: Metric['better'], f: (s: Extract<MatchSummary['stats'], { game: 'tft' }>) => number | null): Metric => ({
  id, game: 'tft', label, better, of: (m) => (m.stats.game === 'tft' ? f(m.stats) : null),
});

export const METRICS: Metric[] = [
  { id: 'win_rate', game: 'lol', label: 'win rate', better: 'higher', of: (m) => (m.result === 'win' ? 1 : m.result === 'loss' ? 0 : null) },
  lol('deaths_per_10', 'deaths per 10 minutes', 'lower', (s, min) => per(s.deaths, min, 10)),
  lol('cs_per_min', 'CS per minute', 'higher', (s, min) => per(s.cs, min)),
  lol('gold_per_min', 'gold per minute', 'higher', (s, min) => per(s.gold, min)),
  lol('vision_per_min', 'vision score per minute', 'higher', (s, min) => per(s.visionScore, min)),
  lol('kill_participation', 'kill participation', null, (s) => (s.kills === null || s.assists === null || !s.teamKills ? null : (s.kills + s.assists) / s.teamKills)),
  lol('damage_share', 'share of team damage', null, (s) => (s.damage === null || !s.teamDamage ? null : s.damage / s.teamDamage)),
  tft('placement', 'average placement', 'lower', (s) => s.placement),
  tft('top4_rate', 'top 4 rate', 'higher', (s) => (s.placement === null ? null : Number(s.placement <= 4))),
  tft('gold_left', 'gold left at the end', null, (s) => s.goldLeft),
];

export const metric = (id: string): Metric | undefined => METRICS.find((m) => m.id === id);

export const values = (m: Metric, matches: MatchSummary[]): number[] => matches.map((x) => m.of(x)).filter((v): v is number => v !== null);

/** Summoner's Rift games with normal rules, and standard TFT. Other modes have other normal values. */
const LOL_QUEUES = [400, 420, 430, 440, 480, 490, 700];
const TFT_QUEUES = [1090, 1100];

/** Why a match does not count towards the player's level, or null when it does. */
export function excludedBecause(m: MatchSummary): string | null {
  if (m.result === 'remake') return 'remake';
  if (m.game.queueId === null) return 'unknown queue';
  if (!(m.game.game === 'lol' ? LOL_QUEUES : TFT_QUEUES).includes(m.game.queueId)) return 'other game mode';
  return null;
}
