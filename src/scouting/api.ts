import { CoachApiError } from '../coach/api';
import { COACH_API_URL } from '../coach/config';
import { getAccessToken } from '../coach/supabase';

/** Mirrors backend/app/services/player_scout.py + scouting.py (Pre-Game Scouting, Standard+). */

export type Position = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY';

export interface ScoutBadge {
  id: 'otp' | 'win_streak' | 'tilt' | 'autofill' | 'carry' | 'first_time' | 'premade';
  label: string;
  /** threat = dangerous player, weak = exploitable, info = neutral */
  tone: 'threat' | 'weak' | 'info';
}

export interface GankProfile {
  games: number;
  top: number;
  mid: number;
  bot: number;
  favorite: 'top' | 'mid' | 'bot' | null;
  favorite_pct: number | null;
  first_gank_seconds: number | null;
  early_per_game: number;
}

export interface PlayerScout {
  riot_id: string | null;
  team: 'ally' | 'enemy';
  is_me: boolean;
  champion: string | null;
  champion_id: number | null;
  position: Position | null;
  position_source: 'assigned' | 'smite' | 'history' | null;
  tier: string | null;
  division: string | null;
  lp: number | null;
  rank: string | null;
  wins: number | null;
  losses: number | null;
  winrate: number | null;
  hot_streak: boolean;
  mastery_points: number | null;
  mastery_level: number | null;
  champion_games: number;
  champion_wins: number;
  champion_winrate: number | null;
  champion_kda: number | null;
  recent_games: number;
  recent_wins: number;
  recent_kda: number | null;
  streak: number;
  main_role: Position | null;
  role_share: number | null;
  badges: ScoutBadge[];
  threat: number;
  gank_profile: GankProfile | null;
}

export interface AdviceLine {
  kind: 'lane' | 'jungle' | 'watch' | 'weak_link' | 'ally';
  title: string;
  text: string;
  target: string | null;
}

export interface ScoutingReport {
  phase: 'champ_select' | 'loading';
  game_id: number | null;
  champion: string;
  my_team: PlayerScout[];
  enemy_team: PlayerScout[];
  advice: AdviceLine[];
  advice_source: 'gemini' | 'rules' | string;
  tips: { kind: string; title: string; text: string }[];
  partial: boolean;
}

export interface LobbySeat {
  team: 'ally' | 'enemy';
  puuid?: string | null;
  riot_id?: string | null;
  champion_id?: number | null;
  position?: string | null;
  is_me?: boolean;
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new CoachApiError(401, 'missing_token');
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${COACH_API_URL}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new CoachApiError(0, 'backend_unreachable');
  }
  const json = (await res.json().catch(() => null)) as { detail?: unknown } | null;
  if (!res.ok) {
    const d = json?.detail;
    const detail = typeof d === 'string' ? d : d && typeof d === 'object' && typeof (d as { detail?: unknown }).detail === 'string' ? (d as { detail: string }).detail : `http_${res.status}`;
    throw new CoachApiError(res.status, detail);
  }
  return json as T;
}

/** Loading screen / in game: all 10 players from the live game (Riot spectator). 404 = not in game yet. */
export const getLiveScouting = () => call<ScoutingReport>('/api/v1/coach/scouting');

/** Champion select: the seats the League client shows. */
export const postLobbyScouting = (players: LobbySeat[]) =>
  call<ScoutingReport>('/api/v1/coach/scouting/lobby', { method: 'POST', body: { players } });
