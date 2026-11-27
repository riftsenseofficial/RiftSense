import { QUEUE_NAMES, type MatchSummary } from '../types/match';

export const LANE_LABEL: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid Lane', BOTTOM: 'Bot Lane', UTILITY: 'Support', '': '' };

export const queueName = (m: MatchSummary) => QUEUE_NAMES[m.queueId] ?? (m.gameMode ? m.gameMode[0] + m.gameMode.slice(1).toLowerCase() : 'Match');
export const duration = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const kdaRatio = (m: Pick<MatchSummary, 'kills' | 'deaths' | 'assists'>) => ((m.kills + m.assists) / Math.max(1, m.deaths)).toFixed(1);

export function ago(ms: number, now = Date.now()): string {
  const h = Math.max(0, (now - ms) / 3_600_000);
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m ago`;
  if (h < 24) return `${Math.round(h)}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'Yesterday' : `${d}d ago`;
}

export const damageShare = (m: MatchSummary): number | null => {
  const mine = m.roster.filter((p) => p.teamId === m.teamId);
  const total = mine.reduce((s, p) => s + p.damage, 0);
  return mine.length > 1 && total > 0 ? Math.round((100 * m.damage) / total) : null;
};
