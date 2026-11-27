import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL, coachConfigured } from './config';

/**
 * One Supabase client per window, created on first use and only when the coach is configured.
 * The session is kept in localStorage under "riftsense:coach-auth", so the main window, the paywall
 * window and the overlay (same origin) all share the same login.
 */
let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient | null {
  if (!coachConfigured) return null;
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storage: window.localStorage,
      storageKey: 'riftsense:coach-auth',
      detectSessionInUrl: false,
    },
  });
  return client;
}

/** A valid access token (refreshed by supabase-js when needed), or null when signed out / not configured. */
export async function getAccessToken(): Promise<string | null> {
  const sb = supabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  const sb = supabase();
  if (!sb) return null;
  try {
    return (await sb.auth.getSession()).data.session;
  } catch {
    return null;
  }
}

/** Login / logout / token refresh in this window. Returns the unsubscribe function. */
export function onAuthChange(cb: (session: Session | null) => void): () => void {
  const sb = supabase();
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((_event, session) => cb(session));
  return () => data.subscription.unsubscribe();
}
