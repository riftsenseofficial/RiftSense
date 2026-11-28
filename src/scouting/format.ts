import type { PlayerScout, Position, ScoutBadge } from './api';

export const POS_LABEL: Record<Position, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Sup' };

const APEX = new Set(['MASTER', 'GRANDMASTER', 'CHALLENGER']);
const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

/** "Emerald II · 64 LP", "Master · 212 LP", "Unranked". */
export function rankLabel(p: PlayerScout): string {
  if (!p.tier) return 'Unranked';
  const name = APEX.has(p.tier) || !p.division ? title(p.tier) : `${title(p.tier)} ${p.division}`;
  return p.lp != null ? `${name} · ${p.lp} LP` : name;
}

export const pct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`);

/** Real name; until the client gives it (champion select hides enemies) the champion, never a placeholder. */
export const playerName = (p: PlayerScout) => (p.riot_id ? p.riot_id.split('#')[0] : p.is_me ? 'Ti' : (p.champion ?? 'Skriveno ime'));

/** "Premade Duo / Trio" badge: same style for both teams, it is a fact, not good or bad news. */
export const PREMADE_CLS = 'border-[#A78BFA]/50 bg-[#A78BFA]/15 text-[#C4B5FD]';

export const gamesLabel = (p: PlayerScout) => (p.wins != null && p.losses != null ? `${p.wins + p.losses} partija` : '');

/** "62% · KDA 3.4 · 8/10" for the champion the player is on. */
export function championLine(p: PlayerScout): string {
  if (!p.champion) return 'Bira šampiona…';
  if (!p.recent_games) return p.mastery_points ? `${Math.round(p.mastery_points / 1000)}k mastery` : 'Nema rangiranih partija';
  if (!p.champion_games) return `0/${p.recent_games} partija na njemu`;
  const kda = p.champion_kda != null ? ` · KDA ${p.champion_kda.toFixed(1)}` : '';
  return `${pct(p.champion_winrate)}${kda} · ${p.champion_games}/${p.recent_games}`;
}

export const BADGE_CLS: Record<ScoutBadge['tone'], string> = {
  threat: 'border-status-danger/40 bg-status-danger/10 text-status-danger-text',
  weak: 'border-status-success/40 bg-status-success/10 text-status-success-text',
  info: 'border-line bg-obsidian-raised text-ink-muted',
};

/** Allies: a "threat" badge is good news, a "weak" one a warning. */
export const ALLY_BADGE_CLS: Record<ScoutBadge['tone'], string> = {
  threat: 'border-status-success/40 bg-status-success/10 text-status-success-text',
  weak: 'border-status-warning/40 bg-status-warning/10 text-status-warning-text',
  info: 'border-line bg-obsidian-raised text-ink-muted',
};

export const ADVICE_LABEL = { lane: 'Lane', jungle: 'Jungle', watch: 'Pazi', weak_link: 'Slaba karika', ally: 'Saigrač' } as const;
