import { Crown, Gem } from 'lucide-react';
import type { Tier } from '../../coach/api';
import { openPaywall } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { cx } from '../../lib/cx';

const GEMS: Record<Tier, number> = { free: 0, basic: 1, standard: 2, premium: 3 };

const SHORTCUTS: [keys: string[], label: string][] = [
  [['F9'], 'Move the overlay'],
  [['Alt', 'Shift', 'O'], 'Hide or show'],
];

/** Tall status card: the active package (from the RiftSense account), the two overlay shortcuts, manage. */
export default function PackageCard() {
  const account = useAccount();
  const ready = account.status === 'ready';
  const tier: Tier = ready ? account.tier : 'free';
  const elite = tier === 'premium';
  const name = ready ? (elite ? 'PRO / ELITE' : account.badge) : account.status === 'loading' ? '…' : 'Free';
  const note = !ready
    ? account.status === 'signed_out'
      ? 'Sign in to see your package.'
      : account.status === 'loading'
        ? 'Loading your package…'
        : 'Your package can’t be checked right now.'
    : elite
      ? 'Everything in RiftSense is unlocked.'
      : tier === 'free'
        ? 'Unlock the Coach and voice help with a package.'
        : 'Your package is active.';

  return (
    <section
      aria-label="Your package"
      className={cx('flex flex-col rounded-[22px] border bg-obsidian-card p-5', elite ? 'border-gold/50 bg-gradient-to-b from-gold/[0.14] to-transparent' : 'border-line')}
    >
      <div className="flex items-start justify-between">
        <span className={cx('flex h-11 w-11 items-center justify-center rounded-[14px]', elite ? 'bg-gold text-obsidian' : 'bg-obsidian-raised text-ink-muted')}>
          <Crown size={21} />
        </span>
        <span aria-hidden className="flex gap-1 pt-1">
          {[1, 2, 3].map((n) => (
            <Gem key={n} size={17} className={n <= GEMS[tier] ? (elite ? 'text-gold' : 'text-brand-primary') : 'text-ink-muted/25'} />
          ))}
        </span>
      </div>
      <p className="mt-4 text-[13px] text-ink-muted">Your package</p>
      <p data-no-i18n className={cx('font-display text-[24px] font-extrabold leading-tight', elite ? 'text-gold-text' : 'text-ink')}>
        {name}
      </p>
      {/* VIP / Admin keep their own name next to the package */}
      {ready && elite && account.badge !== 'Premium' && (
        <p data-no-i18n className="text-[13px] font-semibold text-gold-text/80">
          {account.badge}
        </p>
      )}
      <p className="mt-1 text-[13px] leading-snug text-ink-body">{note}</p>
      {ready && account.founder && (
        <span data-no-i18n className="mt-2 inline-flex w-fit items-center gap-1 rounded-full border border-gold/60 bg-gold/15 px-2.5 py-0.5 text-[12px] font-extrabold text-gold-text">
          <Crown size={12} /> FOUNDER #{account.founder}
        </span>
      )}

      <dl className="my-4 flex flex-col gap-2.5 border-t border-line pt-4">
        {SHORTCUTS.map(([keys, label]) => (
          <div key={label} className="flex items-center justify-between gap-2">
            <dt className="text-[13px] text-ink-body">{label}</dt>
            <dd data-no-i18n className="flex gap-1">
              {keys.map((k) => (
                <kbd key={k} className="rounded-md border border-line bg-obsidian-raised px-1.5 py-0.5 text-[12px] font-semibold text-ink">
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>

      <button
        type="button"
        onClick={() => void openPaywall('settings')}
        className={cx(
          'mt-auto rounded-xl px-4 py-2.5 text-[14px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
          elite ? 'bg-gold text-obsidian hover:brightness-110 focus-visible:outline-gold' : 'border border-brand-primary/50 text-brand-primary hover:bg-brand-primary/10 focus-visible:outline-brand-primary',
        )}
      >
        {account.status === 'signed_out' ? 'Sign in' : 'Manage package'}
      </button>
    </section>
  );
}
