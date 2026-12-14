import type { Role } from '../../engine/types';
import { ROLE_ORDER, ROLE_UI } from '../../engine/championGuide';
import type { Tier } from '../../services/metaApi';
import { cx } from '../../lib/cx';

const TIER_STYLE: Record<Tier, string> = {
  'S+': 'border-[#D4AF37]/60 bg-[#D4AF37]/20 text-[#E8CC6A] shadow-[0_0_12px_rgba(212,175,55,0.35)]',
  S: 'border-status-success/50 bg-status-success/15 text-status-success-text',
  A: 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#7DD3FC]',
  B: 'border-line bg-white/5 text-ink-body',
  C: 'border-line bg-white/5 text-ink-muted',
  D: 'border-status-danger/30 bg-status-danger/10 text-status-danger-text',
};

export const TierPill = ({ tier, size = 'md' }: { tier: Tier; size?: 'md' | 'lg' }) => (
  <span
    className={cx(
      'inline-flex shrink-0 items-center justify-center rounded-lg border font-display font-extrabold',
      size === 'lg' ? 'h-10 min-w-10 px-2 text-[18px]' : 'h-7 min-w-9 px-1.5 text-[13px]',
      TIER_STYLE[tier],
    )}
    aria-label={`Tier ${tier}`}
  >
    {tier}
  </span>
);

/** All / Top / Jungle / Mid / ADC / Support filter. `value = null` means All. */
export function RoleChips({ value, onChange, available }: { value: Role | null; onChange: (r: Role | null) => void; available?: Role[] }) {
  const roles = available ?? ROLE_ORDER;
  const chip = (active: boolean) =>
    cx(
      'rounded-md px-3 py-1 text-[12px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
      active ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink',
    );
  return (
    <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="Role filter">
      <button type="button" aria-pressed={value === null} onClick={() => onChange(null)} className={chip(value === null)}>
        All
      </button>
      {ROLE_ORDER.filter((r) => roles.includes(r)).map((r) => (
        <button key={r} type="button" aria-pressed={value === r} onClick={() => onChange(r)} className={chip(value === r)}>
          {ROLE_UI[r]}
        </button>
      ))}
    </div>
  );
}

export const SectionTitle = ({ children, hint }: { children: string; hint?: string }) => (
  <div className="mb-3 flex items-baseline justify-between gap-3">
    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{children}</h3>
    {hint && <span className="text-[11px] text-ink-muted">{hint}</span>}
  </div>
);
