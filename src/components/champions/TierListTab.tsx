import { useEffect, useMemo, useState } from 'react';
import { Loader2, RotateCw } from 'lucide-react';
import DdIcon from '../DdIcon';
import ChampionDetail from './ChampionDetail';
import { RoleChips, TierPill } from './ui';
import { ROLE_UI, weakAgainst } from '../../engine/championGuide';
import type { Role } from '../../engine/types';
import { useDDragon } from '../../hooks/useDDragon';
import { META_MODES, TIERS, tierRows, useTierList, type MetaMode, type MetaRow, type Tier } from '../../services/metaApi';
import { cx } from '../../lib/cx';

type SortKey = 'tier' | 'winRate' | 'pickRate' | 'banRate' | 'games';
const TIER_RANK: Record<Tier, number> = { 'S+': 0, S: 1, A: 2, B: 3, C: 4, D: 5 };
const MODE_KEY = 'riftsense:tier-mode';

function Th({ label, k, sort, onSort, className }: { label: string; k: SortKey; sort: SortKey; onSort: (k: SortKey) => void; className?: string }) {
  return (
    <button type="button" onClick={() => onSort(k)} className={cx('text-right text-[11px] font-semibold uppercase tracking-wide transition hover:text-ink', sort === k ? 'text-brand-soft' : 'text-ink-muted', className)}>
      {label}
      {sort === k ? ' ↓' : ''}
    </button>
  );
}

function savedMode(): MetaMode {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return META_MODES.some((x) => x.id === m) ? (m as MetaMode) : 'ranked';
  } catch {
    return 'ranked';
  }
}

/**
 * Tier list from real Riot Match-V5 games of Challenger + Grandmaster players (RiftSense backend):
 * S+ / S / A / B / C / D per role (Ranked) or per mode (ARAM, ARAM Mayhem, URF, Arena).
 * No numbers are invented: without the backend, or before enough games are sampled, it says so.
 */
export default function TierListTab() {
  const dd = useDDragon();
  const [mode, setModeState] = useState<MetaMode>(savedMode);
  const [role, setRole] = useState<Role | null>(null);
  const [sort, setSort] = useState<SortKey>('tier');
  const [open, setOpen] = useState<{ slug: string; role: Role } | null>(null);
  const tl = useTierList(mode);
  const ranked = mode === 'ranked';
  const waiting = tl.status === 'loading' || tl.status === 'idle';
  // First load can wait on the RiftSense server waking up (Render free plan sleeps when idle).
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = window.setTimeout(() => setSlow(true), 6000);
    return () => window.clearTimeout(t);
  }, [waiting, mode]);

  const setMode = (m: MetaMode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* ignore */
    }
  };

  const all = useMemo(() => tierRows(tl.data), [tl.data]);
  const rows = useMemo(() => {
    const known = all.filter((e) => dd.championBySlug(e.slug) && (!ranked || role === null || e.role === role));
    const byTier = (a: MetaRow, b: MetaRow) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || b.winRate - a.winRate;
    return known.sort(sort === 'tier' ? byTier : (a, b) => b[sort] - a[sort] || byTier(a, b));
    // championBySlug closes over the dataset: re-run when Data Dragon (re)loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, role, sort, ranked, dd.ready, dd.version]);

  if (open) {
    return (
      <ChampionDetail
        slug={open.slug}
        role={open.role}
        meta={all}
        metaLabel={tl.data?.display_patch ? `Patch ${tl.data.display_patch}` : undefined}
        onBack={() => setOpen(null)}
        onOpenChampion={(slug) => setOpen({ slug, role: open.role })}
      />
    );
  }

  const tierCounts = TIERS.map((t) => [t, rows.filter((r) => r.tier === t).length] as const);
  const data = tl.data;
  const unavailable = data?.available === false;
  const status =
    waiting
      ? data
        ? null
        : slow
          ? 'Waking up the RiftSense server (it sleeps when nobody is using it). This can take up to a minute, the tier list appears by itself.'
          : 'Loading the tier list…'
      : tl.status === 'offline'
        ? 'The statistics source can’t be reached right now (no internet?), so there is no tier list yet. Press refresh to try again.'
        : unavailable
          ? 'Riot doesn’t publish a queue for this mode yet, so there are no games to rank. It turns on by itself once the queue exists.'
          : data && data.games === 0
            ? 'No games of this mode sampled yet in the current patch. The list fills up as Challenger and Grandmaster games are collected.'
            : null;
  const cols = ranked ? 'grid-cols-[40px_minmax(180px,2fr)_70px_64px_84px_84px_84px_76px_minmax(110px,1fr)]' : 'grid-cols-[40px_minmax(180px,2fr)_70px_84px_84px_84px_76px_minmax(110px,1fr)]';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Game mode">
        {META_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={mode === m.id}
            onClick={() => setMode(m.id)}
            className={cx(
              'rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
              mode === m.id ? 'border-brand-accent bg-brand-primary/25 text-ink' : 'border-line bg-obsidian-bar text-ink-muted hover:text-ink',
            )}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {ranked && <RoleChips value={role} onChange={setRole} />}
        <div className="flex items-center gap-1.5">
          {tierCounts.map(([t, n]) => (
            <span key={t} className="flex items-center gap-1 text-[11px] text-ink-muted">
              <TierPill tier={t} /> {n}
            </span>
          ))}
        </div>
        <span className={cx('pill ml-auto border', data && data.games > 0 ? 'border-status-success/40 bg-status-success/10 text-status-success-text' : 'border-line bg-obsidian-raised text-ink-muted')}>
          {(tl.status === 'loading' || tl.status === 'idle') && <Loader2 size={11} className="animate-spin" />}
          {data && data.games > 0 ? (
            <>
              {data.source || 'Riot Match-V5 · Challenger + Grandmaster'} · <span className="num">{data.games.toLocaleString('en-US')}</span> games
              {data.display_patch ? <> · Patch <span className="num">{data.display_patch}</span></> : null}
            </>
          ) : (
            data?.source || 'Statistics'
          )}
        </span>
        <button
          type="button"
          onClick={tl.reload}
          aria-label="Refresh tier list"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
        >
          <RotateCw size={13} />
        </button>
      </div>

      {data && data.games > 0 && !data.sample_ok && (
        <p className="rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-xs text-status-warning-text">
          Small sample so far: tiers will move as more games are collected this patch.
        </p>
      )}

      {!dd.ready ? (
        <div className="rounded-xl border border-line bg-obsidian-card p-6 text-sm text-ink-muted">Loading champion data…</div>
      ) : status ? (
        <div className="rounded-xl border border-line bg-obsidian-card p-6 text-sm text-ink-muted">{status}</div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-obsidian-card">
          <div className={cx('grid items-center gap-3 border-b border-line px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted', cols)}>
            <span>#</span>
            <span>Champion</span>
            <button type="button" onClick={() => setSort('tier')} className={cx('text-left transition hover:text-ink', sort === 'tier' && 'text-brand-soft')}>Tier</button>
            {ranked && <span>Role</span>}
            <Th label="Win rate" k="winRate" sort={sort} onSort={setSort} />
            <Th label="Pick rate" k="pickRate" sort={sort} onSort={setSort} />
            <Th label="Ban rate" k="banRate" sort={sort} onSort={setSort} />
            <Th label="Games" k="games" sort={sort} onSort={setSort} />
            <span>Counters</span>
          </div>
          <ul>
            {rows.map((r, i) => {
              const c = dd.championBySlug(r.slug)!;
              const counters = (r.counters?.length ? r.counters.map((id) => dd.champion(id)) : weakAgainst(r.slug).map((s) => dd.championBySlug(s)))
                .filter((x): x is NonNullable<typeof x> => Boolean(x))
                .slice(0, 3);
              const openRole: Role = r.role === 'ALL' ? 'MIDDLE' : r.role;
              return (
                <li key={`${r.slug}-${r.role}`}>
                  <button
                    type="button"
                    onClick={() => setOpen({ slug: r.slug, role: openRole })}
                    className={cx('grid w-full items-center gap-3 border-b border-line/50 px-4 py-2 text-left transition hover:bg-brand-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-accent', cols)}
                  >
                    <span className="num text-[12px] text-ink-muted">{i + 1}</span>
                    <span className="flex min-w-0 items-center gap-3">
                      <DdIcon src={c.iconUrl} alt={c.name} size={38} />
                      <span className="truncate text-[13.5px] font-semibold">{c.name}</span>
                    </span>
                    <TierPill tier={r.tier} />
                    {ranked && <span className="text-[12px] text-ink-body">{r.role === 'ALL' ? '' : ROLE_UI[r.role]}</span>}
                    <span className={cx('num text-right text-[13px] font-semibold', r.winRate >= 51 ? 'text-status-success-text' : r.winRate < 49 ? 'text-status-danger-text' : 'text-ink')}>{r.winRate.toFixed(1)}%</span>
                    <span className="num text-right text-[13px] text-ink-body">{r.pickRate.toFixed(1)}%</span>
                    <span className="num text-right text-[13px] text-ink-body">{r.banRate.toFixed(1)}%</span>
                    <span className="num text-right text-[12px] text-ink-muted">{r.games.toLocaleString('en-US')}</span>
                    <span className="flex gap-1.5" aria-label="Champions that counter this one">
                      {counters.length === 0 ? <span className="text-[11px] text-ink-muted">-</span> : counters.map((x) => <DdIcon key={x.id} src={x.iconUrl} alt={`Counter: ${x.name}`} size={26} />)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length === 0 && <p className="p-6 text-sm text-ink-muted">No champions for this filter yet.</p>}
        </div>
      )}
      <p className="text-[11px] text-ink-muted">
        {data?.source?.startsWith('OP.GG')
          ? 'Tiers follow the source’s own ranking of real games this patch (win rate, pick rate and ban rate): S+ is its top tier (in Ranked and ARAM the 3 best champions of tier 1), then S, A, B, C, D. Counter icons are the champions this one loses to most in that role.'
          : 'Tiers rank champions by the lower bound of their real win rate (so a few lucky games don’t top the list): S+ top 5 %, S 15 %, A 35 %, B 60 %, C 85 %, D the rest. Counter icons come from hand-curated matchups.'}
      </p>
    </div>
  );
}
