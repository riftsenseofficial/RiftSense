import { Coins, Swords } from 'lucide-react';
import type { TftAdvice } from '../../hooks/useTftAdvice';
import type { TftState } from '../../overlay/tftState';
import { cx } from '../../lib/cx';

const TONE = {
  info: 'text-ink', good: 'text-status-success-text', warn: 'text-status-warning-text', critical: 'text-status-danger-text',
} as const;

/** Economy & Leveling Advisor + manual next-opponent note. */
export default function EconomyCard({ advice, state }: { advice: TftAdvice; state: TftState }) {
  const e = advice.economy;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-brand-soft">
        <span className="flex items-center gap-1.5"><Coins size={12} /> Economy &amp; leveling</span>
        <span className="num normal-case text-ink-muted">{state.gold}g · {state.hp} HP · Lvl {state.level}</span>
      </div>
      <p className={cx('text-[13px] font-bold leading-snug', TONE[e.severity], e.severity === 'critical' && 'animate-pulse')}>{e.headline}</p>
      <p className="mt-1 text-[11.5px] leading-snug text-ink-muted">{e.detail}</p>
      <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-white/5 px-2.5 py-1.5 text-[11.5px]">
        <Swords size={12} className="shrink-0 text-brand-accent" />
        <span className="min-w-0 flex-1 truncate text-ink-body">
          Next: <span className="font-semibold">{state.opponent.name}</span> · {state.opponent.note}
        </span>
        <span className="num text-ink-muted">{state.opponent.hp} HP</span>
      </div>
    </div>
  );
}
