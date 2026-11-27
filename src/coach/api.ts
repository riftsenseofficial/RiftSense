import { COACH_API_URL } from './config';
import { getAccessToken } from './supabase';

/** RiftSense AI Coach backend (backend/). Every call carries the Supabase access token. */

export type Tier = 'free' | 'basic' | 'standard' | 'premium';

export interface CoachUser {
  user_id: string;
  riot_id: string;
  riot_platform: string | null;
  subscription_tier: Tier;
  subscription_expires_at: string | null;
  has_active_subscription: boolean;
}

export interface Plan {
  tier: Exclude<Tier, 'free'>;
  name: string;
  price_label: string | null;
  features: string[];
  available: boolean;
}

export interface Mistake {
  category: string;
  severity: number;
  text: string;
  times_seconds: number[];
}

export interface PostGameReport {
  match_id: string;
  champion: string;
  win: boolean;
  deep: boolean;
  mistakes: Mistake[];
  cs_at_10?: number | null;
  source: 'gemini' | 'rules' | string;
}

export class CoachApiError extends Error {
  constructor(public status: number, public detail: string) {
    super(detail);
  }
}

/** status 0 = the backend could not be reached at all. */
export const isOffline = (e: unknown): boolean => e instanceof CoachApiError && e.status === 0;

function detailOf(json: unknown, status: number): string {
  const d = (json as { detail?: unknown } | null)?.detail;
  if (typeof d === 'string') return d;
  if (d && typeof d === 'object' && typeof (d as { detail?: unknown }).detail === 'string') return (d as { detail: string }).detail;
  return `http_${status}`;
}

async function request<T>(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.auth !== false) {
    const token = await getAccessToken();
    if (!token) throw new CoachApiError(401, 'missing_token');
    headers.Authorization = `Bearer ${token}`;
  }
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
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new CoachApiError(res.status, detailOf(json, res.status));
  return json as T;
}

export const getMe = () => request<CoachUser>('/api/v1/users/me');

export const registerMe = (riotId: string, platform?: string | null) =>
  request<CoachUser>('/api/v1/users/me', { method: 'POST', body: platform ? { riot_id: riotId, platform } : { riot_id: riotId } });

export const updateMe = (body: { riot_id?: string; platform?: string }) =>
  request<CoachUser>('/api/v1/users/me', { method: 'PATCH', body });

export const getPlans = () => request<Plan[]>('/api/v1/billing/plans', { auth: false });

export const checkout = (tier: Plan['tier']) =>
  request<{ checkout_url: string }>('/api/v1/billing/checkout', { method: 'POST', body: { tier } });

/**
 * Post-game review of one LCU game. Sends only the numeric game id: the backend builds the Match-V5 id
 * (e.g. EUN1_<gameId>) from the server saved on the user's account. `_platform` is kept for callers.
 */
export function postGame(gameId: number, _platform?: string | null) {
  return request<PostGameReport>('/api/v1/coach/postgame', { method: 'POST', body: { game_id: gameId } });
}

/** GET me; when not registered yet and a Riot ID is known, register it (server auto-detected). */
export async function ensureRegistered(riotId?: string | null): Promise<CoachUser> {
  try {
    return await getMe();
  } catch (e) {
    if (e instanceof CoachApiError && e.status === 404 && riotId) {
      try {
        return await registerMe(riotId);
      } catch (e2) {
        if (e2 instanceof CoachApiError && e2.status === 409 && e2.detail === 'already_registered') return getMe();
        throw e2;
      }
    }
    throw e;
  }
}
