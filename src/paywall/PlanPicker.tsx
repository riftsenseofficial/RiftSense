import { Fragment, useState, type CSSProperties } from 'react';
import { Check, ChevronDown, Crown, Flame, Loader2, Lock, Minus, Sparkles } from 'lucide-react';
import type { Plan } from '../coach/api';
import { cx } from '../lib/cx';
import { COMPARE_SECTIONS, PLAN_COPY, PLAN_ORDER, splitPrice, type PlanCopy } from './plans';
import { FeatureShowcase, PlanIllustration, SoonBadge } from './Previews';

interface Props {
  plans: Plan[];
  /** Active paid tier, or null. */
  active: string | null;
  busy: string | null;
  onBuy: (tier: Plan['tier']) => void;
}

function Price({ label, premium }: { label: string; premium: boolean }) {
  const p = splitPrice(label);
  if (!p) return <p className="num text-[26px] font-extrabold text-ink">{label}</p>;
  return (
    <p className="flex items-baseline gap-1.5">
      <span className={cx('num text-[44px] font-extrabold leading-none tracking-tight', premium ? 'bg-gradient-to-r from-brand-soft to-brand-accent bg-clip-text text-transparent' : 'text-ink')}>{p.amount}</span>
      <span className="num text-[22px] font-bold text-ink-body">{p.currency}</span>
      {p.period && <span className="ml-1 text-[14px] font-medium text-ink-muted">{p.period}</span>}
    </p>
  );
}

function FeatureList({ copy }: { copy: PlanCopy }) {
  return (
    <ul className="flex flex-col gap-2">
      {copy.features.map((f) => (
        <li key={f.title} className="flex gap-2.5">
          <span
            className={cx(
              'mt-[3px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full',
              f.highlight ? 'bg-brand-accent/20 text-brand-accent' : f.soon ? 'bg-obsidian-slate text-ink-muted' : 'bg-status-success/15 text-status-success-text',
            )}
          >
            <Check size={12} strokeWidth={3} />
          </span>
          <div className="min-w-0 flex-1">
            <p className={cx('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[15px] leading-snug', f.inherit ? 'text-ink-muted' : f.highlight ? 'font-semibold text-ink' : 'font-medium text-ink-body')}>
              {f.title}
              {f.soon && <SoonBadge />}
            </p>
            {f.detail && <p className="mt-0.5 text-[13px] leading-snug text-ink-muted">{f.detail}</p>}
            {f.items && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {f.items.map((it) => (
                  <span
                    key={it.text}
                    className={cx(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[13px]',
                      it.soon ? 'border-line bg-obsidian/60 text-ink-muted' : 'border-brand-accent/30 bg-brand-primary/10 text-ink-body',
                    )}
                  >
                    {it.text}
                    {it.soon && <SoonBadge />}
                  </span>
                ))}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

const BTN = 'pw-btn flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-bold disabled:cursor-not-allowed disabled:opacity-55';

export default function PlanPicker({ plans, active, busy, onBuy }: Props) {
  const [open, setOpen] = useState(false);
  const byTier = new Map(plans.map((p) => [p.tier, p]));

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-5">
        {PLAN_ORDER.map((tier, i) => {
          const copy = PLAN_COPY[tier];
          const plan = byTier.get(tier);
          const premium = tier === 'premium';
          const current = active === tier;
          const available = plan?.available ?? false;
          return (
            <div
              key={tier}
              className={cx(
                'pw-card pw-enter flex flex-col gap-3 px-5 py-[18px]',
                premium && 'pw-card--premium',
                copy.badge && !premium && 'pw-card--popular',
                current && 'pw-card--current',
              )}
              style={{ '--pw-delay': `${80 + i * 90}ms` } as CSSProperties}
            >
              {copy.ribbon && (
                <span className="pw-ribbon absolute -top-3 right-5 flex items-center gap-1 rounded-full px-3 py-1 text-[12.5px] font-extrabold uppercase tracking-wide text-obsidian">
                  <Crown size={12} /> {copy.ribbon}
                </span>
              )}
              {copy.badge && (
                <span className="absolute -top-3 right-5 flex items-center gap-1 rounded-full border border-brand-accent/50 bg-obsidian-card px-3 py-1 text-[12.5px] font-extrabold uppercase tracking-wide text-brand-soft">
                  <Flame size={12} className="text-status-warning-text" /> {copy.badge}
                </span>
              )}

              <div>
                <div className="flex items-center gap-2">
                  {premium && <Sparkles size={18} className="text-brand-accent" />}
                  <h3 className="font-display text-[24px] font-extrabold tracking-tight text-ink">{copy.name}</h3>
                  {current && <span className="ml-auto rounded-full border border-status-success/50 bg-status-success/10 px-2.5 py-0.5 text-[12.5px] font-bold text-status-success-text">Aktivan</span>}
                </div>
                <p className={cx('mt-0.5 text-[14px] font-semibold', premium ? 'text-brand-accent' : 'text-brand-soft')}>{copy.tagline}</p>
                <p className="mt-1 text-[13px] leading-snug text-ink-muted">{copy.audience}</p>
              </div>

              <Price label={plan?.price_label || copy.fallbackPrice} premium={premium} />

              <PlanIllustration tier={tier} />

              <FeatureList copy={copy} />

              <button
                type="button"
                className={cx(
                  BTN,
                  'mt-auto',
                  current
                    ? 'border border-status-success/40 bg-status-success/10 text-status-success-text'
                    : premium
                      ? 'pw-btn--premium text-obsidian'
                      : 'border border-brand-accent/35 bg-brand-primary/25 text-white hover:bg-brand-primary',
                )}
                disabled={!available || busy !== null || current}
                onClick={() => onBuy(tier)}
              >
                {busy === tier ? <Loader2 size={16} className="animate-spin" /> : !available && !current ? <Lock size={15} /> : null}
                {current ? 'Tvoj paket' : available ? 'Izaberi' : 'Uskoro'}
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="pw-btn mx-auto flex items-center gap-2 rounded-full border border-line px-5 py-2 text-[14px] font-semibold text-brand-soft hover:border-line-strong hover:text-ink"
      >
        Pogledaj detaljno poređenje i prikaz svih mogućnosti
        <ChevronDown size={16} className="pw-chevron" data-open={open} />
      </button>

      <div className="pw-accordion" data-open={open} aria-hidden={!open}>
        <div>
          <div className="flex flex-col gap-5 pb-2 pt-1">
            <FeatureShowcase />
            <CompareTable />
          </div>
        </div>
      </div>
    </div>
  );
}

function CompareTable() {
  return (
    <div className="overflow-hidden rounded-2xl border border-line">
      <table className="w-full border-collapse text-[14px]">
        <thead>
          <tr className="bg-obsidian-bar text-left">
            <th className="px-4 py-3 text-[13px] font-semibold uppercase tracking-wide text-ink-muted">Mogućnost</th>
            {PLAN_ORDER.map((t) => (
              <th key={t} className={cx('w-[150px] px-4 py-3 text-center font-display text-[16px] font-extrabold', t === 'premium' ? 'text-brand-accent' : 'text-ink')}>
                {PLAN_COPY[t].name}
                <span className="block text-[12.5px] font-semibold text-ink-muted">{PLAN_COPY[t].tagline}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COMPARE_SECTIONS.map((s) => (
            <Fragment key={s.title}>
              <tr className="border-t border-line bg-obsidian-raised">
                <td colSpan={4} className="px-4 py-2 text-[13px] font-extrabold uppercase tracking-[0.08em] text-brand-soft">{s.title}</td>
              </tr>
              {s.rows.map((r) => (
                <tr key={r.label} className={cx('border-t border-line', r.highlight ? 'bg-brand-accent/10' : 'bg-obsidian-card')}>
                  <td className="px-4 py-2.5">
                    <p className={cx('flex flex-wrap items-center gap-1.5', r.highlight ? 'font-semibold text-ink' : 'font-medium text-ink-body')}>
                      {r.label}
                      {r.soon && <SoonBadge />}
                    </p>
                    <p className="mt-0.5 text-[13.5px] leading-snug text-ink-muted">{r.hint}</p>
                  </td>
                  {PLAN_ORDER.map((t) => (
                    <td key={t} className="px-4 py-2.5 text-center">
                      {r.tiers.includes(t) ? (
                        <Check size={18} strokeWidth={3} className={cx('inline', r.soon ? 'text-ink-muted' : r.highlight || t === 'premium' ? 'text-brand-accent' : 'text-status-success-text')} />
                      ) : (
                        <Minus size={16} className="inline text-ink-muted/50" />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
