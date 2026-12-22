import { useState } from 'react';
import { Check, Crown, Gem, Loader2, MessagesSquare, Sparkles, Users } from 'lucide-react';
import type { FounderChallenge } from '../../coach/api';
import { useFounder } from '../../coach/founder';
import { openPaywall } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { hasDiscord, openDiscord } from '../../config/community';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { useRiotAvatar } from '../../lib/riotAvatar';
import { DDRAGON_CDN } from '../../services/ddragon';
import { cx } from '../../lib/cx';
import { DiscordIcon } from '../brand/GameEmblems';

const PERKS: { text: string; Icon: typeof Crown }[] = [
  { text: '30 days of RiftSense Pro free', Icon: Sparkles },
  { text: 'Permanent gold FOUNDER badge on your profile', Icon: Crown },
  { text: 'Founder role on the Discord server', Icon: Gem },
];

/**
 * FOUNDER 100: the first 100 players who activate it (spots counted by Supabase).
 * v2.8.1: Riot ID -> set the starter profile icon the server asks for -> Verify (src/coach/founder.ts).
 */
function FounderCard() {
  const account = useAccount();
  const { state, claiming, start, verify } = useFounder();
  const linked = useRiotAvatar().riotId;
  const { status: lcu, summoner } = useLcu();
  const dd = useDDragon();
  const [msg, setMsg] = useState<string | null>(null);
  const [step, setStep] = useState<'idle' | 'riot' | 'icon'>('idle');
  const [riotId, setRiotId] = useState('');
  const [chal, setChal] = useState<FounderChallenge | null>(null);
  const ready = state.status === 'ready';
  const left = ready ? Math.max(0, state.total - state.taken) : null;
  const mine = ready ? state.number : null;
  const full = left === 0 && !mine;
  const iconSet = Boolean(chal && lcu === 'connected' && summoner && summoner.profileIconId === chal.icon_id);

  const activate = () => {
    setMsg(null);
    if (account.status !== 'ready') return void openPaywall('settings');
    setRiotId((v) => v || linked || '');
    setStep('riot');
  };

  const ask = async () => {
    setMsg(null);
    const r = await start(riotId);
    if ('error' in r) return void setMsg(r.error);
    setChal(r.challenge);
    setStep('icon');
  };

  const check = async () => {
    setMsg(null);
    const err = await verify();
    if (err === null) {
      setStep('idle');
      setChal(null);
    } else if (err.startsWith('The check expired')) {
      setStep('riot');
      setChal(null);
    }
    setMsg(err);
  };

  return (
    <section
      aria-label="FOUNDER 100"
      className="relative isolate flex flex-col gap-4 overflow-hidden rounded-[22px] border border-gold/45 bg-obsidian-card p-6 min-[1340px]:flex-row min-[1340px]:items-center"
    >
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-br from-gold/[0.18] via-transparent to-brand-primary/[0.16]" />
      <div className="min-w-0 flex-1">
        <p data-no-i18n className="font-display text-[22px] font-extrabold leading-tight text-gold-text">
          FOUNDER 100
        </p>
        <p className="text-[14px] font-semibold text-ink">Rewards for the first 100 players</p>
        <ul className="mt-3 flex flex-col gap-1.5">
          {PERKS.map(({ text, Icon }) => (
            <li key={text} className="flex items-center gap-2 text-[13.5px] text-ink-body">
              <Icon size={14} className="shrink-0 text-gold" />
              {text}
            </li>
          ))}
        </ul>
      </div>

      <div className="flex shrink-0 flex-col gap-3 min-[1340px]:w-[260px]">
        {ready ? (
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] text-ink-muted">Spots taken</span>
              <span className="num text-[20px] font-bold text-ink">
                {state.taken}
                <span className="text-[14px] text-ink-muted"> / {state.total}</span>
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-gradient-to-r from-brand-primary to-gold" style={{ width: `${Math.min(100, (state.taken / state.total) * 100)}%` }} />
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-ink-muted">{state.status === 'loading' ? 'Counting the spots…' : 'The spot counter isn’t available right now.'}</p>
        )}

        {mine ? (
          <p className="flex items-center gap-2 rounded-xl border border-gold/50 bg-gold/10 px-3 py-2.5 text-[13.5px] font-semibold text-gold-text">
            <Crown size={15} />
            <span>
              Founder <span className="num" data-no-i18n>#{mine}</span>
            </span>
          </p>
        ) : step === 'riot' && !full ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <label className="text-[12.5px] text-ink-muted" htmlFor="founder-riot-id">
              Your Riot ID (League account, level 30+)
            </label>
            <input
              id="founder-riot-id"
              data-no-i18n
              value={riotId}
              onChange={(e) => setRiotId(e.target.value)}
              placeholder="Name#TAG"
              maxLength={40}
              autoComplete="off"
              className="h-10 rounded-xl border border-white/15 bg-white/5 px-3 text-[14px] text-ink outline-none focus:border-gold/70"
            />
            <button
              type="submit"
              disabled={claiming || !riotId.includes('#')}
              className="flex h-11 items-center justify-center gap-2 rounded-xl bg-gold px-4 text-[14px] font-extrabold text-obsidian transition hover:brightness-110 disabled:cursor-default disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
            >
              {claiming && <Loader2 size={15} className="animate-spin" />}
              Continue
            </button>
          </form>
        ) : step === 'icon' && chal && !full ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3 rounded-xl border border-gold/40 bg-gold/[0.07] p-2.5">
              {dd.version ? (
                <img
                  src={`${DDRAGON_CDN}/cdn/${dd.version}/img/profileicon/${chal.icon_id}.png`}
                  alt=""
                  className="h-12 w-12 shrink-0 rounded-lg border border-gold/50"
                />
              ) : (
                <span className="num flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-gold/50 text-[13px] text-gold-text" data-no-i18n>
                  #{chal.icon_id}
                </span>
              )}
              <p className="text-[12.5px] leading-snug text-ink-body">
                To prove <span data-no-i18n className="font-semibold text-ink">{chal.riot_id}</span> is yours, set this profile icon in the League client, then press Verify. You can change it back right after.
              </p>
            </div>
            {iconSet && (
              <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-status-success-text">
                <Check size={13} /> Icon set in the League client
              </p>
            )}
            <button
              type="button"
              disabled={claiming}
              onClick={() => void check()}
              className="flex h-11 items-center justify-center gap-2 rounded-xl bg-gold px-4 text-[14px] font-extrabold text-obsidian transition hover:brightness-110 disabled:cursor-default disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
            >
              {claiming && <Loader2 size={15} className="animate-spin" />}
              Verify
            </button>
            <button type="button" onClick={() => { setStep('riot'); setChal(null); setMsg(null); }} className="text-[12.5px] text-ink-muted underline-offset-2 hover:underline">
              Use a different Riot ID
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={claiming || full || state.status !== 'ready'}
            onClick={activate}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-gold px-4 text-[14px] font-extrabold text-obsidian transition hover:brightness-110 disabled:cursor-default disabled:border disabled:border-gold/40 disabled:bg-transparent disabled:text-gold-text/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            {full ? 'All spots are taken' : account.status === 'signed_out' ? 'Sign in to activate' : 'Activate Founder status'}
          </button>
        )}
        {hasDiscord() && (
          <button
            type="button"
            onClick={() => void openDiscord()}
            className="flex h-9 items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 text-[13.5px] font-semibold text-[#C7D2FE] transition hover:bg-[#5865F2]/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5865F2]"
          >
            <DiscordIcon size={15} />
            Founder role on Discord
          </button>
        )}
        {msg && <p role="alert" className="text-[12.5px] text-status-warning-text">{msg}</p>}
      </div>
    </section>
  );
}

/** Official Discord: find teammates, send ideas, get your role. */
function DiscordCard() {
  const linked = hasDiscord();
  return (
    <section aria-label="RiftSense Discord" className="flex flex-col gap-4 rounded-[22px] border border-[#5865F2]/40 bg-gradient-to-br from-[#5865F2]/[0.16] to-obsidian-card p-6">
      <div className="flex items-center gap-3">
        <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-[#5865F2] text-white">
          <DiscordIcon size={26} />
          <span aria-hidden className="absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full border-2 border-obsidian-card bg-brand-primary" />
        </span>
        <div>
          <p className="font-display text-[17px] font-bold text-ink">RiftSense Official Discord</p>
          <p className="text-[13px] text-ink-muted">The community of RiftSense players</p>
        </div>
      </div>
      <ul className="flex flex-col gap-1.5 text-[13.5px] text-ink-body">
        <li className="flex items-center gap-2">
          <Users size={14} className="text-[#A5B4FC]" /> Find teammates for your next game
        </li>
        <li className="flex items-center gap-2">
          <MessagesSquare size={14} className="text-[#A5B4FC]" /> Suggest features and report problems
        </li>
        <li className="flex items-center gap-2">
          <Crown size={14} className="text-[#A5B4FC]" /> Get your Founder and package roles
        </li>
      </ul>
      <button
        type="button"
        disabled={!linked}
        onClick={() => void openDiscord()}
        className={cx(
          'mt-auto flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-[14px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5865F2]',
          linked ? 'bg-[#5865F2] text-white hover:brightness-110' : 'cursor-default border border-white/15 text-ink-muted',
        )}
      >
        <DiscordIcon size={17} />
        {linked ? 'Join the Discord' : 'Discord link coming soon'}
      </button>
    </section>
  );
}

export default function CommunityRow() {
  return (
    <div className="grid gap-4 [grid-template-columns:minmax(0,1.45fr)_minmax(0,1fr)]">
      <FounderCard />
      <DiscordCard />
    </div>
  );
}
