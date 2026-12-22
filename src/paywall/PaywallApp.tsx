import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { emit } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Check, Eye, EyeOff, Loader2, Sparkles, X } from 'lucide-react';
import { RsEmblem } from '../components/brand/RsEmblem';
import type { User } from '@supabase/supabase-js';
import { CoachApiError, checkout, getMe, getPlans, type CoachUser, type Plan } from '../coach/api';
import { PLATFORMS, coachConfigured } from '../coach/config';
import { emitAccessChanged } from '../coach/paywall';
import { clearProfileCache } from '../coach/profile';
import { getSession, onAuthChange, supabase } from '../coach/supabase';
import { GoogleSignInError, cancelGoogleSignIn, signInWithGoogle, type GoogleAuthError } from '../coach/googleAuth';
import { GAMES, SERVERS, isOnboarded, loadUserProfile, saveUserProfile, type GameId, type ServerId } from '../coach/userProfile';
import { cx } from '../lib/cx';
import PlanPicker from './PlanPicker';
import UpdateBanner, { CheckUpdatesButton } from '../updater/UpdateBanner';
import { isTauri } from '../lib/tauri';

/**
 * Paywall window (label "paywall"): login (Google, or e-mail + password), the one-time
 * "Personalizuj svoje okruženje" profile after the first sign-in (v2.5.0, replaces the blocking
 * "Poveži Riot nalog" step: the Riot ID now comes from the League client), pick a package
 * (Basic / Standard / Premium) and pay through Paddle in the system browser.
 */
type Step = 'loading' | 'login' | 'onboard' | 'plans' | 'success';

/** Main window listens for this (src/coach/useAccountBoot.ts) and opens the Dashboard. */
export const OPEN_DASHBOARD_EVENT = 'app:open-dashboard';
/** Why the window was opened (openPaywall(reason)). A package gate continues to the packages after onboarding. */
const REASON = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('reason') : null;
const PURCHASE_REASONS = new Set(['coach', 'overlay', 'insight', 'postgame', 'scouting', 'voice', 'builds']);

const TIER_LABEL: Record<string, string> = { free: 'Free', basic: 'Basic', standard: 'Standard', premium: 'Premium' };

function message(e: unknown): string {
  const d = e instanceof CoachApiError ? e.detail : e instanceof Error ? e.message : String(e);
  switch (d) {
    case 'backend_unreachable': return 'RiftSense Coach server trenutno nije dostupan. Pokušaj ponovo za par minuta.';
    case 'riot_id_taken': return 'Ovaj Riot ID je već povezan sa drugim RiftSense nalogom.';
    case 'paddle_not_configured': return 'Plaćanje još nije podešeno na serveru.';
    case 'already_subscribed': return 'Već imaš aktivan ovaj ili viši paket, pa nema nove naplate. Ako uplata nije prošla, ažuriraj karticu preko linka iz Paddle e-maila.';
    case 'paddle_error': return 'Paddle trenutno ne odgovara, pokušaj ponovo.';
    case 'paddle_unreachable': return 'Nema veze sa Paddle-om, provjeri internet i pokušaj ponovo.';
    case 'paddle_no_checkout_url': return 'Paddle nije vratio link za plaćanje. U Paddle-u postavi Default payment link.';
    case 'profiles_table_missing': return 'Prijava je uspjela, ali tabela profiles još ne postoji u Supabase-u. Pokreni supabase/migrations/20261128_profiles.sql u Supabase SQL editoru.';
    case 'missing_token':
    case 'invalid_token': return 'Prijava je istekla. Prijavi se ponovo.';
    // Unknown backend code (snake_case) -> generic text; real sentences (e.g. from Supabase) stay as they are.
    default: return !d || e instanceof CoachApiError || /^[a-z0-9_]+$/.test(d) ? 'Nešto nije u redu, pokušaj ponovo.' : d;
  }
}

const closeWindow = () => {
  if (isTauri()) void getCurrentWindow().close();
  else window.close();
};

const INPUT = 'h-10 w-full rounded-lg border border-line bg-obsidian-bar px-3 text-[13px] text-ink outline-none transition placeholder:text-ink-muted focus:border-brand-active';
const PRIMARY = 'flex h-10 items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 text-[13px] font-semibold text-obsidian transition hover:bg-brand-primary-hover disabled:opacity-50';
const SECONDARY = 'flex h-9 items-center justify-center gap-2 rounded-lg border border-line px-3 text-[12px] font-semibold text-ink-body transition hover:border-line-strong hover:text-ink disabled:opacity-50';

export default function PaywallApp() {
  const [step, setStep] = useState<Step>('loading');
  const [user, setUser] = useState<CoachUser | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Where are we? No login -> login, first sign-in -> "Personalizuj svoje okruženje", else the packages.
  const refresh = useCallback(async () => {
    setError(null);
    const session = await getSession();
    if (!session) {
      setUser(null);
      setAuthUser(null);
      setStep('login');
      return;
    }
    setAuthUser(session.user);
    if (!isOnboarded(await loadUserProfile(session.user))) {
      setStep((s) => (s === 'success' ? s : 'onboard'));
      return;
    }
    try {
      const me = await getMe();
      setUser(me);
      setStep((s) => (s === 'success' ? s : 'plans'));
    } catch (e) {
      if (e instanceof CoachApiError && e.status === 401) setStep('login');
      else {
        setError(message(e));
        setStep('plans');
      }
    }
  }, []);

  useEffect(() => {
    if (!coachConfigured) return;
    void refresh();
    return onAuthChange(() => void refresh());
  }, [refresh]);

  const signOut = async () => {
    await supabase()?.auth.signOut().catch(() => {});
    clearProfileCache();
    emitAccessChanged();
    setUser(null);
    setStep('login');
  };

  /** Profile saved: the main window opens the Dashboard; this window closes (or shows the packages when opened for one). */
  const finishOnboarding = async () => {
    emitAccessChanged();
    if (isTauri()) await emit(OPEN_DASHBOARD_EVENT).catch(() => {});
    if (isTauri() && !(REASON && PURCHASE_REASONS.has(REASON))) {
      closeWindow();
      return;
    }
    setStep('plans');
    void refresh();
  };

  let body: ReactNode;
  if (!coachConfigured) {
    body = <p className="panel px-4 py-4 text-[13px] text-ink-body">RiftSense Coach još nije podešen.</p>;
  } else if (step === 'loading') {
    body = <p className="flex items-center gap-2 text-[13px] text-ink-muted"><Loader2 size={15} className="animate-spin" /> Učitavanje…</p>;
  } else if (step === 'login') {
    body = <LoginStep email={email} setEmail={setEmail} onDone={refresh} />;
  } else if (step === 'onboard' && authUser) {
    body = <OnboardingStep user={authUser} onDone={() => void finishOnboarding()} />;
  } else if (step === 'success') {
    body = (
      <div className="panel flex flex-col items-center gap-3 px-6 py-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-status-success/15 text-status-success-text"><Check size={24} /></span>
        <p className="font-display text-[18px] font-bold">Paket {TIER_LABEL[user?.subscription_tier ?? 'basic']} je aktivan</p>
        <p className="text-[12.5px] text-ink-muted">Match Insight, post-match analiza i RiftSense Coach u overlay-u su otključani.</p>
        <button type="button" className={PRIMARY} onClick={closeWindow}>Nazad u RiftSense</button>
      </div>
    );
  } else {
    body = <PlansStep user={user} onActive={(me) => { setUser(me); setStep('success'); emitAccessChanged(); }} />;
  }

  return (
    <div className="flex h-full flex-col bg-obsidian">
      <header data-tauri-drag-region className="flex h-titlebar shrink-0 items-center gap-2.5 border-b border-line bg-obsidian-bar pl-4">
        <span className="pointer-events-none"><RsEmblem size={20} /></span>
        <span data-tauri-drag-region className="font-display text-[13px] font-bold">RiftSense Coach</span>
        <button type="button" aria-label="Zatvori" onClick={closeWindow} className="ml-auto flex h-titlebar w-[46px] items-center justify-center text-ink-muted transition-colors hover:bg-status-danger hover:text-white">
          <X size={16} />
        </button>
      </header>

      <main className="flex-1 overflow-y-auto bg-hub-glow px-6 py-4">
        <div className={cx('mx-auto w-full', step === 'plans' ? 'max-w-[1320px]' : 'max-w-md')}>
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={18} className="text-brand-accent" />
          <h1 className={cx('font-display font-bold', step === 'plans' ? 'text-[24px]' : 'text-[18px]')}>
            {step === 'onboard' ? 'Dobrodošao u RiftSense' : 'Otključaj RiftSense Coach'}
          </h1>
        </div>
        {error && <p className="mb-3 rounded-lg border border-status-danger/40 bg-obsidian-card px-3 py-2 text-[12px] text-status-danger-text">{error}</p>}
        {body}
        {coachConfigured && user && step !== 'loading' && (
          <p className={cx('mt-3 text-ink-muted', step === 'plans' ? 'text-[13.5px]' : 'text-[11.5px]')}>
            Prijavljen kao <b className="text-ink-body" data-no-i18n>{user.riot_id || authUser?.email || ''}</b>
            {user.riot_platform && ` · ${PLATFORMS.find((p) => p.id === user.riot_platform)?.label ?? user.riot_platform.toUpperCase()}`}
            {' · '}
            <button type="button" onClick={() => void signOut()} className="font-semibold text-brand-soft hover:underline">Odjavi se</button>
          </p>
        )}
        {coachConfigured && !user && (step === 'onboard') && (
          <button type="button" onClick={() => void signOut()} className="mt-4 text-[11.5px] font-semibold text-brand-soft hover:underline">Odjavi se</button>
        )}
        <p className="mt-4">
          <CheckUpdatesButton className="text-[11.5px] font-semibold text-brand-soft hover:underline disabled:opacity-50" />
        </p>
        </div>
      </main>
      <UpdateBanner />
    </div>
  );
}

// ------------------------------------------------------------------ step 1: e-mail + password login

const AUTH_ERRORS: Record<string, string> = {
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
function authMessage(err: { code?: string; message?: string; name?: string; status?: number }): string {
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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Where the password-reset e-mail link leads (must be listed under Supabase Auth > URL Configuration > Redirect URLs). */
const PASSWORD_RESET_REDIRECT = 'https://riftsense.live';
const MIN_PASSWORD = 6;

/** E-mail as Supabase stores it: no spaces around it, lower case. */
const normEmail = (v: string) => v.trim().toLowerCase();

const GOOGLE_ERRORS: Record<GoogleAuthError, string> = {
  google_not_desktop: 'Prijava sa Google-om radi u RiftSense desktop aplikaciji.',
  google_disabled: 'Prijava sa Google-om još nije uključena na serveru. Za sada se prijavi emailom i lozinkom.',
  google_ports_busy: 'Ne mogu da otvorim lokalni port za Google prijavu (47821-47823). Zatvori drugu RiftSense prijavu pa pokušaj ponovo.',
  google_timeout: 'Google prijava nije završena u roku od 5 minuta. Pokušaj ponovo.',
  google_cancelled: 'Google prijava je otkazana.',
  google_denied: 'Google prijava je odbijena u browseru.',
  google_failed: 'Google prijava nije uspjela. Pokušaj ponovo ili se prijavi emailom.',
};

/** Google's "G" in its own colours (brand asset, kept as is). */
function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

function PasswordInput({ value, onChange, onEnter, autoComplete, placeholder }: {
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  autoComplete: string;
  placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input className={cx(INPUT, 'pr-10')} type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value}
        placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onEnter?.()} />
      <button type="button" onClick={() => setShow((v) => !v)} tabIndex={-1}
        aria-label={show ? 'Sakrij lozinku' : 'Prikaži lozinku'} title={show ? 'Sakrij lozinku' : 'Prikaži lozinku'}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-ink-muted transition hover:text-ink">
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

type Mode = 'signin' | 'signup';

function LoginStep({ email, setEmail, onDone }: { email: string; setEmail: (v: string) => void; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState<'in' | 'up' | 'reset' | 'google' | null>(null);
  const [googleWaiting, setGoogleWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const clean = normEmail(email);
  const ready = clean.length > 0 && password.length > 0 && (mode === 'signin' || confirm.length > 0);

  const switchMode = (m: Mode) => {
    if (busy && busy !== 'google') return;
    setMode(m);
    setError(null);
    setInfo(null);
    setConfirm('');
  };

  const fail = (text: string) => {
    setInfo(null);
    setError(text);
  };

  const signIn = async () => {
    const sb = supabase();
    if (!sb || busy) return;
    if (!clean) return fail('Upiši svoj email.');
    if (!EMAIL_RE.test(clean)) return fail(AUTH_ERRORS.email_address_invalid);
    if (!password) return fail('Upiši lozinku.');
    setBusy('in');
    setError(null);
    setInfo(null);
    const { error: err } = await sb.auth.signInWithPassword({ email: clean, password }).catch((e: Error) => ({ error: e }));
    setBusy(null);
    if (err) setError(authMessage(err));
    else {
      emitAccessChanged();
      onDone();
    }
  };

  const signUp = async () => {
    const sb = supabase();
    if (!sb || busy) return;
    if (!clean) return fail('Upiši svoj email.');
    if (!EMAIL_RE.test(clean)) return fail(AUTH_ERRORS.email_address_invalid);
    if (password.length < MIN_PASSWORD) return fail(AUTH_ERRORS.weak_password);
    if (password !== confirm) return fail('Lozinke se ne poklapaju. Upiši istu lozinku dva puta.');
    setBusy('up');
    setError(null);
    setInfo(null);
    const { data, error: err } = await sb.auth
      .signUp({ email: clean, password })
      .catch((e: Error) => ({ data: { user: null, session: null }, error: e }));
    setBusy(null);
    if (err) {
      setError(authMessage(err));
    } else if (data.session) {
      emitAccessChanged();
      onDone();
    } else if (data.user && (data.user.identities?.length ?? 0) === 0) {
      // Supabase hides existing accounts when e-mail confirmation is on: no error, no identities.
      setError(AUTH_ERRORS.user_already_exists);
    } else {
      setPassword('');
      setConfirm('');
      setMode('signin');
      setInfo('Nalog je napravljen. Potvrdi email preko linka koji ti je stigao, pa se prijavi.');
    }
  };

  /** Sends Supabase's password-reset link to the typed e-mail (also gives a password to accounts made without one). */
  const forgotPassword = async () => {
    const sb = supabase();
    if (!sb || busy) return;
    if (!EMAIL_RE.test(clean)) return fail('Upiši svoj email iznad, pa klikni „Zaboravio sam lozinku“.');
    setBusy('reset');
    setError(null);
    setInfo(null);
    const { error: err } = await sb.auth
      .resetPasswordForEmail(clean, { redirectTo: PASSWORD_RESET_REDIRECT })
      .catch((e: Error) => ({ error: e }));
    setBusy(null);
    if (err) setError(authMessage(err));
    else setInfo('Link za promjenu lozinke je poslat na tvoj email. Otvori ga, postavi novu lozinku, pa se prijavi. Ako ga ne vidiš, provjeri Spam.');
  };

  const google = async () => {
    if (busy) return;
    setBusy('google');
    setGoogleWaiting(false);
    setError(null);
    setInfo(null);
    try {
      await signInWithGoogle(() => setGoogleWaiting(true));
      emitAccessChanged();
      onDone();
    } catch (e) {
      const code = e instanceof GoogleSignInError ? e.code : 'google_failed';
      if (code !== 'google_cancelled') {
        if (e instanceof GoogleSignInError && e.detail) console.error('[RiftSense] Google sign-in failed', e.detail);
        setError(GOOGLE_ERRORS[code]);
      }
    } finally {
      setBusy(null);
      setGoogleWaiting(false);
    }
  };

  const submit = () => void (mode === 'signin' ? signIn() : signUp());
  const tab = (m: Mode) => cx(
    'flex h-9 flex-1 items-center justify-center rounded-md text-[12.5px] font-semibold transition',
    mode === m ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink',
  );

  return (
    <section className="panel flex flex-col gap-3 px-5 py-5">
      <p className="text-[13px] font-semibold text-ink">{mode === 'signin' ? '1. Prijava' : '1. Napravi nalog'}</p>

      <div className="flex gap-1 rounded-lg border border-line bg-obsidian-bar p-1" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'signin'} className={tab('signin')} onClick={() => switchMode('signin')}>Prijavi se</button>
        <button type="button" role="tab" aria-selected={mode === 'signup'} className={tab('signup')} onClick={() => switchMode('signup')}>Napravi nalog</button>
      </div>

      <button type="button" onClick={() => void google()} disabled={busy !== null}
        className="flex h-11 items-center justify-center gap-2.5 rounded-lg border border-line-strong bg-obsidian-card px-4 text-[13.5px] font-semibold text-ink transition hover:border-brand-active hover:bg-obsidian-bar disabled:opacity-50">
        {busy === 'google' ? <Loader2 size={17} className="animate-spin" /> : <GoogleLogo />} Nastavi sa Google-om
      </button>
      {googleWaiting && (
        <p className="flex items-center gap-2 rounded-lg border border-brand-accent/40 bg-brand-primary/10 px-3 py-2 text-[12px] text-brand-soft">
          <span className="flex-1">Završi prijavu u browseru. RiftSense će te prijaviti čim se vratiš.</span>
          <button type="button" onClick={cancelGoogleSignIn} className="font-semibold hover:underline">Otkaži</button>
        </p>
      )}

      <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
        <span className="h-px flex-1 bg-line" /><span>ili emailom</span><span className="h-px flex-1 bg-line" />
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">E-mail</span>
        <input className={INPUT} type="email" autoComplete="email" autoFocus value={email} placeholder="ime@primjer.com"
          onChange={(e) => setEmail(e.target.value)} onBlur={() => setEmail(normEmail(email))} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Lozinka</span>
        <PasswordInput value={password} onChange={setPassword} onEnter={submit}
          autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
          placeholder={mode === 'signup' ? 'Najmanje 6 karaktera' : undefined} />
      </label>
      {mode === 'signup' && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Potvrdi lozinku</span>
          <PasswordInput value={confirm} onChange={setConfirm} onEnter={submit} autoComplete="new-password" />
        </label>
      )}
      {mode === 'signin' && (
        <button type="button" onClick={() => void forgotPassword()} disabled={busy !== null}
          className="self-start text-[11.5px] font-semibold text-brand-soft hover:underline disabled:opacity-50">
          {busy === 'reset' ? 'Šaljem link…' : 'Zaboravio sam lozinku'}
        </button>
      )}
      <button type="button" className={PRIMARY} disabled={busy !== null || !ready} onClick={submit}>
        {(busy === 'in' || busy === 'up') && <Loader2 size={15} className="animate-spin" />}
        {mode === 'signin' ? 'Prijavi se' : 'Napravi nalog'}
      </button>
      <p className="text-[11.5px] text-ink-muted">
        {mode === 'signin' ? 'Nemaš nalog?' : 'Već imaš nalog?'}{' '}
        <button type="button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')} className="font-semibold text-brand-soft hover:underline">
          {mode === 'signin' ? 'Napravi nalog' : 'Prijavi se'}
        </button>
      </p>
      {info && <p className="text-[12px] text-status-success-text">{info}</p>}
      {error && <p className="text-[12px] text-status-danger-text">{error}</p>}
    </section>
  );
}

// ------------------------------------------------------------------ step 2: Personalizuj svoje okruženje (v2.5.0)

const LABEL = 'text-[11px] font-semibold uppercase tracking-wide text-ink-muted';
const today = () => new Date().toISOString().slice(0, 10);

/**
 * One-time profile after the first sign-in. Nothing here is about Riot: the Riot ID is recognised
 * from the League client (or typed in the header later). Saved in the local database at once and in
 * Supabase user_profiles; the welcome e-mail goes out the first time.
 */
function OnboardingStep({ user, onDone }: { user: User; onDone: () => void }) {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const [fullName, setFullName] = useState(typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : '');
  const [birth, setBirth] = useState('');
  const [games, setGames] = useState<GameId[]>(['lol']);
  const [server, setServer] = useState<ServerId>('EUNE');
  const [promo, setPromo] = useState('');
  const [optIn, setOptIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const toggleGame = (g: GameId) => setGames((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));
  const ready = fullName.trim().length >= 2 && Boolean(birth) && games.length > 0;

  const submit = async () => {
    if (busy) return;
    if (fullName.trim().length < 2) return setError('Upiši ime i prezime.');
    if (!birth || birth > today() || birth < '1900-01-01') return setError('Upiši ispravan datum rođenja.');
    if (!games.length) return setError('Štikliraj bar jednu igru koju pratiš.');
    setBusy(true);
    setError(null);
    try {
      const { synced } = await saveUserProfile(user, {
        full_name: fullName,
        birth_date: birth,
        games,
        primary_server: server,
        promo_code: promo.trim() || null,
        marketing_opt_in: optIn,
      });
      if (!synced) {
        // Saved on this PC; Supabase gets it on the next start. Don't block the player for that.
        setOffline(true);
        window.setTimeout(onDone, 1500);
        return;
      }
      onDone();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel flex flex-col gap-3 px-5 py-5">
      <div>
        <p className="text-[13px] font-semibold text-ink">2. Personalizuj svoje okruženje</p>
        <p className="mt-0.5 text-[11.5px] text-ink-muted">Samo jednom. Riot ID se prepoznaje sam kad pokreneš League klijent.</p>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className={LABEL}>Ime i prezime</span>
        <input className={INPUT} autoComplete="name" autoFocus value={fullName} placeholder="Marko Marković" maxLength={120}
          onChange={(e) => setFullName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void submit()} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className={LABEL}>E-mail</span>
        <input className={cx(INPUT, 'opacity-70')} value={user.email ?? ''} readOnly tabIndex={-1} data-no-i18n />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className={LABEL}>Datum rođenja</span>
        <input className={INPUT} type="date" value={birth} min="1900-01-01" max={today()} onChange={(e) => setBirth(e.target.value)} />
      </label>
      <fieldset className="flex flex-col gap-1.5">
        <legend className={cx(LABEL, 'mb-1.5')}>Igre koje pratiš</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {GAMES.map((g) => (
            <label key={g.id} className={cx('flex h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-[12.5px] transition',
              games.includes(g.id) ? 'border-brand-active bg-brand-primary/10 text-ink' : 'border-line bg-obsidian-bar text-ink-body hover:border-line-strong')}>
              <input type="checkbox" className="accent-[#10B981]" checked={games.includes(g.id)} onChange={() => toggleGame(g.id)} />
              <span data-no-i18n>{g.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1.5">
          <span className={LABEL}>Primarni server</span>
          <select className={INPUT} value={server} onChange={(e) => setServer(e.target.value as ServerId)} data-no-i18n>
            {SERVERS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={LABEL}>Promo kôd (opciono)</span>
          <input className={cx(INPUT, 'uppercase')} value={promo} placeholder="DUKELA" maxLength={32} onChange={(e) => setPromo(e.target.value)} data-no-i18n />
        </label>
      </div>
      <label className="flex cursor-pointer items-start gap-2 text-[12px] text-ink-body">
        <input type="checkbox" className="mt-0.5 accent-[#10B981]" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
        <span>Želim obavještenja o popustima i novim funkcijama na email (možeš se odjaviti bilo kada).</span>
      </label>
      <button type="button" className={PRIMARY} disabled={busy || !ready} onClick={() => void submit()}>
        {busy && <Loader2 size={15} className="animate-spin" />} Sačuvaj i uđi u RiftSense
      </button>
      {offline && <p className="text-[12px] text-status-success-text">Profil je sačuvan na ovom računaru. Server će ga dobiti čim bude dostupan.</p>}
      {error && <p className="text-[12px] text-status-danger-text">{error}</p>}
    </section>
  );
}

// ------------------------------------------------------------------ step 3: packages + Paddle

function PlansStep({ user, onActive }: { user: CoachUser | null; onActive: (me: CoachUser) => void }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<string | null>(null);
  const until = useRef(0);

  useEffect(() => {
    void getPlans().then(setPlans).catch((e) => setError(message(e)));
  }, []);

  const check = useCallback(async (manual: boolean) => {
    clearProfileCache(); // the package may have just changed (Paddle webhook)
    try {
      const me = await getMe();
      if (me.has_active_subscription && (me.subscription_tier !== user?.subscription_tier || !user?.has_active_subscription || manual)) {
        onActive(me);
        return true;
      }
      if (manual) setChecked('Uplata još nije stigla. Ako si upravo platio, sačekaj par sekundi.');
    } catch (e) {
      if (manual) setError(message(e));
    }
    return false;
  }, [onActive, user]);

  // After opening checkout: look for the Paddle webhook every 5 s for up to 10 minutes.
  useEffect(() => {
    if (!waiting) return;
    let inFlight = false; // a slow check (or a wake-up from sleep) must not stack requests
    const id = window.setInterval(() => {
      if (Date.now() > until.current) { setWaiting(false); return; }
      if (inFlight) return;
      inFlight = true;
      void check(false)
        .then((ok) => ok && setWaiting(false))
        .finally(() => { inFlight = false; });
    }, 5000);
    return () => window.clearInterval(id);
  }, [waiting, check]);

  const buy = async (tier: Plan['tier']) => {
    setBusy(tier);
    setError(null);
    setChecked(null);
    try {
      const { checkout_url } = await checkout(tier);
      if (isTauri()) await openUrl(checkout_url);
      else window.open(checkout_url, '_blank');
      until.current = Date.now() + 10 * 60_000;
      setWaiting(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const active = user?.has_active_subscription ? user.subscription_tier : null;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <p className="text-[16px] font-semibold text-ink">3. Izaberi paket</p>
        {user && (
          <span className={cx('pill ml-auto border text-[13px]', active ? 'border-status-success/50 text-status-success-text' : 'border-line bg-obsidian-card text-ink-muted')}>
            {active ? `${TIER_LABEL[active]} aktivan` : 'Free'}
            {active && user.subscription_expires_at && ` do ${new Date(user.subscription_expires_at).toLocaleDateString()}`}
          </span>
        )}
      </div>

      {!plans && !error && <p className="flex items-center gap-2 text-[13px] text-ink-muted"><Loader2 size={15} className="animate-spin" /> Učitavanje paketa…</p>}

      {plans && <PlanPicker plans={plans} active={active} busy={busy} onBuy={(t) => void buy(t)} />}

      {waiting && (
        <p className="flex items-center gap-2 rounded-lg border border-brand-accent/40 bg-brand-primary/10 px-3 py-2 text-[12px] text-brand-soft">
          <Loader2 size={14} className="animate-spin" /> Završi plaćanje u browseru (Paddle). Ovaj prozor će se sam osvježiti.
        </p>
      )}
      {checked && <p className="text-[12px] text-ink-muted">{checked}</p>}
      {error && <p className="text-[12px] text-status-danger-text">{error}</p>}
      <div className="flex items-center gap-3">
        {plans && <button type="button" className={SECONDARY} onClick={() => void check(true)}>Provjeri status</button>}
        <p className="text-[13px] text-ink-muted">Plaćanje obrađuje Paddle.com (Merchant of Record). Otkazivanje bilo kada.</p>
      </div>
    </section>
  );
}
