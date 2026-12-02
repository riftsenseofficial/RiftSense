/**
 * RiftSense Coach connection settings, read from the root `.env.local` at build time.
 *
 *   VITE_API_URL            backend/ server in the cloud, e.g. https://riftsense-api.onrender.com
 *                           (VITE_COACH_API_URL is still read as an older name for the same thing).
 *                           Without either, release builds use https://riftsense-api.onrender.com and
 *                           dev builds (npm run tauri dev) use a local backend on http://127.0.0.1:8000.
 *   VITE_SUPABASE_URL       https://<project>.supabase.co
 *   VITE_SUPABASE_ANON_KEY  the project's public anon / publishable key (safe in the client)
 *
 * Only public values go here. Paddle, Riot and Gemini keys live in backend/.env and never in the app.
 */
const env = import.meta.env as Record<string, string | undefined>;

const LOCAL_API_URL = 'http://127.0.0.1:8000';
/** Production RiftSense API: the default for release builds when VITE_API_URL is not set. */
const PRODUCTION_API_URL = 'https://riftsense-api.onrender.com';
const configuredApiUrl = (env.VITE_API_URL || env.VITE_COACH_API_URL || '').trim();
export const COACH_API_URL = (configuredApiUrl || (import.meta.env.PROD ? PRODUCTION_API_URL : LOCAL_API_URL)).replace(/\/+$/, '');
export const COACH_WS_URL = COACH_API_URL.replace(/^http/, 'ws');
/** Dev builds only: when the cloud server can't be reached, try the local backend. */
const DEV_FALLBACK_URL = import.meta.env.DEV && COACH_API_URL !== LOCAL_API_URL ? LOCAL_API_URL : null;

/**
 * fetch() against the RiftSense API (`path` starts with "/"). A network error falls back to the
 * local backend in dev builds; HTTP errors come back as they are, so callers keep their handling.
 */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${COACH_API_URL}${path}`, init);
  } catch (e) {
    if (!DEV_FALLBACK_URL) throw e;
    return fetch(`${DEV_FALLBACK_URL}${path}`, init);
  }
}
/**
 * Fallback for builds without .env.local (GitHub Actions release when the secrets are missing or
 * empty): RiftSense's Supabase project URL and its PUBLISHABLE key. Both are public by design
 * (they ship inside every client; Row Level Security protects the data). Never put a secret /
 * service-role key here: those stay on the server.
 */
const FALLBACK_SUPABASE_URL = 'https://jczkzdbyaryhtjenmnji.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY = 'sb_publishable_bQQeVFummy4141DUSMehSg_kUDd8r7t';
const clean = (v: string | undefined) => (v ?? '').trim();

export const SUPABASE_URL = (clean(env.VITE_SUPABASE_URL) || FALLBACK_SUPABASE_URL).replace(/\/+$/, '');
/** A secret / service-role key must never be used by the app, even if a build puts one in the env. */
function isSecretKey(k: string): boolean {
  if (k.startsWith('sb_secret_')) return true;
  try {
    return /"role"\s*:\s*"service_role"/.test(atob((k.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return false;
  }
}
const envKey = clean(env.VITE_SUPABASE_ANON_KEY);
export const SUPABASE_ANON_KEY = envKey && !isSecretKey(envKey) ? envKey : FALLBACK_SUPABASE_ANON_KEY;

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
