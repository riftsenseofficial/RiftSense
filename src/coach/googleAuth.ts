import { createClient, type SupportedStorage } from '@supabase/supabase-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config';
import { supabase } from './supabase';
import { isTauri } from '../lib/tauri';

/**
 * v2.3.2: "Continue with Google" in the desktop app.
 *
 * 1. Rust opens a one-shot HTTP server on 127.0.0.1 (src-tauri/src/oauth.rs) and gives us its port.
 * 2. A throwaway PKCE Supabase client (in-memory storage, so the app's own client and the e-mail
 *    password-reset links keep working exactly as before) builds the Google sign-in URL with
 *    redirect http://127.0.0.1:<port>/auth/callback, and the system browser opens it.
 * 3. The browser comes back to that address, Rust sends us `?code=...`, the PKCE client trades the
 *    code for a session, and the session is handed to the app's normal client (persisted in
 *    localStorage, so the player stays signed in).
 */

const WAIT_MS = 5 * 60_000;

/** Error codes thrown by signInWithGoogle(); PaywallApp turns them into text. */
export type GoogleAuthError =
  | 'google_not_desktop'
  | 'google_disabled'
  | 'google_ports_busy'
  | 'google_timeout'
  | 'google_cancelled'
  | 'google_denied'
  | 'google_failed';

export class GoogleSignInError extends Error {
  constructor(public code: GoogleAuthError, public detail?: string) {
    super(detail || code);
  }
}

/** Plain in-memory storage for the throwaway PKCE client (holds the code verifier). */
function memoryStorage(): SupportedStorage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

/** Is the Google provider switched on in Supabase? null when the settings can't be read. */
async function googleEnabled(): Promise<boolean | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
    if (!r.ok) return null;
    const j = (await r.json()) as { external?: Record<string, boolean> };
    return j.external ? Boolean(j.external.google) : null;
  } catch {
    return null;
  }
}

let cancelCurrent: (() => void) | null = null;

/** Stops a sign-in that is waiting for the browser. */
export function cancelGoogleSignIn(): void {
  cancelCurrent?.();
}

/**
 * Full Google sign-in. Resolves when the app's Supabase client holds the new session; throws
 * GoogleSignInError otherwise. `onBrowserOpened` fires once the browser has the Google page.
 */
export async function signInWithGoogle(onBrowserOpened?: () => void): Promise<void> {
  const main = supabase();
  if (!main) throw new GoogleSignInError('google_failed');
  if (!isTauri()) throw new GoogleSignInError('google_not_desktop');
  if ((await googleEnabled()) === false) throw new GoogleSignInError('google_disabled');

  cancelCurrent?.();

  let port: number;
  try {
    port = await invoke<number>('oauth_listen');
  } catch {
    throw new GoogleSignInError('google_ports_busy');
  }
  const redirectTo = `http://127.0.0.1:${port}/auth/callback`;

  const pkce = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      flowType: 'pkce',
      storage: memoryStorage(),
      storageKey: 'riftsense:oauth-pkce',
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  // Listen before the browser opens, so a very fast answer is not missed.
  let unlisten: (() => void) | null = null;
  let timer = 0;
  const query = await new Promise<string>((resolve, reject) => {
    const stop = () => {
      unlisten?.();
      window.clearTimeout(timer);
      cancelCurrent = null;
    };
    cancelCurrent = () => {
      stop();
      void invoke('oauth_cancel').catch(() => undefined);
      reject(new GoogleSignInError('google_cancelled'));
    };
    timer = window.setTimeout(() => {
      stop();
      void invoke('oauth_cancel').catch(() => undefined);
      reject(new GoogleSignInError('google_timeout'));
    }, WAIT_MS);

    void listen<string>('oauth-callback', (e) => {
      stop();
      resolve(e.payload ?? '');
    })
      .then((un) => {
        unlisten = un;
        return pkce.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
        });
      })
      .then(async (res) => {
        if (!res) return;
        if (res.error || !res.data.url) throw res.error ?? new Error('no_url');
        await openUrl(res.data.url);
        onBrowserOpened?.();
      })
      .catch((err: unknown) => {
        stop();
        void invoke('oauth_cancel').catch(() => undefined);
        reject(new GoogleSignInError('google_failed', err instanceof Error ? err.message : String(err)));
      });
  });

  const params = new URLSearchParams(query);
  const error = params.get('error');
  if (error) {
    const desc = params.get('error_description') ?? '';
    if (error === 'access_denied' && !/provider|not enabled/i.test(desc)) throw new GoogleSignInError('google_denied', desc);
    if (/not enabled|unsupported provider/i.test(desc)) throw new GoogleSignInError('google_disabled', desc);
    throw new GoogleSignInError('google_failed', desc || error);
  }

  let access_token = params.get('access_token');
  let refresh_token = params.get('refresh_token');
  const code = params.get('code');
  if (code) {
    const { data, error: exErr } = await pkce.auth.exchangeCodeForSession(code);
    if (exErr || !data.session) throw new GoogleSignInError('google_failed', exErr?.message);
    access_token = data.session.access_token;
    refresh_token = data.session.refresh_token;
  }
  if (!access_token || !refresh_token) throw new GoogleSignInError('google_failed', 'no_session');

  const { error: setErr } = await main.auth.setSession({ access_token, refresh_token });
  if (setErr) throw new GoogleSignInError('google_failed', setErr.message);
}
