import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { Loader2 } from 'lucide-react';
import { AUTH_ERRORS, EMAIL_RE, GOOGLE_ERRORS, GoogleLogo, MIN_PASSWORD, PASSWORD_RESET_REDIRECT, authMessage, normEmail } from '../coach/authText';
import { GoogleSignInError, cancelGoogleSignIn, signInWithGoogle } from '../coach/googleAuth';
import { emitAccessChanged } from '../coach/paywall';
import { supabase } from '../coach/supabase';
import WindowControls from '../components/WindowControls';
import { GameChip, RsIcon, RsLogo } from '../components/brand/RsIcons';
import { SceneArt } from '../components/brand/SceneArt';
import type { GameId } from '../types';
import { cx } from '../lib/cx';
import { isTauri } from '../lib/tauri';
import { setRememberMe, rememberMe } from './remember';

/**
 * Step 1 of the client: RiftSense login (Supabase Auth: e-mail + password, or Google), with
 * registration and password reset. The look follows the v3.0 client design: brand hero on the
 * left, the form on the right.
 */

type Mode = 'signin' | 'signup';

const FIELD = 'flex h-[50px] items-center gap-3 rounded-[10px] border border-line bg-obsidian-raised px-4 transition focus-within:border-brand-primary focus-within:ring-2 focus-within:ring-brand-primary/40';
const INPUT = 'min-w-0 flex-1 bg-transparent text-[14px] font-medium text-ink outline-none placeholder:text-[#A5A2C2]';

function PasswordField({ id, value, onChange, onEnter, autoComplete, placeholder }: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
  autoComplete: string;
  placeholder: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className={FIELD}>
      <RsIcon.lock className="shrink-0 text-[#A5A2C2]" />
      <input id={id} className={INPUT} type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onEnter()} />
      <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}
        className="flex h-8 w-8 items-center justify-center rounded-md text-[#A5A2C2] transition hover:text-ink">
        {show ? <RsIcon.eyeOff size={17} /> : <RsIcon.eye size={17} />}
      </button>
    </div>
  );
}

const HERO_ART: { game: GameId; left: string; width: string; clip: string }[] = [
  { game: 'lol', left: '0%', width: '46%', clip: 'polygon(0 0, 44% 0, 30% 100%, 0 100%)' },
  { game: 'valorant', left: '31%', width: '44%', clip: 'polygon(44.8% 0, 74% 0, 60% 100%, 30.8% 100%)' },
  { game: 'tft', left: '60%', width: '40%', clip: 'polygon(74.8% 0, 100% 0, 100% 100%, 60.8% 100%)' },
];

function Hero({ version }: { version: string }) {
  return (
    <section className="relative hidden h-full w-[54%] max-w-[780px] shrink-0 overflow-hidden rounded-3xl bg-rs-hero min-[980px]:block">
      {/* The three games side by side, cut on the slant of the RiftSense mark. */}
      <div aria-hidden className="absolute inset-0">
        {HERO_ART.map((h) => (
          <div key={h.game} className="absolute inset-0" style={{ clipPath: h.clip }}>
            <div className="absolute inset-y-0" style={{ left: h.left, width: h.width }}>
              <SceneArt game={h.game} />
            </div>
          </div>
        ))}
      </div>
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(180deg,rgba(14,13,25,0.72)_0%,rgba(14,13,25,0.05)_20%,rgba(14,13,25,0.15)_38%,rgba(20,16,48,0.93)_66%,#14102F_100%)]" />
      <div className="absolute left-12 top-11">
        <RsLogo size={38} />
      </div>
      <div className="absolute bottom-14 left-12 flex w-[min(560px,80%)] flex-col gap-5">
        {version && (
          <span className="self-start rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] font-bold tracking-[0.12em] text-[#C9BCFF]">
            DESKTOP CLIENT · v{version}
          </span>
        )}
        <h1 className="m-0 text-[clamp(34px,3.6vw,50px)] font-extrabold leading-[1.08] tracking-[0.01em]">
          PLAY SMARTER.
          <br />
          WIN MORE OFTEN.
        </h1>
        <p className="m-0 max-w-[480px] text-[16px] leading-[1.55] font-medium text-[#DEDCEE]">
          Live draft, builds, tier lists and match analysis for League of Legends, VALORANT and TFT, all in one place.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <GameChip game="lol" />
          <GameChip game="valorant" />
          <GameChip game="tft" />
        </div>
      </div>
    </section>
  );
}

export default function LoginScreen() {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [remember, setRemember] = useState(rememberMe);
  const [busy, setBusy] = useState<'in' | 'up' | 'reset' | 'google' | null>(null);
  const [googleWaiting, setGoogleWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [version, setVersion] = useState('');

  useEffect(() => {
    if (isTauri()) void getVersion().then(setVersion).catch(() => undefined);
  }, []);

  const clean = normEmail(email);
  const ready = clean.length > 0 && password.length > 0 && (mode === 'signin' || confirm.length > 0);

  const fail = (text: string) => {
    setInfo(null);
    setError(text);
  };

  const switchMode = (m: Mode) => {
    if (busy && busy !== 'google') return;
    setMode(m);
    setError(null);
    setInfo(null);
    setConfirm('');
  };

  const done = () => {
    setRememberMe(remember);
    emitAccessChanged();
    // The session listener (useSessionState) moves the client on to the game picker.
  };

  const signIn = async () => {
    const sb = supabase();
    if (!sb || busy) return;
    if (!clean) return fail('Enter your e-mail.');
    if (!EMAIL_RE.test(clean)) return fail(AUTH_ERRORS.email_address_invalid);
    if (!password) return fail('Enter your password.');
    setBusy('in');
    setError(null);
    setInfo(null);
    const { error: err } = await sb.auth.signInWithPassword({ email: clean, password }).catch((e: Error) => ({ error: e }));
    setBusy(null);
    if (err) setError(authMessage(err));
    else done();
  };

  const signUp = async () => {
    const sb = supabase();
    if (!sb || busy) return;
    if (!clean) return fail('Enter your e-mail.');
    if (!EMAIL_RE.test(clean)) return fail(AUTH_ERRORS.email_address_invalid);
    if (password.length < MIN_PASSWORD) return fail(AUTH_ERRORS.weak_password);
    if (password !== confirm) return fail('The passwords don’t match. Type the same password twice.');
    setBusy('up');
    setError(null);
    setInfo(null);
    const { data, error: err } = await sb.auth
      .signUp({ email: clean, password })
      .catch((e: Error) => ({ data: { user: null, session: null }, error: e }));
    setBusy(null);
    if (err) setError(authMessage(err));
    else if (data.session) done();
    else if (data.user && (data.user.identities?.length ?? 0) === 0) setError(AUTH_ERRORS.user_already_exists);
    else {
      setPassword('');
      setConfirm('');
      setMode('signin');
      setInfo('Account created. Confirm your e-mail with the link we sent you, then sign in.');
    }
  };

  const forgotPassword = async () => {
    const sb = supabase();
    if (!sb || busy) return;
    if (!EMAIL_RE.test(clean)) return fail('Type your e-mail above, then click “Forgot password?”.');
    setBusy('reset');
    setError(null);
    setInfo(null);
    const { error: err } = await sb.auth.resetPasswordForEmail(clean, { redirectTo: PASSWORD_RESET_REDIRECT }).catch((e: Error) => ({ error: e }));
    setBusy(null);
    if (err) setError(authMessage(err));
    else setInfo('A password reset link was sent to your e-mail. Open it, set a new password, then sign in. Check Spam if you don’t see it.');
  };

  const google = async () => {
    if (busy) return;
    setBusy('google');
    setGoogleWaiting(false);
    setError(null);
    setInfo(null);
    try {
      await signInWithGoogle(() => setGoogleWaiting(true));
      done();
    } catch (e) {
      const code = e instanceof GoogleSignInError ? e.code : 'google_failed';
      if (code !== 'google_cancelled') setError(GOOGLE_ERRORS[code]);
    } finally {
      setBusy(null);
      setGoogleWaiting(false);
    }
  };

  const submit = () => void (mode === 'signin' ? signIn() : signUp());

  return (
    <div className="relative flex h-full overflow-hidden bg-obsidian p-6 text-ink">
      <div aria-hidden className="pointer-events-none absolute left-[57%] top-[46%] h-[760px] w-[760px] rounded-full bg-[radial-gradient(circle,rgba(91,63,224,0.28),rgba(91,63,224,0)_70%)]" />
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 z-10 flex h-10 justify-end">
        <WindowControls />
      </div>

      <Hero version={version} />

      <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
        <form
          className="flex w-full max-w-[440px] flex-col gap-[22px]"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-col gap-2.5">
            <h2 className="m-0 text-[30px] font-bold">{mode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
            <p className="m-0 text-[15px] text-ink-muted">
              {mode === 'signin' ? 'Sign in to your RiftSense account to continue.' : 'One RiftSense account for every game.'}
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="rs-email" className="text-[14px] font-medium text-ink-muted">E-mail address</label>
            <div className={FIELD}>
              <RsIcon.mail className="shrink-0 text-[#A5A2C2]" />
              <input id="rs-email" type="email" autoComplete="email" autoFocus className={INPUT} placeholder="name@email.com"
                value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => setEmail(normEmail(email))} />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="rs-password" className="text-[14px] font-medium text-ink-muted">Password</label>
            <PasswordField id="rs-password" value={password} onChange={setPassword} onEnter={submit}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              placeholder={mode === 'signin' ? 'Enter your password' : 'At least 6 characters'} />
          </div>

          {mode === 'signup' && (
            <div className="flex flex-col gap-2">
              <label htmlFor="rs-confirm" className="text-[14px] font-medium text-ink-muted">Confirm password</label>
              <PasswordField id="rs-confirm" value={confirm} onChange={setConfirm} onEnter={submit} autoComplete="new-password" placeholder="Type the password again" />
            </div>
          )}

          {mode === 'signin' && (
            <div className="flex items-center justify-between">
              <label className="flex cursor-pointer items-center gap-2.5 text-[14px] font-medium text-ink-muted">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="m-0 h-[18px] w-[18px] accent-brand-primary" />
                Remember me
              </label>
              <button type="button" onClick={() => void forgotPassword()} disabled={busy !== null}
                className="text-[14px] font-semibold text-[#B6A6FF] transition hover:text-[#D3C9FF] disabled:opacity-50">
                {busy === 'reset' ? 'Sending link…' : 'Forgot password?'}
              </button>
            </div>
          )}

          <button type="submit" disabled={busy !== null || !ready}
            className="flex h-[52px] items-center justify-center gap-2 rounded-[10px] bg-brand-primary text-[15px] font-bold text-white shadow-[0_10px_28px_-8px_rgba(123,92,250,0.7)] transition hover:bg-brand-primary-hover disabled:opacity-60">
            {(busy === 'in' || busy === 'up') && <Loader2 size={16} className="animate-spin" />}
            {mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>

          <div className="flex items-center gap-4 text-[14px] text-[#A5A2C2]">
            <i className="h-px flex-1 bg-line" />
            or
            <i className="h-px flex-1 bg-line" />
          </div>

          <button type="button" onClick={() => void google()} disabled={busy !== null}
            className="flex h-[50px] items-center justify-center gap-2.5 rounded-[10px] border border-line bg-obsidian-raised text-[14px] font-semibold text-ink transition hover:border-brand-primary/60 disabled:opacity-60">
            {busy === 'google' ? <Loader2 size={17} className="animate-spin" /> : <GoogleLogo />}
            Continue with Google
          </button>
          {googleWaiting && (
            <p className="m-0 flex items-center gap-2 rounded-[10px] border border-brand-primary/40 bg-brand-primary/10 px-3 py-2 text-[13.5px] text-brand-soft">
              <span className="flex-1">Finish signing in in your browser. RiftSense signs you in as soon as you come back.</span>
              <button type="button" onClick={cancelGoogleSignIn} className="font-semibold hover:underline">Cancel</button>
            </p>
          )}

          {info && <p role="status" className="m-0 text-[14px] text-status-success-text">{info}</p>}
          {error && <p role="alert" className="m-0 text-[14px] text-status-danger-text">{error}</p>}

          <p className="m-0 mt-1 text-center text-[14px] text-ink-muted">
            {mode === 'signin' ? 'No account yet?' : 'Already have an account?'}{' '}
            <button type="button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')} className={cx('font-bold text-[#B6A6FF] transition hover:text-[#D3C9FF]')}>
              {mode === 'signin' ? 'Sign up' : 'Sign in'}
            </button>
          </p>
        </form>
        <p className="absolute bottom-2 m-0 text-[13px] text-[#A5A2C2]">© 2026 RiftSense · Not affiliated with Riot Games</p>
      </div>
    </div>
  );
}
