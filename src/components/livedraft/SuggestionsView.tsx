import { useMemo, useState } from 'react';
import { Ban, Plus, Search, Star } from 'lucide-react';
import DdIcon from '../DdIcon';
import BalancePanel from '../draft/BalancePanel';
import { DT } from './ui';
import type { BanSuggestion, DraftAnalysis, Recommendation, Role, TeamBalance } from '../../engine/types';
import { ROLE_UI } from '../../engine/championGuide';
import { useDDragon } from '../../hooks/useDDragon';
import { tierRows as toTierRows, useTierList, type Tier } from '../../services/metaApi';
import { cx } from '../../lib/cx';

type TierId = Tier;
const TIER_ORDER: Record<TierId, number> = { 'S+': 0, S: 1, A: 2, B: 3, C: 4, D: 5 };
const RING = ['border-[#F87171]', 'border-[#F59E0B]', 'border-[#38BDF8]', 'border-[#64748B]'] as const;

const threatTier = (t: number): TierId => (t >= 85 ? 'S+' : t >= 72 ? 'S' : t >= 58 ? 'A' : 'B');
const ringOf = (t: TierId) => RING[Math.min(3, TIER_ORDER[t])]!;

interface Props {
  role: Role;
  analysis: DraftAnalysis;
  recommendations: Recommendation[];
  balance: TeamBalance;
  selectedId: number | null;
  lockedId: number;
  onPickPreview: (championId: number) => void;
  /** Champion being picked in the client right now (the click waits for the client). */
  pickBusy?: number | null;
  bannedIds: Set<number>;
  favorites: number[];
  onToggleFavorite: (championId: number) => void;
  onBan: (championId: number, name: string) => void;
  banBusy: number | null;
  /** False in a live draft when it isn't your ban turn (buttons wait instead of erroring). */
  canBan: boolean;
  /** v2.11.0: why there are no pick suggestions (picks come only from your own champion pool). */
  picksEmpty?: string;
}

function TierShield({ tier }: { tier: TierId }) {
  return (
    <span className="absolute -bottom-2 left-1/2 flex h-5 min-w-6 -translate-x-1/2 items-center justify-center rounded-md border border-[#2A2F3D] bg-[#111318] px-1 text-[10px] font-extrabold text-[#FBBF24]">
      {tier}
    </span>
  );
}

/** Screen 1 of Live Draft: real bans tier list + team balance (left), favorite bans, smart bans and picks (right). */
export default function SuggestionsView(p: Props) {
  const dd = useDDragon();
  const tl = useTierList('ranked');
  const meta = useMemo(() => toTierRows(tl.data), [tl.data]);
  const [query, setQuery] = useState('');

  const tierRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return meta
      .filter((e) => e.role === p.role && !p.bannedIds.has(dd.championBySlug(e.slug)?.key ?? -1) && dd.championBySlug(e.slug))
      .filter((e) => !q || (dd.championBySlug(e.slug)?.name.toLowerCase().includes(q) ?? false))
      .sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || b.banRate - a.banRate);
    // championBySlug closes over the dataset; refresh with Data Dragon.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, p.role, p.bannedIds, query, dd.ready, dd.version]);

  /** Real Challenger + GM win rate of a champion in this role (null when not sampled). */
  const realWr = (championId: number): number | null => {
    const c = dd.champion(championId);
    const row = c ? meta.find((e) => e.role === p.role && e.slug === c.id) : undefined;
    return row ? row.winRate : null;
  };

  const favSlots = [0, 1, 2, 3].map((i) => p.favorites[i]);
  const bans = p.analysis.bans;

  return (
    <div className="grid grid-cols-1 items-start gap-5 min-[1150px]:grid-cols-[28fr_72fr]">
      {/* Left 28% */}
      <div className="sticky top-0 flex max-h-[calc(100vh-230px)] min-h-[420px] flex-col gap-3">
        <label className={cx('flex h-10 shrink-0 items-center gap-2.5 rounded-xl px-3 focus-within:border-[#10B981]', DT.card, DT.border)}>
          <Search size={15} className="text-ink-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search champions" placeholder="Search…" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-muted" />
        </label>

        <section className={cx('flex min-h-0 flex-1 flex-col rounded-2xl p-3', DT.card, DT.border)} aria-label="Bans tier list">
          <div className="mb-2 flex items-center gap-2">
            <span className="rounded-md bg-[#7F1D1D]/60 px-2 py-1 font-display text-[12px] font-bold text-[#FCA5A5]">Bans Tier List · {ROLE_UI[p.role]}</span>
            {tl.data?.display_patch && <span className="num text-[10.5px] text-ink-muted">Challenger + GM · {tl.data.display_patch}</span>}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto pr-1">
            {tierRows.map((e) => {
              const c = dd.championBySlug(e.slug)!;
              const fav = p.favorites.includes(c.key);
              return (
                <li key={e.slug} className="group flex items-center gap-3 rounded-lg px-1 py-1.5 hover:bg-[#20242E]">
                  <DdIcon src={c.iconUrl} alt={c.name} size={40} className="rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-bold">{c.name}</span>
                    <span className="num block text-[10.5px] font-medium uppercase tracking-wide text-ink-muted">{e.banRate.toFixed(1)}% ban rate</span>
                  </span>
                  <span className="num text-[13px]"><span className="text-ink-muted">WR </span><span className="font-bold text-[#2DD4BF]">{e.winRate.toFixed(1)}%</span></span>
                  <button
                    type="button"
                    aria-label={fav ? `Remove ${c.name} from favorite bans` : `Add ${c.name} to favorite bans`}
                    aria-pressed={fav}
                    onClick={() => p.onToggleFavorite(c.key)}
                    className={cx('rounded p-1 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]', fav ? 'text-[#FBBF24]' : 'text-ink-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
                  >
                    <Star size={14} fill={fav ? 'currentColor' : 'none'} />
                  </button>
                </li>
              );
            })}
            {tierRows.length === 0 && (
              <li className="p-3 text-[12px] text-ink-muted">
                {tl.status === 'offline' ? 'The RiftSense server can’t be reached, so there is no live ban list right now.' : tl.status === 'ready' && meta.length === 0 ? 'Not enough high-elo games sampled yet this patch.' : tl.status === 'ready' ? 'No champions match.' : 'Loading…'}
              </li>
            )}
          </ul>
        </section>

        <div className="shrink-0">
          <BalancePanel balance={p.balance} />
          {p.analysis.needs.length > 0 && (
            <p className={cx('mt-2 rounded-xl px-3 py-2 text-[12px] leading-snug text-ink-body', DT.card, DT.border)}>
              Your team lacks <span className="font-semibold text-[#34D399]">{p.analysis.needs.join(', ')}</span>.
            </p>
          )}
        </div>
      </div>

      {/* Right 72% */}
      <div className="flex min-w-0 flex-col gap-7">
        <section aria-label="Favorite bans" className="flex items-start justify-between gap-6 border-b border-[#2A2F3D] pb-6">
          <div>
            <h2 className="font-display text-[22px] font-bold">Your Favorite Bans</h2>
            <p className="mt-1 text-[13px] text-ink-muted">One click to ban the champions you ban most. Star champions in the tier list to fill these slots.</p>
          </div>
          <ul className="flex gap-2.5">
            {favSlots.map((id, i) => {
              const c = dd.champion(id);
              const banned = id !== undefined && p.bannedIds.has(id);
              return (
                <li key={i}>
                  {c ? (
                    <button
                      type="button"
                      disabled={banned || p.banBusy !== null || !p.canBan}
                      title={banned ? `${c.name} is already banned` : p.canBan ? `Ban ${c.name}` : 'Wait for your ban turn'}
                      onClick={() => p.onBan(c.key, c.name)}
                      className={cx('relative block rounded-xl transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981] disabled:opacity-40', banned && 'grayscale')}
                    >
                      <DdIcon src={c.iconUrl} alt={c.name} size={66} className="rounded-xl" />
                      <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 rounded-b-xl bg-black/60 py-0.5 text-[10px] font-bold text-[#FCA5A5]"><Ban size={10} />Ban</span>
                    </button>
                  ) : (
                    <span className="flex h-[66px] w-[66px] items-center justify-center rounded-xl border border-dashed border-[#2A2F3D] text-ink-muted" title="Empty slot: star a champion"><Plus size={18} /></span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section aria-label="Smart ban suggestions">
          <div className="mb-1 flex items-center gap-2.5">
            <h2 className="font-display text-[22px] font-bold">Smart Ban Suggestions</h2>
          </div>
          <p className="mb-4 text-[13px] text-ink-muted">Champions that hurt your team and your likely pick the most, from the picks and bans already in this draft. Click Ban to ban it straight in the League client.</p>
          {bans.length === 0 ? (
            <p className={cx('rounded-xl p-4 text-sm text-ink-muted', DT.card, DT.border)}>No ban suggestions for this role yet.</p>
          ) : (
            <ul className="grid grid-cols-3 gap-4">
              {bans.map((b: BanSuggestion, i) => {
                const tier = threatTier(b.threat);
                const banned = p.bannedIds.has(b.championId);
                return (
                  <li key={b.championId} className={cx('flex flex-col items-center gap-1.5 rounded-2xl p-4 text-center', DT.card, DT.border)}>
                    <span className="relative mb-2">
                      <DdIcon src={dd.champion(b.championId)?.iconUrl} alt={b.name} size={76} className={cx('rounded-xl !border-2', ringOf(tier))} />
                      <TierShield tier={tier} />
                    </span>
                    <p className="font-display text-[20px] font-bold leading-tight">{b.name}</p>
                    <p className={cx('text-[12.5px] font-semibold', i === 0 ? 'text-[#FBBF24]' : 'text-ink-muted')}>#{i + 1} Suggestion · <span className="num">{b.threat}%</span> threat</p>
                    <p className="min-h-[32px] text-[11.5px] leading-snug text-ink-muted">{b.reason}</p>
                    <button
                      type="button"
                      disabled={banned || p.banBusy !== null || !p.canBan}
                      title={banned ? `${b.name} is already banned` : p.canBan ? `Ban ${b.name}` : 'Wait for your ban turn'}
                      onClick={() => p.onBan(b.championId, b.name)}
                      className="mt-1 h-10 w-full rounded-lg bg-[#20242E] text-[14px] font-semibold text-ink transition hover:bg-[#7F1D1D] disabled:pointer-events-none disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]"
                    >
                      {banned ? 'Banned' : p.banBusy === b.championId ? 'Banning…' : p.canBan ? 'Ban' : 'Wait for ban turn'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-label="Recommended picks">
          <div className="mb-1 flex items-center gap-2.5">
            <h2 className="font-display text-[22px] font-bold">Recommended Picks</h2>
          </div>
          <p className="mb-4 text-[13px] text-ink-muted">Picks that answer both teams’ real picks and bans so far. Click one to pick it in the League client and open its full build and runes.</p>
          {p.recommendations.length === 0 ? (
            <p className={cx('rounded-xl p-4 text-sm text-ink-muted', DT.card, DT.border)}>{p.picksEmpty ?? 'No recommendations for this role yet.'}</p>
          ) : (
            <ul className="grid grid-cols-3 gap-4">
              {p.recommendations.map((r, i) => {
                const active = p.lockedId ? r.championId === p.lockedId : r.championId === p.selectedId;
                return (
                  <li key={r.championId}>
                    <button
                      type="button"
                      aria-pressed={active}
                      disabled={(p.lockedId > 0 && r.championId !== p.lockedId) || (p.pickBusy != null && p.pickBusy !== r.championId)}
                      aria-busy={p.pickBusy === r.championId}
                      onClick={() => p.onPickPreview(r.championId)}
                      className={cx(
                        'flex h-full w-full flex-col gap-3 rounded-2xl p-4 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981] disabled:opacity-50',
                        DT.card,
                        active ? 'border border-[#10B981]/70 shadow-[0_0_0_1px_rgba(16,185,129,0.35)]' : cx(DT.border, 'hover:border-[#10B981]/40'),
                      )}
                    >
                      <span className="flex items-center gap-3">
                        <DdIcon src={dd.champion(r.championId)?.iconUrl} alt={r.name} size={56} className="rounded-xl" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate font-display text-[17px] font-bold">{r.name}</span>
                            {i === 0 && <span className="rounded-full bg-[#10B981] px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#04130D]">Best</span>}
                          </span>
                          <span className="num mt-0.5 flex gap-3 text-[12px] font-semibold"><span className="text-[#34D399]">{r.fitScore}% Fit</span>{r.personal ? <span className="text-ink-muted">{r.personal.wr.toFixed(0)}% WR · {r.personal.games} games</span> : realWr(r.championId) !== null && <span className="text-ink-muted">{realWr(r.championId)!.toFixed(1)}% WR</span>}</span>
                        </span>
                      </span>
                      <span className="text-[12.5px] leading-snug text-ink-body">{r.explanation}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
