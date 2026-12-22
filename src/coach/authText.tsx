import type { GoogleAuthError } from './googleAuth';

/**
 * Login texts and checks shared by the client's login screen (src/flow/LoginScreen.tsx) and the
 * Account & Premium window (src/paywall/PaywallApp.tsx): Supabase Auth error -> Serbian sentence,
 * e-mail format, Google sign-in errors and Google's "G".
 */

export const AUTH_ERRORS: Record<string, string> = {
  invalid_credentials: 'Pogrešan email ili lozinka. Ako si nalog napravio preko Google-a, klikni „Nastavi sa Google-om“.',
  email_not_confirmed: 'Email još nije potvrđen. Otvori link koji ti je stigao, pa se prijavi.',
  user_already_exists: 'Nalog sa ovim emailom već postoji. Prijavi se, ili klikni „Zaboravio sam lozinku“ ako je nemaš.',
  email_exists: 'Nalog sa ovim emailom već postoji. Prijavi se, ili klikni „Zaboravio sam lozinku“ ako je nemaš.',
  weak_password: 'Lozinka je preslaba: mora imati bar 6 karaktera.',
  email_address_invalid: 'Email adresa nije ispravna.',
  validation_failed: 'Email ili lozinka nisu ispravni.',
  over_email_send_rate_limit: 'Previše pokušaja slanja emaila. Sačekaj par minuta pa pokušaj ponovo.',
  over_request_rate_limit: 'Previše pokušaja. Sačekaj minut pa pokušaj ponovo.',
  signup_disabled: 'Registracija novih naloga je trenutno isključena.',
  email_provider_disabled: 'Prijava emailom je trenutno isključena.',
};

/**
 * Supabase Auth error -> text for the player: a clear Serbian sentence for the known codes, and
 * for everything else Supabase's own message (never a vague "try again"), so a real problem is
 * visible. A network failure says so.
 */
export function authMessage(err: { code?: string; message?: string; name?: string; status?: number }): string {
  if (err.code && AUTH_ERRORS[err.code]) return AUTH_ERRORS[err.code];
  const raw = err.message || '';
  const m = raw.toLowerCase();
  if (m.includes('invalid login credentials')) return AUTH_ERRORS.invalid_credentials;
  if (m.includes('email not confirmed')) return AUTH_ERRORS.email_not_confirmed;
  if (m.includes('already registered')) return AUTH_ERRORS.user_already_exists;
  if (m.includes('password should be at least')) return AUTH_ERRORS.weak_password;
  if (m.includes('invalid format') || m.includes('is invalid')) return `${AUTH_ERRORS.email_address_invalid} (${raw})`;
  if (err.name === 'AuthRetryableFetchError' || m.includes('failed to fetch') || m.includes('network')) {
    console.error('[RiftSense] Supabase auth request failed', err);
    return 'Nema veze sa serverom za prijavu (Supabase). Provjeri internet i pokušaj ponovo.';
  }
  return raw ? `Prijava nije uspjela: ${raw}` : 'Prijava nije uspjela, pokušaj ponovo.';
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Where the password-reset e-mail link leads (must be listed under Supabase Auth > URL Configuration > Redirect URLs). */
export const PASSWORD_RESET_REDIRECT = 'https://riftsense.live';
export const MIN_PASSWORD = 6;

/** E-mail as Supabase stores it: no spaces around it, lower case. */
export const normEmail = (v: string) => v.trim().toLowerCase();

export const GOOGLE_ERRORS: Record<GoogleAuthError, string> = {
  google_not_desktop: 'Prijava sa Google-om radi u RiftSense desktop aplikaciji.',
  google_disabled: 'Prijava sa Google-om još nije uključena na serveru. Za sada se prijavi emailom i lozinkom.',
  google_ports_busy: 'Ne mogu da otvorim lokalni port za Google prijavu (47821-47823). Zatvori drugu RiftSense prijavu pa pokušaj ponovo.',
  google_timeout: 'Google prijava nije završena u roku od 5 minuta. Pokušaj ponovo.',
  google_cancelled: 'Google prijava je otkazana.',
  google_denied: 'Google prijava je odbijena u browseru.',
  google_failed: 'Google prijava nije uspjela. Pokušaj ponovo ili se prijavi emailom.',
};

/** Google's "G" in its own colours (brand asset, kept as is). */
export function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

