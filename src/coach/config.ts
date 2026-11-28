/**
 * RiftSense Coach connection settings, read from the root `.env.local` at build time.
 *
 *   VITE_COACH_API_URL      backend/ server, default http://127.0.0.1:8000
 *   VITE_SUPABASE_URL       https://<project>.supabase.co
 *   VITE_SUPABASE_ANON_KEY  the project's public anon / publishable key (safe in the client)
 *
 * Only public values go here. Paddle, Riot and Gemini keys live in backend/.env and never in the app.
 */
const env = import.meta.env as Record<string, string | undefined>;

export const COACH_API_URL = (env.VITE_COACH_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
export const COACH_WS_URL = COACH_API_URL.replace(/^http/, 'ws');
export const SUPABASE_URL = (env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = env.VITE_SUPABASE_ANON_KEY || '';

/** false = no Supabase project configured: the app works exactly as before, without the RiftSense Coach. */
export const COACH_CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/** Riot servers (platform ids) the backend knows, with the labels the app already uses. */
export const PLATFORMS: { id: string; label: string }[] = [
  { id: 'euw1', label: 'EUW' }, { id: 'eun1', label: 'EUNE' }, { id: 'na1', label: 'NA' }, { id: 'kr', label: 'KR' },
  { id: 'br1', label: 'BR' }, { id: 'la1', label: 'LAN' }, { id: 'la2', label: 'LAS' }, { id: 'oc1', label: 'OCE' },
  { id: 'tr1', label: 'TR' }, { id: 'ru', label: 'RU' }, { id: 'jp1', label: 'JP' }, { id: 'me1', label: 'ME' },
  { id: 'ph2', label: 'PH' }, { id: 'sg2', label: 'SG' }, { id: 'th2', label: 'TH' }, { id: 'tw2', label: 'TW' },
  { id: 'vn2', label: 'VN' },
];

/** Alias used by the wiring points. */
export const coachConfigured = COACH_CONFIGURED;
