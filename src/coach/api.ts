import { COACH_API_URL } from './config';
import { PLAN_COPY, PLAN_ORDER } from '../paywall/plans';
import { ProfileError, effectiveTier, getProfile, isActive, saveRiotId, type Profile } from './profile';
import { getAccessToken } from './supabase';
import type { Packet } from '../intelligence/coach';

/** RiftSense Coach backend (backend/). Every call carries the Supabase access token. */

export type Tier = 'free' | 'basic' | 'standard' | 'premium';

export interface CoachUser {
  user_id: string;
  riot_id: string;
  riot_platform: string | null;
  subscription_tier: Tier;
  subscription_expires_at: string | null;
  has_active_subscription: boolean;
  /** Supabase profiles.is_admin: every package unlocked. */
  is_admin?: boolean;
  /** VIP / Tester flag from the website (user_flags): every Premium feature unlocked. */
  is_vip?: boolean;
}

export interface Plan {
  tier: Exclude<Tier, 'free'>;
  name: string;
  price_label: string | null;
  features: string[];
  available: boolean;
}

/** One lesson from the Coach's macro / micro textbook (backend app/services/lessons.py). No numbers in it. */
export interface CoachLesson {
  id: string;
  topic: string;
  kind: 'macro' | 'micro' | string;
  title: string;
  text: string;
  roles: string[];
  categories: string[];
  tags: string[];
  phases: string[];
}

export interface Mistake {
  category: string;
  severity: number;
  text: string;
  times_seconds: number[];
  /** What to practise so it doesn't happen again (backend v2.12+). */
  lesson?: CoachLesson | null;
}

/** Champ select / loading brief: verified facts from the Challenger/GM sample + lessons. */
export interface CoachBrief {
  champion: string;
  role: string | null;
  opponent: string | null;
  games: number;
  facts: { id: string; text: string; games: number; value?: number | null }[];
  personal: string[];
  lessons: CoachLesson[];
  summary: string | null;
  source: string;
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

async function request<T>(path: string, init: { method?: string; body?: unknown; auth?: boolean; signal?: AbortSignal } = {}): Promise<T> {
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
      signal: init.signal,
    });
  } catch {
    if (init.signal?.aborted) throw new CoachApiError(0, 'cancelled');
    throw new CoachApiError(0, 'backend_unreachable');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new CoachApiError(res.status, detailOf(json, res.status));
  return json as T;
}

const backendMe = () => request<CoachUser>('/api/v1/users/me');
const backendRegister = (riotId: string, platform?: string | null) =>
  request<CoachUser>('/api/v1/users/me', { method: 'POST', body: platform ? { riot_id: riotId, platform } : { riot_id: riotId } });

function fromProfile(p: Profile): CoachUser {
  return {
    user_id: p.id,
    riot_id: p.riot_id ?? '',
    riot_platform: p.riot_platform,
    subscription_tier: effectiveTier(p),
    subscription_expires_at: p.subscription_expires_at,
    has_active_subscription: isActive(p),
    is_admin: p.is_admin,
    is_vip: p.is_vip,
  };
}

/**
 * The signed-in player: package + is_admin straight from Supabase `profiles` (works on every PC,
 * no local server). 401 = signed out. Since v2.5.0 a missing Riot ID is no longer an error (riot_id is ''):
 * the League client links it by itself. Only when the profiles table doesn't exist yet does it ask
 * the RiftSense server, as before.
 */
export async function getMe(): Promise<CoachUser> {
  try {
    return fromProfile(await getProfile());
  } catch (e) {
    if (e instanceof CoachApiError) throw e;
    if (e instanceof ProfileError) {
      if (e.code === 'signed_out') throw new CoachApiError(401, 'missing_token');
      if (e.code === 'table_missing') {
        try {
          return await backendMe();
        } catch (b) {
          if (b instanceof CoachApiError && b.status === 0) throw new CoachApiError(503, 'profiles_table_missing');
          throw b;
        }
      }
      throw new CoachApiError(500, e.message);
    }
    throw e;
  }
}

/** Everything the server stores about the signed-in player. */
export const exportMyData = (): Promise<unknown> => request('/api/v1/users/me/export');
/** Deletes the account and its data on the server. `complete` false = calling it again finishes the rest. */
export const deleteAccount = (): Promise<{ deleted: boolean; complete: boolean }> => request('/api/v1/users/me', { method: 'DELETE', body: { confirm: 'DELETE' } });

/** Link the Riot ID: saved in Supabase `profiles`; the RiftSense server is told too when it runs. */
export async function registerMe(riotId: string, platform?: string | null): Promise<CoachUser> {
  try {
    const p = await saveRiotId(riotId, platform ?? null);
    void backendRegister(riotId, platform).catch(() => undefined);
    return fromProfile(p);
  } catch (e) {
    if (e instanceof ProfileError && e.code === 'table_missing') return backendRegister(riotId, platform);
    if (e instanceof ProfileError) throw new CoachApiError(e.code === 'signed_out' ? 401 : 500, e.code === 'signed_out' ? 'missing_token' : e.message);
    throw e;
  }
}

export const updateMe = (body: { riot_id?: string; platform?: string }) =>
  request<CoachUser>('/api/v1/users/me', { method: 'PATCH', body });

/** Packages with live prices from the server; without it, the packages from the app's own copy (buying needs the server). */
export async function getPlans(): Promise<Plan[]> {
  try {
    return await request<Plan[]>('/api/v1/billing/plans', { auth: false });
  } catch (e) {
    if (!(e instanceof CoachApiError) || e.status !== 0) throw e;
    return PLAN_ORDER.map((tier) => ({ tier, name: PLAN_COPY[tier].name, price_label: null, features: [], available: false }));
  }
}

export const checkout = (tier: Plan['tier']) =>
  request<{ checkout_url: string }>('/api/v1/billing/checkout', { method: 'POST', body: { tier } });

/** Amounts in the smallest unit of the currency (cents), as Paddle sends them. */
export interface Money { amount: string; currency: string }
export interface PackageChange { direction: 'upgrade' | 'downgrade'; due_now: Money | null; next_bill: Money | null; then: Money | null; renews_at: string | null }
/** Moving a running subscription to another package: what it costs, and doing it. Never makes a second subscription. */
export const previewChange = (tier: Plan['tier']) => request<PackageChange>('/api/v1/billing/change/preview', { method: 'POST', body: { tier } });
export const changePackage = (tier: Plan['tier']) => request<{ tier: Plan['tier'] }>('/api/v1/billing/change', { method: 'POST', body: { tier } });

/**
 * Post-game review of one LCU game. Sends only the numeric game id: the backend builds the Match-V5 id
 * (e.g. EUN1_<gameId>) from the server saved on the user's account. `_platform` is kept for callers.
 */
export function postGame(gameId: number, _platform?: string | null) {
  return request<PostGameReport>('/api/v1/coach/postgame', { method: 'POST', body: { game_id: gameId } });
}

/** Brief for champ select / loading screen (all paid tiers). Throws CoachApiError (402 = no plan). */
export function getCoachBrief(champion: string, role: string, opponent?: string | null): Promise<CoachBrief> {
  const q = new URLSearchParams({ champion, role });
  if (opponent) q.set('opponent', opponent);
  return request<CoachBrief>(`/api/v1/coach/brief?${q}`);
}

/** GET me; when no Riot ID is linked yet and one is known, link it (server auto-detected). */
export async function ensureRegistered(riotId?: string | null, platform?: string | null): Promise<CoachUser> {
  try {
    const me = await getMe();
    if (!me.riot_id && riotId) return await registerMe(riotId, platform);
    return me;
  } catch (e) {
    if (e instanceof CoachApiError && e.status === 404 && riotId) {
      try {
        return await registerMe(riotId, platform);
      } catch (e2) {
        if (e2 instanceof CoachApiError && e2.status === 409 && e2.detail === 'already_registered') return getMe();
        throw e2;
      }
    }
    throw e;
  }
}

/**
 * v2.5.0: welcome e-mail after the first "Personalizuj svoje okruženje" (backend/app/routers/welcome.py).
 * Sent to the e-mail of the signed-in account, once per account. Never blocks sign-up.
 */
export const sendWelcomeEmail = (fullName: string, lang: 'sr' | 'en' = 'sr') =>
  request<{ sent: boolean; reason: string | null }>('/api/v1/welcome-email', { method: 'POST', body: { full_name: fullName || null, lang } });

/**
 * v2.8.1 FOUNDER 100: the server checks the Riot account (level, not used for a spot yet) and asks
 * for a starter profile icon as proof of ownership; verify then claims the spot in Supabase.
 * Errors come back as CoachApiError with the server's `detail` (see backend/app/routers/founder.py).
 */
export interface FounderChallenge {
  icon_id: number;
  riot_id: string;
  platform: string;
  level: number;
  expires_in: number;
}

export const founderChallenge = (riotId: string, platform?: string | null) =>
  request<FounderChallenge>('/api/v1/founder/challenge', { method: 'POST', body: platform ? { riot_id: riotId, platform } : { riot_id: riotId } });

export const founderVerify = () =>
  request<{ number: number; pro_until: string; already: boolean }>('/api/v1/founder/verify', { method: 'POST' });

export interface WrittenAnswer {
  source: 'written' | 'rules';
  reason: string | null;
  paragraphs: { text: string; refs: string[] }[];
  lessons: { id: string; tema: string }[];
}
/** The personal coach's wording for facts the app found itself. The packet holds no name, id or match list. */
export const coachChat = (packet: Packet, signal: AbortSignal): Promise<WrittenAnswer> =>
  request<WrittenAnswer>('/api/v1/coach/chat', { method: 'POST', body: packet, signal });

// ------------------------------------------------------------------ voice coach (backend/app/routers/voice.py)

export type VoiceQuota = 'input_seconds' | 'output_seconds' | 'answers';
export interface VoiceStatus {
  /** What the server can do right now. */
  stt: boolean; tts: boolean; answers: boolean;
  voices: { id: string; lang: 'en' | 'sr'; name: string }[];
  max_clip_seconds: number; month: string; resets_at: string;
  limits: Record<VoiceQuota, number>; used: Record<VoiceQuota, number>;
}
async function voiceCall(path: string, body: BodyInit, type: string, signal: AbortSignal): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new CoachApiError(401, 'missing_token');
  let res: Response;
  try {
    res = await fetch(`${COACH_API_URL}/api/v1/coach/voice/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body, signal });
  } catch {
    throw new CoachApiError(0, signal.aborted ? 'cancelled' : 'backend_unreachable');
  }
  if (!res.ok) throw new CoachApiError(res.status, detailOf(await res.json().catch(() => null), res.status));
  return res;
}
export const voiceStatus = (): Promise<VoiceStatus> => request<VoiceStatus>('/api/v1/coach/voice/status');
/** One finished recording. An empty text means that no clear speech was heard. */
export const voiceTranscribe = async (wav: ArrayBuffer, lang: 'en' | 'sr', signal: AbortSignal): Promise<string> =>
  ((await (await voiceCall(`transcribe?lang=${lang}`, wav, 'audio/wav', signal)).json()) as { text: string }).text;
export const voiceSpeak = async (text: string, lang: 'en' | 'sr', voice: string | null, signal: AbortSignal): Promise<ArrayBuffer> =>
  (await voiceCall('speak', JSON.stringify({ text, lang, voice }), 'application/json', signal)).arrayBuffer();

/** The same answer as `coachChat`, but each checked paragraph arrives as soon as it is finished. */
export async function voiceAnswer(packet: Packet, signal: AbortSignal, onParagraph: (p: WrittenAnswer['paragraphs'][number]) => void): Promise<WrittenAnswer> {
  const res = await voiceCall('answer', JSON.stringify(packet), 'application/json', signal), paragraphs: WrittenAnswer['paragraphs'] = [];
  const reader = res.body?.getReader(), decode = new TextDecoder();
  if (!reader) throw new CoachApiError(0, 'backend_unreachable');
  for (let rest = ''; ;) {
    let part: Awaited<ReturnType<typeof reader.read>>;
    try { part = await reader.read(); } catch { throw new CoachApiError(0, signal.aborted ? 'cancelled' : 'backend_unreachable'); }
    rest += decode.decode(part.value, { stream: !part.done });
    const events = rest.split('\n\n');
    rest = events.pop()!;
    for (const e of events) {
      if (!e.startsWith('data: ')) continue;
      const x = JSON.parse(e.slice(6)) as { type: 'paragraph'; text: string; refs: string[] } | ({ type: 'done' } & Omit<WrittenAnswer, 'paragraphs'>);
      if (x.type === 'paragraph') { const p = { text: x.text, refs: x.refs }; paragraphs.push(p); onParagraph(p); }
      else return { source: x.source, reason: x.reason, lessons: x.lessons, paragraphs };
    }
    // The server always ends with "done": without it the connection was cut.
    if (part.done) throw new CoachApiError(0, 'backend_unreachable');
  }
}
