import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Database, Shield } from 'lucide-react';
import { cx } from '../lib/cx';
import { AGENT_BY_ID, ROLE_HUE } from './catalog/agents';
import { MAP_BY_ID, RANK_COLOR, WEAPON_BY_ID } from './catalog/world';
import { useValAssets } from './assets';
import type { DataSource, RankTier, ValRole } from './types';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function Panel({ title, aside, children, className, pad = true }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('rounded-2xl border border-line bg-obsidian-card/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur', pad && 'p-5', className)}>
      {(title || aside) && (
        <header className={cx('mb-4 flex flex-wrap items-center gap-3', !pad && 'px-5 pt-5')}>
          {title && <h2 className="font-display text-[15px] font-bold text-ink">{title}</h2>}
          {aside && <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function AgentAvatar({ id, size = 36, ring = false, className }: { id: string; size?: number; ring?: boolean; className?: string }) {
  const assets = useValAssets();
  const [broken, setBroken] = useState(false);
  const agent = AGENT_BY_ID[id];
  const src = assets.agents[norm(agent?.name ?? id)]?.icon;
  const hue = agent?.hue ?? '#10B981';
  return (
    <span
      className={cx('relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-obsidian-raised', className)}
      style={{ width: size, height: size, borderColor: ring ? hue : 'rgba(148,178,200,0.14)', boxShadow: ring ? `0 0 14px ${hue}55` : undefined }}
      data-no-i18n
    >
      {src && !broken ? (
        <img src={src} alt="" draggable={false} onError={() => setBroken(true)} className="h-full w-full object-cover" />
      ) : (
        <span className="font-display font-extrabold" style={{ color: hue, fontSize: size * 0.42 }}>
          {(agent?.name ?? id).slice(0, 1)}
        </span>
      )}
    </span>
  );
}

export function AbilityIcon({ agentId, slot, size = 34 }: { agentId: string; slot: 'Q' | 'E' | 'C' | 'X'; size?: number }) {
  const assets = useValAssets();
  const [broken, setBroken] = useState(false);
  const src = assets.agents[norm(AGENT_BY_ID[agentId]?.name ?? agentId)]?.abilities[slot];
  return (
    <span className="relative flex shrink-0 items-center justify-center rounded-lg border border-line bg-obsidian" style={{ width: size, height: size }}>
      {src && !broken ? <img src={src} alt="" draggable={false} onError={() => setBroken(true)} className="h-[70%] w-[70%] object-contain" /> : <Shield size={size * 0.5} className="text-brand-accent" />}
      <kbd className="absolute -bottom-1.5 -right-1.5 rounded-md border border-brand-primary/50 bg-obsidian px-1 text-[9.5px] font-extrabold text-brand-primary">{slot}</kbd>
    </span>
  );
}

export function MapArt({ id, className, variant = 'splash' }: { id: string; className?: string; variant?: 'splash' | 'list' }) {
  const assets = useValAssets();
  const [broken, setBroken] = useState(false);
  const art = assets.maps[norm(MAP_BY_ID[id]?.name ?? id)];
  const src = variant === 'list' ? art?.list : art?.splash;
  return src && !broken ? (
    <img src={src} alt="" draggable={false} onError={() => setBroken(true)} className={cx('object-cover', className)} />
  ) : (
    <span className={cx('block bg-[radial-gradient(circle_at_30%_20%,rgba(16,185,129,0.35),transparent_60%),linear-gradient(135deg,#161D2E,#0B0F19)]', className)} />
  );
}

export function MapThumb({ id, size = 34 }: { id: string; size?: number }) {
  return (
    <span className="relative shrink-0 overflow-hidden rounded-lg border border-line" style={{ width: size * 1.35, height: size }}>
      <MapArt id={id} variant="list" className="absolute inset-0 h-full w-full" />
    </span>
  );
}

export function WeaponArt({ id, className }: { id: string; className?: string }) {
  const assets = useValAssets();
  const [broken, setBroken] = useState(false);
  const src = assets.weapons[norm(WEAPON_BY_ID[id]?.name ?? id)]?.icon;
  return src && !broken ? (
    <img src={src} alt="" draggable={false} onError={() => setBroken(true)} className={cx('object-contain opacity-90 [filter:drop-shadow(0_2px_4px_rgba(0,0,0,0.6))]', className)} />
  ) : (
    <span className={cx('flex items-center text-[10px] font-bold uppercase tracking-wider text-ink-muted', className)}>{WEAPON_BY_ID[id]?.class ?? ''}</span>
  );
}

export function RoleBadge({ role }: { role: ValRole }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-bold" style={{ borderColor: `${ROLE_HUE[role]}55`, color: ROLE_HUE[role], background: `${ROLE_HUE[role]}14` }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: ROLE_HUE[role] }} />
      {role}
    </span>
  );
}

export function TierBadge({ tier }: { tier: 'S' | 'A' | 'B' | 'C' | 'D' }) {
  const style: Record<string, string> = {
    S: 'border-brand-gold/70 bg-brand-gold/15 text-brand-gold-text',
    A: 'border-brand-primary/60 bg-brand-primary/15 text-brand-primary-hover',
    B: 'border-brand-accent/40 bg-brand-accent/10 text-brand-soft',
    C: 'border-line bg-white/[0.04] text-ink-body',
    D: 'border-line bg-white/[0.02] text-ink-muted',
  };
  return <span className={cx('inline-flex h-6 w-6 items-center justify-center rounded-md border text-[11.5px] font-extrabold', style[tier])}>{tier}</span>;
}

export function RankBadge({ tier, division, size = 'md' }: { tier: RankTier; division?: 1 | 2 | 3 | null; size?: 'md' | 'lg' }) {
  const c = RANK_COLOR[tier];
  return (
    <span
      className={cx('inline-flex items-center gap-1.5 rounded-full border font-extrabold', size === 'lg' ? 'px-3 py-1 text-[13px]' : 'px-2 py-0.5 text-[11px]')}
      style={{ borderColor: `${c}80`, color: c, background: `${c}18` }}
      data-no-i18n
    >
      <svg viewBox="0 0 12 12" className={size === 'lg' ? 'h-3.5 w-3.5' : 'h-3 w-3'} aria-hidden>
        <path d="M6 0.5 11 3.5V8.5L6 11.5 1 8.5V3.5Z" fill={c} opacity="0.85" />
      </svg>
      {tier}
      {division ? ` ${division}` : ''}
    </span>
  );
}

/** Pill row like a segmented control (queue modes, sides). */
export function Segmented<T extends string>({ value, options, onChange, className }: { value: T; options: { id: T; label: ReactNode }[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cx('flex flex-wrap gap-1 rounded-xl border border-line bg-obsidian-bar p-1', className)}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cx(
            'rounded-lg px-3.5 py-1.5 text-[12px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
            value === o.id ? 'bg-brand-primary text-obsidian shadow-glow-accent' : 'text-ink-muted hover:bg-obsidian-raised hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Picker<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <label className="flex items-center gap-2 rounded-xl border border-line bg-obsidian-bar py-1 pl-3 pr-1.5 text-[12px] text-ink-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="cursor-pointer rounded-lg border-0 bg-obsidian-raised py-1 pl-2 pr-1 text-[12px] font-semibold text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand-primary"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id} className="bg-obsidian-card">
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SourceChip({ source }: { source: DataSource }) {
  return source === 'riot' ? (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-primary/50 bg-brand-primary/10 px-2.5 py-1 text-[11px] font-semibold text-brand-primary-hover">
      <span className="h-1.5 w-1.5 rounded-full bg-brand-primary shadow-[0_0_8px_#10B981]" /> VALORANT API
    </span>
  ) : (
    <span title="Built-in preview data until the VALORANT API is connected" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white/[0.04] px-2.5 py-1 text-[11px] font-semibold text-ink-muted">
      <Database size={12} /> Preview data
    </span>
  );
}

export function StatTile({ label, value, hint, accent }: { label: string; value: ReactNode; hint?: ReactNode; accent?: 'gold' | 'primary' }) {
  return (
    <div className="rounded-xl border border-line bg-obsidian-raised/70 px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">{label}</p>
      <p className={cx('mt-1 font-display text-[22px] font-bold leading-none', accent === 'gold' ? 'text-brand-gold-text' : accent === 'primary' ? 'text-brand-primary-hover' : 'text-ink')} data-no-i18n>
        {value}
      </p>
      {hint && <p className="mt-1 text-[11px] text-ink-muted">{hint}</p>}
    </div>
  );
}

export interface Column<R> {
  id: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  width?: string;
  sort?: (r: R) => number | string;
  render: (r: R, index: number) => ReactNode;
}

/** Sortable table: the sorted column is lit like the reference layout. */
export function DataTable<R>({ rows, columns, initialSort, rowKey, onRow, empty = 'Nothing here yet.' }: { rows: R[]; columns: Column<R>[]; initialSort?: { id: string; dir: 'asc' | 'desc' }; rowKey: (r: R) => string; onRow?: (r: R) => void; empty?: string }) {
  const [sort, setSort] = useState(initialSort ?? null);
  const col = columns.find((c) => c.id === sort?.id);
  const sorted = col?.sort
    ? [...rows].sort((a, b) => {
        const x = col.sort!(a);
        const y = col.sort!(b);
        const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return sort!.dir === 'asc' ? d : -d;
      })
    : rows;
  const align = (c: Column<R>) => (c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left');
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-separate border-spacing-0 text-[12.5px]">
        <thead>
          <tr>
            {columns.map((c) => {
              const on = sort?.id === c.id;
              return (
                <th key={c.id} scope="col" style={{ width: c.width }} className={cx('border-b border-line px-3 pb-3 pt-1 font-semibold text-ink-muted', align(c), on && 'bg-white/[0.03] text-ink')}>
                  {c.sort ? (
                    <button
                      type="button"
                      onClick={() => setSort((s) => (s?.id === c.id ? { id: c.id, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { id: c.id, dir: 'desc' }))}
                      className="inline-flex items-center gap-1 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
                    >
                      {c.label}
                      {on && (sort!.dir === 'desc' ? <ArrowDown size={12} className="text-brand-primary" /> : <ArrowUp size={12} className="text-brand-primary" />)}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-10 text-center text-ink-muted">
                {empty}
              </td>
            </tr>
          )}
          {sorted.map((r, i) => (
            <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={cx('group transition', onRow && 'cursor-pointer', i % 2 === 1 && 'bg-white/[0.015]', 'hover:bg-brand-primary/[0.06]')}>
              {columns.map((c) => (
                <td key={c.id} className={cx('border-b border-white/[0.04] px-3 py-2.5 text-ink-body', align(c), sort?.id === c.id && 'bg-white/[0.035] font-semibold text-ink')}>
                  {c.render(r, i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Thin horizontal bar (0..100). */
export function Meter({ value, max = 100, tone = 'primary' }: { value: number; max?: number; tone?: 'primary' | 'gold' | 'danger' | 'muted' }) {
  const c = tone === 'gold' ? 'bg-brand-gold' : tone === 'danger' ? 'bg-status-danger-text' : tone === 'muted' ? 'bg-ink-muted' : 'bg-brand-primary';
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
      <span className={cx('block h-full rounded-full', c)} style={{ width: `${Math.max(2, Math.min(100, (value / max) * 100))}%` }} />
    </span>
  );
}

export const pct = (v: number) => `${v.toFixed(1)}%`;
export const winTone = (wr: number) => (wr >= 52 ? 'text-brand-primary-hover' : wr <= 48 ? 'text-status-danger-text' : 'text-ink-body');
