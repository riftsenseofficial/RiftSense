import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Check, Loader2, Sparkles, X } from 'lucide-react';
import { RsEmblem } from '../components/brand/RsEmblem';
import { CoachApiError, checkout, getMe, getPlans, registerMe, type CoachUser, type Plan } from '../coach/api';
import { PLATFORMS, coachConfigured } from '../coach/config';
import { emitAccessChanged } from '../coach/paywall';
import { clearProfileCache } from '../coach/profile';
import { getSession, onAuthChange, supabase } from '../coach/supabase';
import { cx } from '../lib/cx';
import PlanPicker from './PlanPicker';
import UpdateBanner, { CheckUpdatesButton } from '../updater/UpdateBanner';
import { isTauri } from '../lib/tauri';
import type { LcuSnapshot } from '../types/lcu';

/**
 * Paywall window (label "paywall"): login with an e-mail code, link the Riot ID, pick a package
 * (Basic / Standard / Premium) and pay through Paddle in the system browser.
 */
type Step = 'loading' | 'login' | 'register' | 'plans' | 'success';

const TIER_LABEL: Record<string, string> = { free: 'Free', basic: 'Basic', standard: 'Standard', premium: 'Premium' };

function message(e: unknown): string {
  const d = e instanceof CoachApiError ? e.detail : e instanceof Error ? e.message : String(e);
  switch (d) {
    case 'backend_unreachable': return 'RiftSense Coach server trenutno nije dostupan. Pokušaj ponovo za par minuta.';
    case 'riot_id_taken': return 'Ovaj Riot ID je već povezan sa drugim RiftSense nalogom.';
    case 'paddle_not_configured': return 'Plaćanje još nije podešeno na serveru.';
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
const PRIMARY = 'flex h-10 items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 text-[13px] font-semibold text-white transition hover:bg-brand-primary-hover disabled:opacity-50';
const SECONDARY = 'flex h-9 items-center justify-center gap-2 rounded-lg border border-line px-3 text-[12px] font-semibold text-ink-body transition hover:border-line-strong hover:text-ink disabled:opacity-50';

export default function PaywallApp() {
  const [step, setStep] = useState<Step>('loading');
  const [user, setUser] = useState<CoachUser | null>(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Where are we? No login -> login, login but no RiftSense account -> register, else the packages.
  const refresh = useCallback(async () => {
    setError(null);
    if (!(await getSession())) {
      setUser(null);
      setStep('login');
      return;
    }
    try {
      const me = await getMe();
      setUser(me);
      setStep((s) => (s === 'success' ? s : 'plans'));
    } catch (e) {
      if (e instanceof CoachApiError && e.status === 404) setStep('register');
      else if (e instanceof CoachApiError && e.status === 401) setStep('login');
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

  let body: ReactNode;
  if (!coachConfigured) {
    body = <p className="panel px-4 py-4 text-[13px] text-ink-body">RiftSense Coach još nije podešen.</p>;
  } else if (step === 'loading') {
    body = <p className="flex items-center gap-2 text-[13px] text-ink-muted"><Loader2 size={15} className="animate-spin" /> Učitavanje…</p>;
  } else if (step === 'login') {
    body = <LoginStep email={email} setEmail={setEmail} onDone={refresh} />;
  } else if (step === 'register') {
    body = <RegisterStep onDone={(me) => { setUser(me); setStep('plans'); emitAccessChanged(); }} />;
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
          <h1 className={cx('font-display font-bold', step === 'plans' ? 'text-[24px]' : 'text-[18px]')}>Otključaj RiftSense Coach</h1>
        </div>
        {error && <p className="mb-3 rounded-lg border border-status-danger/40 bg-obsidian-card px-3 py-2 text-[12px] text-status-danger-text">{error}</p>}
        {body}
        {coachConfigured && user && step !== 'loading' && (
          <p className={cx('mt-3 text-ink-muted', step === 'plans' ? 'text-[13.5px]' : 'text-[11.5px]')}>
            Prijavljen kao <b className="text-ink-body">{user.riot_id}</b>
            {user.riot_platform && ` · ${PLATFORMS.find((p) => p.id === user.riot_platform)?.label ?? user.riot_platform.toUpperCase()}`}
            {' · '}
            <button type="button" onClick={() => void signOut()} className="font-semibold text-brand-soft hover:underline">Odjavi se</button>
          </p>
        )}
        {coachConfigured && !user && (step === 'register') && (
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
  invalid_credentials: 'Pogrešan email ili lozinka.',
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

function LoginStep({ email, setEmail, onDone }: { email: string; setEmail: (v: string) => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'in' | 'up' | 'reset' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const ready = email.includes('@') && password.length > 0;

  const signIn = async () => {
    const sb = supabase();
    if (!sb || !ready || busy) return;
    if (!EMAIL_RE.test(email.trim())) {
      setError(AUTH_ERRORS.email_address_invalid);
      return;
    }
    setBusy('in');
    setError(null);
    setInfo(null);
    const { error: err } = await sb.auth.signInWithPassword({ email: email.trim(), password }).catch((e: Error) => ({ error: e }));
    setBusy(null);
    if (err) setError(authMessage(err));
    else {
      emitAccessChanged();
      onDone();
    }
  };

  const signUp = async () => {
    const sb = supabase();
    if (!sb || !ready || busy) return;
    if (!EMAIL_RE.test(email.trim())) {
      setError(AUTH_ERRORS.email_address_invalid);
      return;
    }
    if (password.length < 6) {
      setError(AUTH_ERRORS.weak_password);
      return;
    }
    setBusy('up');
    setError(null);
    setInfo(null);
    const { data, error: err } = await sb.auth
      .signUp({ email: email.trim(), password })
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
      setInfo('Nalog je napravljen. Potvrdi email preko linka koji ti je stigao, pa se prijavi.');
    }
  };

  /** Sends Supabase's password-reset link to the typed e-mail (also gives a password to accounts made without one). */
  const forgotPassword = async () => {
    const sb = supabase();
    if (!sb || busy) return;
    if (!EMAIL_RE.test(email.trim())) {
      setInfo(null);
      setError('Upiši svoj email iznad, pa klikni „Zaboravio sam lozinku“.');
      return;
    }
    setBusy('reset');
    setError(null);
    setInfo(null);
    const { error: err } = await sb.auth
      .resetPasswordForEmail(email.trim(), { redirectTo: PASSWORD_RESET_REDIRECT })
      .catch((e: Error) => ({ error: e }));
    setBusy(null);
    if (err) setError(authMessage(err));
    else setInfo(`Link za promjenu lozinke je poslat na ${email.trim()}. Otvori ga, postavi novu lozinku, pa se prijavi.`);
  };

  return (
    <section className="panel flex flex-col gap-3 px-5 py-5">
      <p className="text-[13px] font-semibold text-ink">1. Prijava</p>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">E-mail</span>
        <input className={INPUT} type="email" autoComplete="email" autoFocus value={email} placeholder="ime@primjer.com"
          onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Lozinka</span>
        <input className={INPUT} type="password" autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void signIn()} />
      </label>
      <button type="button" onClick={() => void forgotPassword()} disabled={busy !== null}
        className="self-start text-[11.5px] font-semibold text-brand-soft hover:underline disabled:opacity-50">
        {busy === 'reset' ? 'Šaljem link…' : 'Zaboravio sam lozinku'}
      </button>
      <button type="button" className={PRIMARY} disabled={busy !== null || !ready} onClick={() => void signIn()}>
        {busy === 'in' && <Loader2 size={15} className="animate-spin" />} Prijavi se
      </button>
      <button type="button" className={SECONDARY} disabled={busy !== null || !ready} onClick={() => void signUp()}>
        {busy === 'up' && <Loader2 size={15} className="animate-spin" />} Registruj se
      </button>
      {info && <p className="text-[12px] text-status-success-text">{info}</p>}
      {error && <p className="text-[12px] text-status-danger-text">{error}</p>}
    </section>
  );
}

// ------------------------------------------------------------------ step 2: Riot ID

function RegisterStep({ onDone }: { onDone: (me: CoachUser) => void }) {
  const [riotId, setRiotId] = useState('');
  const [platform, setPlatform] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prefill from the League client, the same snapshot the main window uses.
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<LcuSnapshot>('lcu_snapshot')
      .then((s) => {
        const p = s?.summoner;
        if (p?.gameName && p.tagLine) setRiotId((cur) => cur || `${p.gameName}#${p.tagLine}`);
      })
      .catch(() => {});
  }, []);

  const valid = /^.+#.+$/.test(riotId.trim());
  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await registerMe(riotId.trim(), platform || null));
    } catch (e) {
      if (e instanceof CoachApiError && e.detail === 'already_registered') onDone(await getMe());
      else setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel flex flex-col gap-3 px-5 py-5">
      <p className="text-[13px] font-semibold text-ink">2. Poveži Riot nalog</p>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Riot ID</span>
        <input className={INPUT} value={riotId} placeholder="Ime#TAG" onChange={(e) => setRiotId(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void submit()} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Server</span>
        <select className={INPUT} value={platform} onChange={(e) => setPlatform(e.target.value)}>
          <option value="">Automatski (prepoznaj iz Riot ID-a)</option>
          {PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label} ({p.id})</option>)}
        </select>
      </label>
      <button type="button" className={PRIMARY} disabled={busy || !valid} onClick={() => void submit()}>
        {busy && <Loader2 size={15} className="animate-spin" />} Nastavi
      </button>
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
