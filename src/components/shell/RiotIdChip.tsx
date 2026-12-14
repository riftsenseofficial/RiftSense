import { useEffect, useRef, useState } from 'react';
import { Check, UserRound } from 'lucide-react';
import { useAccount } from '../../coach/useAccount';
import { ensureRegistered } from '../../coach/api';
import { getSession } from '../../coach/supabase';
import { saveProfileRiotId, savedRiotId } from '../../coach/userProfile';
import { useLcu } from '../../context/LcuContext';
import { cx } from '../../lib/cx';

const RIOT_ID_RE = /^[^#]{3,16}#[A-Za-z0-9]{2,5}$/;

/**
 * v2.5.0 optional manual Riot ID in the header. Only shown to a signed-in player while the League
 * client is NOT running (with the client the Riot ID is recognised by itself). Never required.
 */
export default function RiotIdChip() {
  const { status } = useLcu();
  const account = useAccount();
  const [saved, setSaved] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (account.status !== 'ready') return;
    let alive = true;
    void getSession().then(async (s) => {
      const id = s ? await savedRiotId(s.user.id) : null;
      if (alive) setSaved(id);
    });
    return () => {
      alive = false;
    };
  }, [account.status, open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  if (status === 'connected' || account.status !== 'ready') return null;

  const save = async () => {
    const v = value.trim();
    if (!RIOT_ID_RE.test(v)) return setError('Format: Name#TAG');
    setBusy(true);
    setError(null);
    const ok = await saveProfileRiotId(v);
    if (ok) {
      void ensureRegistered(v).catch(() => undefined);
      setSaved(v);
      setOpen(false);
    } else setError('Sign in first');
    setBusy(false);
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => {
          setValue(saved ?? '');
          setError(null);
          setOpen((o) => !o);
        }}
        title="Riot ID (optional): recognised automatically when the League client runs"
        className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-obsidian-card px-2.5 text-[11.5px] font-semibold text-ink-muted transition hover:border-line-strong hover:text-ink"
      >
        <UserRound size={13} />
        <span className="hidden max-w-[140px] truncate min-[1100px]:inline" data-no-i18n={saved ? true : undefined}>{saved ?? 'Riot ID'}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-50 flex w-[260px] flex-col gap-2 rounded-xl border border-line bg-obsidian-card p-3 shadow-xl">
          <p className="text-[11.5px] text-ink-muted">Optional. With the League client running, your Riot ID is recognised automatically.</p>
          <div className="flex gap-1.5">
            <input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void save()}
              placeholder="Name#TAG"
              data-no-i18n
              className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-obsidian-bar px-2 text-[12.5px] text-ink outline-none focus:border-brand-active"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void save()}
              aria-label="Save Riot ID"
              className={cx('flex h-8 w-8 items-center justify-center rounded-lg bg-brand-primary text-obsidian transition hover:bg-brand-primary-hover disabled:opacity-50')}
            >
              <Check size={15} />
            </button>
          </div>
          {error && <p className="text-[11px] text-status-danger-text">{error}</p>}
        </div>
      )}
    </div>
  );
}
