import { useState } from 'react';
import { Crown, Gem, Loader2, MessagesSquare, Sparkles, Users } from 'lucide-react';
import { useFounder } from '../../coach/founder';
import { openPaywall } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { hasDiscord, openDiscord } from '../../config/community';
import { cx } from '../../lib/cx';
import { DiscordIcon } from '../brand/GameEmblems';

const PERKS: { text: string; Icon: typeof Crown }[] = [
  { text: '30 days of RiftSense Pro free', Icon: Sparkles },
  { text: 'Permanent gold FOUNDER badge on your profile', Icon: Crown },
  { text: 'Founder role on the Discord server', Icon: Gem },
];

/** FOUNDER 100: the first 100 players who activate it (spots counted by Supabase). */
function FounderCard() {
  const account = useAccount();
  const { state, claiming, claim } = useFounder();
  const [msg, setMsg] = useState<string | null>(null);
  const ready = state.status === 'ready';
  const left = ready ? Math.max(0, state.total - state.taken) : null;
  const mine = ready ? state.number : null;
  const full = left === 0 && !mine;

  const activate = async () => {
    setMsg(null);
    if (account.status !== 'ready') return void openPaywall('settings');
    setMsg(await claim());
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
        <p className="text-[13px] font-semibold text-ink">Rewards for the first 100 players</p>
        <ul className="mt-3 flex flex-col gap-1.5">
          {PERKS.map(({ text, Icon }) => (
            <li key={text} className="flex items-center gap-2 text-[12.5px] text-ink-body">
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
              <span className="text-[12px] text-ink-muted">Spots taken</span>
              <span className="num text-[20px] font-bold text-ink">
                {state.taken}
                <span className="text-[13px] text-ink-muted"> / {state.total}</span>
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-gradient-to-r from-brand-primary to-gold" style={{ width: `${Math.min(100, (state.taken / state.total) * 100)}%` }} />
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-ink-muted">{state.status === 'loading' ? 'Counting the spots…' : 'The spot counter isn’t available right now.'}</p>
        )}

        {mine ? (
          <p className="flex items-center gap-2 rounded-xl border border-gold/50 bg-gold/10 px-3 py-2.5 text-[12.5px] font-semibold text-gold-text">
            <Crown size={15} />
            <span>
              Founder <span className="num" data-no-i18n>#{mine}</span>
            </span>
          </p>
        ) : (
          <button
            type="button"
            disabled={claiming || full || state.status !== 'ready'}
            onClick={() => void activate()}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-gold px-4 text-[13px] font-extrabold text-obsidian transition hover:brightness-110 disabled:cursor-default disabled:border disabled:border-gold/40 disabled:bg-transparent disabled:text-gold-text/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            {claiming && <Loader2 size={15} className="animate-spin" />}
            {full ? 'All spots are taken' : account.status === 'signed_out' ? 'Sign in to activate' : 'Activate Founder status'}
          </button>
        )}
        {hasDiscord() && (
          <button
            type="button"
            onClick={() => void openDiscord()}
            className="flex h-9 items-center justify-center gap-2 rounded-xl border border-[#5865F2]/50 text-[12.5px] font-semibold text-[#C7D2FE] transition hover:bg-[#5865F2]/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5865F2]"
          >
            <DiscordIcon size={15} />
            Founder role on Discord
          </button>
        )}
        {msg && <p role="alert" className="text-[11.5px] text-status-warning-text">{msg}</p>}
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
          <p className="text-[12px] text-ink-muted">The community of RiftSense players</p>
        </div>
      </div>
      <ul className="flex flex-col gap-1.5 text-[12.5px] text-ink-body">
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
          'mt-auto flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-[13px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5865F2]',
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
