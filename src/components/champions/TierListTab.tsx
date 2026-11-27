import { useMemo, useState } from 'react';
import { Link2, Loader2, Settings2 } from 'lucide-react';
import DdIcon from '../DdIcon';
import ChampionDetail from './ChampionDetail';
import { RoleChips, TierPill } from './ui';
import { ROLE_ORDER, ROLE_UI, weakAgainst } from '../../engine/championGuide';
import type { Role } from '../../engine/types';
import { useDDragon } from '../../hooks/useDDragon';
import { useMetaStats } from '../../hooks/useMetaStats';
import { RANKS, TIERS, getFeedUrl, setFeedUrl, type MetaEntry, type Tier } from '../../services/metaStats';
import { cx } from '../../lib/cx';

type SortKey = 'tier' | 'winRate' | 'pickRate' | 'banRate';
const TIER_RANK: Record<Tier, number> = { 'S+': 0, S: 1, A: 2, B: 3 };

function Th({ label, k, sort, onSort, className }: { label: string; k: SortKey; sort: SortKey; onSort: (k: SortKey) => void; className?: string }) {
  return (
    <button type="button" onClick={() => onSort(k)} className={cx('text-right text-[11px] font-semibold uppercase tracking-wide transition hover:text-ink', sort === k ? 'text-brand-soft' : 'text-ink-muted', className)}>
      {label}
      {sort === k ? ' ↓' : ''}
    </button>
  );
}

/** Blitz-style tier list: role + rank filters, S+/S/A/B badges, WR / PR / BR and counter icons. */
export default function TierListTab() {
  const dd = useDDragon();
  const [role, setRole] = useState<Role | null>(null);
  const [rank, setRank] = useState('EMERALD_PLUS');
  const [sort, setSort] = useState<SortKey>('tier');
  const [open, setOpen] = useState<{ slug: string; role: Role } | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [feedDraft, setFeedDraft] = useState(getFeedUrl);
  const { data, loading, reload } = useMetaStats(rank);

  const rows = useMemo(() => {
    const known = data.entries.filter((e) => dd.championBySlug(e.slug) && (role === null || e.role === role));
    const byTier = (a: MetaEntry, b: MetaEntry) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || b.winRate - a.winRate;
    return known.sort(sort === 'tier' ? byTier : (a, b) => b[sort] - a[sort] || byTier(a, b));
    // championBySlug closes over the dataset: re-run when Data Dragon (re)loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, role, sort, dd.ready, dd.version]);

  if (open) {
    return (
      <ChampionDetail
        slug={open.slug}
        role={open.role}
        meta={data.entries}
        metaLabel={data.source === 'sample' ? 'Sample data' : data.label}
        onBack={() => setOpen(null)}
        onOpenChampion={(slug) => setOpen({ slug, role: open.role })}
      />
    );
  }

  const tierCounts = TIERS.map((t) => [t, rows.filter((r) => r.tier === t).length] as const);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <RoleChips value={role} onChange={setRole} />
        <label className="flex items-center gap-2 text-[12px] text-ink-muted">
          Rank
          <select
            aria-label="Rank filter"
            value={rank}
            onChange={(e) => setRank(e.target.value)}
            className="h-8 rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink"
          >
            {RANKS.map((r) => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1.5">
          {tierCounts.map(([t, n]) => (
            <span key={t} className="flex items-center gap-1 text-[11px] text-ink-muted">
              <TierPill tier={t} /> {n}
            </span>
          ))}
        </div>
        <span
          className={cx(
            'pill ml-auto border',
            data.source === 'sample' ? 'border-status-warning/40 bg-status-warning/10 text-status-warning-text' : 'border-status-success/40 bg-status-success/10 text-status-success-text',
          )}
        >
          {loading && <Loader2 size={11} className="animate-spin" />}
          {data.label}
          {data.patch ? ` · ${data.patch}` : ''}
        </span>
        <button
          type="button"
          onClick={() => setShowSource((s) => !s)}
          aria-expanded={showSource}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[12px] font-semibold text-ink-muted transition hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
        >
          <Settings2 size={13} /> Data source
        </button>
      </div>

      {data.warning && <p role="alert" className="rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-xs text-status-warning-text">{data.warning}</p>}

      {showSource && (
        <form
          className="flex flex-col gap-2 rounded-xl border border-line bg-obsidian-card p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setFeedUrl(feedDraft.trim());
            reload();
          }}
        >
          <p className="text-[12.5px] text-ink-body">
            Riot doesn't publish win, pick or ban rates, so this tab shows a clearly-labelled <b>sample dataset</b> until you point it at a stats feed (JSON, schema documented in <code className="rounded bg-obsidian px-1">services/metaStats.ts</code>).
          </p>
          <div className="flex gap-2">
            <span className="flex h-9 flex-1 items-center gap-2 rounded-lg border border-line bg-obsidian px-3">
              <Link2 size={14} className="text-ink-muted" />
              <input
                value={feedDraft}
                onChange={(e) => setFeedDraft(e.target.value)}
                aria-label="Meta feed URL"
                placeholder="https://example.com/riftsense-meta.json (empty = sample data)"
                className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-ink-muted"
              />
            </span>
            <button type="submit" className="h-9 rounded-lg bg-brand-primary px-4 text-[13px] font-semibold text-white hover:brightness-110">
              Apply
            </button>
          </div>
        </form>
      )}

      {!dd.ready ? (
        <div className="rounded-xl border border-line bg-obsidian-card p-6 text-sm text-ink-muted">Loading champion data…</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-obsidian-card">
          <div className="grid grid-cols-[40px_minmax(180px,2fr)_70px_64px_84px_84px_84px_minmax(120px,1fr)] items-center gap-3 border-b border-line px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            <span>#</span>
            <span>Champion</span>
            <button type="button" onClick={() => setSort('tier')} className={cx('text-left transition hover:text-ink', sort === 'tier' && 'text-brand-soft')}>Tier</button>
            <span>Role</span>
            <Th label="Win rate" k="winRate" sort={sort} onSort={setSort} />
            <Th label="Pick rate" k="pickRate" sort={sort} onSort={setSort} />
            <Th label="Ban rate" k="banRate" sort={sort} onSort={setSort} />
            <span>Counters</span>
          </div>
          <ul>
            {rows.map((r, i) => {
              const c = dd.championBySlug(r.slug)!;
              const counters = weakAgainst(r.slug)
                .map((s) => dd.championBySlug(s))
                .filter((x): x is NonNullable<typeof x> => Boolean(x))
                .slice(0, 3);
              return (
                <li key={`${r.slug}-${r.role}`}>
                  <button
                    type="button"
                    onClick={() => setOpen({ slug: r.slug, role: r.role })}
                    className="grid w-full grid-cols-[40px_minmax(180px,2fr)_70px_64px_84px_84px_84px_minmax(120px,1fr)] items-center gap-3 border-b border-line/50 px-4 py-2 text-left transition hover:bg-brand-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-accent"
                  >
                    <span className="num text-[12px] text-ink-muted">{i + 1}</span>
                    <span className="flex min-w-0 items-center gap-3">
                      <DdIcon src={c.iconUrl} alt={c.name} size={38} />
                      <span className="truncate text-[13.5px] font-semibold">{c.name}</span>
                    </span>
                    <TierPill tier={r.tier} />
                    <span className="text-[12px] text-ink-body">{ROLE_UI[r.role]}</span>
                    <span className={cx('num text-right text-[13px] font-semibold', r.winRate >= 51 ? 'text-status-success-text' : r.winRate < 49 ? 'text-status-danger-text' : 'text-ink')}>{r.winRate.toFixed(1)}%</span>
                    <span className="num text-right text-[13px] text-ink-body">{r.pickRate.toFixed(1)}%</span>
                    <span className="num text-right text-[13px] text-ink-body">{r.banRate.toFixed(1)}%</span>
                    <span className="flex gap-1.5" aria-label="Champions that counter this one">
                      {counters.length === 0 ? <span className="text-[11px] text-ink-muted">-</span> : counters.map((x) => <DdIcon key={x.id} src={x.iconUrl} alt={`Counter: ${x.name}`} size={26} />)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length === 0 && <p className="p-6 text-sm text-ink-muted">No champions for this filter.</p>}
        </div>
      )}
      <p className="text-[11px] text-ink-muted">
        Roles: {ROLE_ORDER.map((r) => ROLE_UI[r]).join(' · ')}. Tiers are relative inside each role and rank. Counter icons come from hand-curated matchups.
      </p>
    </div>
  );
}
