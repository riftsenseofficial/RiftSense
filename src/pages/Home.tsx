import { useMemo, type ReactNode } from 'react';
import { ArrowRight, Loader2, Sparkles, Swords, Trophy } from 'lucide-react';
import DdIcon from '../components/DdIcon';
import PatchHighlights from '../components/PatchHighlights';
import { TierPill } from '../components/champions/ui';
import CommunityRow from '../components/home/CommunityRow';
import GameHub from '../components/home/GameHub';
import PromoBanner from '../components/home/PromoBanner';
import OverlayGallery from '../components/home/OverlayGallery';
import PackageCard from '../components/home/PackageCard';
import VoicePlayer from '../components/home/VoicePlayer';
import { requireCoachAccess } from '../coach/paywall';
import { useLcu } from '../context/LcuContext';
import { useDDragon } from '../hooks/useDDragon';
import { useLiveGame } from '../hooks/useLiveGame';
import { useMatchHistory } from '../hooks/useMatchHistory';
import { usePlayerPool } from '../hooks/usePlayerPool';
import { eligibleFor } from '../engine/championPool';
import { useOverlaySandbox } from '../hooks/useOverlaySandbox';
import { cx } from '../lib/cx';
import { savedFavourites, topPlayed } from '../lib/favourites';
import { findLiveChampion } from '../lib/liveChampion';
import { LANE_LABEL, ago, duration, kdaRatio, queueName } from '../lib/matchFormat';
import { formatRank } from '../lib/rank';
import { DDRAGON_CDN } from '../services/ddragon';
import { META_ROLES, META_ROLE_LABEL, tierRows, useTierList, type MetaRole, type MetaRow, type Tier } from '../services/metaApi';
import { requestCoachInsight } from '../state/coachInsight';
import { openMatchInsight } from '../state/profileFocus';
import { openSearchTarget } from '../state/searchNav';
import type { View } from '../types';
import type { MatchSummary } from '../types/match';

const IN_GAME = new Set(['GameStart', 'InProgress', 'Reconnect']);
const TIER_RANK: Record<Tier, number> = { 'S+': 0, S: 1, A: 2, B: 3, C: 4, D: 5 };

/** Lane the player queued most in these games (ignores games without a lane, e.g. ARAM). */
function mainRole(matches: MatchSummary[]): MetaRole | null {
  const n = new Map<MetaRole, number>();
  for (const m of matches) if (m.lane) n.set(m.lane, (n.get(m.lane) ?? 0) + 1);
  let best: MetaRole | null = null;
  for (const [role, c] of n) if (!best || c > (n.get(best) ?? 0)) best = role;
  return best;
}

const byTier = (a: MetaRow, b: MetaRow) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || b.winRate - a.winRate;

function Card({ title, Icon, aside, className, children }: { title: string; Icon: typeof Trophy; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx('panel flex flex-col p-5', className)}>
      <div className="mb-4 flex items-center gap-2">
        <Icon size={15} className="text-brand-accent" />
        <h2 className="text-[12px] font-bold uppercase tracking-wide text-ink-muted">{title}</h2>
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="flex flex-1 items-center rounded-lg border border-dashed border-line px-4 py-5 text-[12.5px] text-ink-muted">{children}</p>
);

interface HomeProps {
  onNavigate: (view: View) => void;
}

/**
 * v2.6.0 launcher Home: hero + 3 feature cards, overlay gallery + Voice Coach player next to the
 * package card; below the fold the last match, win rate, recommended champions and the patch.
 */
export default function Home({ onNavigate }: HomeProps) {
  const { status, ranked, gameflow, champSelect } = useLcu();
  const connected = status === 'connected';
  const dd = useDDragon();
  const history = useMatchHistory(20);
  const tl = useTierList('ranked');
  const meta = useMemo(() => tierRows(tl.data), [tl.data]);

  const games = useMemo(() => history.matches.filter((m) => !m.remake), [history.matches]);
  const last = history.matches[0] ?? null;
  const role = useMemo(() => mainRole(games), [games]);

  // Title + art: the champion you play or pick right now; otherwise your most played one (remembered
  // while League is closed), and before any games the top champion of the tier list.
  const { game } = useLiveGame();
  const active = useMemo(() => {
    if (game && game.gameMode !== 'TFT') {
      const me = game.players.find((p) => p.isActive) ?? game.players.find((p) => p.riotId && p.riotId === game.active?.riotId);
      return me && findLiveChampion(dd.allChampions(), me);
    }
    const mine = gameflow === 'ChampSelect' ? champSelect?.myTeam.find((p) => p.isLocal) : undefined;
    return mine && dd.champion(mine.championId || mine.hoveredChampionId);
  }, [game, gameflow, champSelect, dd]);
  const art = useMemo(() => {
    const top = [...meta].sort(byTier).find((r) => dd.championBySlug(r.slug));
    return active ?? dd.champion(topPlayed(history.matches, 1)[0] ?? savedFavourites()[0]) ?? (top && dd.championBySlug(top.slug));
  }, [active, history.matches, meta, dd]);

  // v2.11.0 Recommended: only champions YOU play and win with (your pool), best own win rate first,
  // in your main role (without a known role, from every role). The card shows your own win rate.
  const playerPool = usePlayerPool();
  const picks = useMemo(() => {
    if (!playerPool.pool) return [];
    const roles = role ? [role] : META_ROLES;
    const out: MetaRow[] = [];
    for (const r of roles) {
      for (const e of eligibleFor(playerPool.pool, r)) {
        const c = dd.champion(e.championId);
        const row = c ? meta.find((x) => x.slug === c.id && x.role === r) ?? meta.find((x) => x.slug === c.id) : undefined;
        if (row && !out.some((x) => x.slug === row.slug)) out.push({ ...row, role: r, winRate: e.wr });
      }
    }
    return out.slice(0, 5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, role, playerPool.pool, dd.ready, dd.version]);

  const solo = ranked?.soloDuo ?? null;
  const soloGames = solo ? solo.wins + solo.losses : 0;
  const soloWr = soloGames ? Math.round((solo!.wins / soloGames) * 100) : null;
  const recentWins = games.filter((m) => m.win).length;
  const recentWr = games.length ? Math.round((recentWins / games.length) * 100) : null;

  const inGame = IN_GAME.has(gameflow);

  const openReview = (m: MatchSummary) => {
    openMatchInsight(m.gameId);
    onNavigate('history');
    void requireCoachAccess(() => void requestCoachInsight(m.gameId, { paywall: false }), 'insight');
  };
  const openChampion = (slug: string) => {
    openSearchTarget({ kind: 'champion', slug });
    onNavigate('champions');
  };

  const sandbox = useOverlaySandbox();

  return (
    <div className="h-full overflow-y-auto bg-hub-glow">
      <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-4 px-4 pb-6 pt-1">
        <GameHub art={art} inGame={inGame} sandbox={sandbox} onNavigate={onNavigate} />

        <CommunityRow />

        <div className="grid gap-4 [grid-template-columns:minmax(0,1fr)_250px] min-[1340px]:[grid-template-columns:minmax(0,1fr)_290px]">
          <div className="flex min-w-0 flex-col gap-4">
            <OverlayGallery onOpen={sandbox.open} />
            <VoicePlayer />
          </div>
          <PackageCard />
        </div>

        {/* ---------------------------------------------------------------- stats row */}
        <div className="grid gap-4 grid-cols-2">
          <Card title="Last match" Icon={Swords}>
            {last ? (
              <div className="flex flex-1 flex-col gap-4">
                <div className="flex items-center gap-3">
                  <span className={cx('rounded-xl p-0.5', last.remake ? 'bg-ink-muted/40' : last.win ? 'bg-status-success/60' : 'bg-status-danger/60')}>
                    <DdIcon src={dd.champion(last.championId)?.iconUrl} alt={dd.championName(last.championId)} size={52} />
                  </span>
                  <div className="min-w-0">
                    <p className={cx('font-display text-[18px] font-bold', last.remake ? 'text-ink-muted' : last.win ? 'text-status-success-text' : 'text-status-danger-text')}>
                      {last.remake ? 'Remake' : last.win ? 'Victory' : 'Defeat'}
                    </p>
                    <p className="truncate text-[12px] text-ink-muted">
                      {queueName(last)}
                      {LANE_LABEL[last.lane] ? ` • ${LANE_LABEL[last.lane]}` : ''} • {duration(last.durationSec)} • {ago(last.createdAt)}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    ['KDA', `${last.kills} / ${last.deaths} / ${last.assists}`],
                    ['Ratio', kdaRatio(last)],
                    ['CS', String(last.cs)],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-lg bg-obsidian-raised py-2">
                      <p className="num text-[14px] font-bold text-ink">{v}</p>
                      <p className="text-[10.5px] uppercase tracking-wide text-ink-muted">{k}</p>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={() => openReview(last)} className="mt-auto flex items-center justify-center gap-2 rounded-lg border border-brand-active/40 bg-brand-primary/15 py-2 text-[12.5px] font-semibold text-brand-soft transition hover:bg-brand-primary/25">
                  <Sparkles size={14} />
                  Open Match Review
                </button>
              </div>
            ) : history.loading ? (
              <Empty>
                <Loader2 size={14} className="mr-2 animate-spin" /> Loading your games…
              </Empty>
            ) : (
              <Empty>{connected ? 'No games this season yet. Play one and it shows up here.' : 'Start the League client to see your last match.'}</Empty>
            )}
          </Card>

          <Card title="Win rate" Icon={Trophy}>
            {soloWr === null && recentWr === null ? (
              <Empty>{connected ? 'No ranked or recent games yet this season.' : 'Start the League client to see your win rate.'}</Empty>
            ) : (
              <div className="flex flex-1 flex-col gap-4">
                {soloWr !== null && (
                  <div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[12px] font-semibold text-ink-body">Ranked Solo/Duo</span>
                      <span className={cx('num text-[26px] font-bold', soloWr >= 50 ? 'text-status-success-text' : 'text-status-danger-text')}>{soloWr}%</span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-status-danger/30">
                      <div className="h-full rounded-full bg-status-success" style={{ width: `${soloWr}%` }} />
                    </div>
                    <p className="num mt-1.5 text-[11.5px] text-ink-muted">
                      {solo!.wins}W {solo!.losses}L · {formatRank(solo)}
                    </p>
                  </div>
                )}
                {recentWr !== null && (
                  <div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-[12px] font-semibold text-ink-body">Last {games.length} games</span>
                      <span className={cx('num text-[20px] font-bold', recentWr >= 50 ? 'text-status-success-text' : 'text-status-danger-text')}>{recentWr}%</span>
                    </div>
                    <div className="mt-2 flex gap-1" aria-label="Recent results, newest first">
                      {games.slice(0, 20).map((m) => (
                        <span key={m.gameId} title={m.win ? 'Victory' : 'Defeat'} className={cx('h-2 flex-1 rounded-full', m.win ? 'bg-status-success' : 'bg-status-danger')} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>

        </div>

        {/* ---------------------------------------------------------------- recommended + patch */}
        <div className="grid gap-4 min-[1100px]:grid-cols-[2fr_1fr]">
          <Card
            title={role ? `Recommended for you · ${META_ROLE_LABEL[role]}` : 'Recommended for you'}
            Icon={Sparkles}
            aside={
              <button type="button" onClick={() => onNavigate('champions')} className="flex items-center gap-1 text-[12px] font-semibold text-brand-soft hover:text-ink">
                Full tier list <ArrowRight size={13} />
              </button>
            }
          >
            {picks.length === 0 ? (
              <Empty>
                {tl.status === 'loading' || tl.status === 'idle' || !dd.ready ? (
                  <>
                    <Loader2 size={14} className="mr-2 animate-spin" /> Loading this patch’s statistics…
                  </>
                ) : playerPool.status === 'offline' ? (
                  'Connect the League client: picks come only from champions you play.'
                ) : playerPool.status === 'loading' ? (
                  'Reading your match history…'
                ) : meta.length === 0 ? (
                  'Champion statistics can’t be reached right now, so there are no recommendations yet.'
                ) : (
                  'None of your champions has enough recent games with a good win rate yet.'
                )}
              </Empty>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-5">
                  {picks.map((r) => {
                    const c = dd.championBySlug(r.slug)!;
                    return (
                      <button
                        key={`${r.slug}-${r.role}`}
                        type="button"
                        onClick={() => openChampion(r.slug)}
                        className="group relative isolate flex h-[190px] flex-col justify-end overflow-hidden rounded-xl border border-line text-left transition hover:-translate-y-0.5 hover:border-brand-accent hover:shadow-card-hover"
                      >
                        <img
                          src={`${DDRAGON_CDN}/cdn/img/champion/loading/${r.slug}_0.jpg`}
                          alt=""
                          draggable={false}
                          className="absolute inset-0 -z-10 h-full w-full object-cover object-top transition duration-300 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-obsidian via-obsidian/60 to-transparent" />
                        <span className="absolute left-2 top-2">
                          <TierPill tier={r.tier} />
                        </span>
                        <div className="p-2.5">
                          <p className="truncate text-[13.5px] font-bold text-ink" data-no-i18n>
                            {c.name}
                          </p>
                          <p className="text-[11px] text-ink-muted">{r.role === 'ALL' ? '' : META_ROLE_LABEL[r.role]}</p>
                          <p className="num mt-1 text-[12px] font-semibold">
                            <span className={r.winRate >= 50 ? 'text-status-success-text' : 'text-status-danger-text'}>{r.winRate.toFixed(1)}%</span>
                            <span className="text-ink-muted"> WR</span>
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-3 text-[11px] text-ink-muted">
                  {role ? 'Your main role from your recent games.' : 'Best champion of each role (play a few games and this follows your main role).'}{' '}
                  {tl.data?.source ? `Statistics: ${tl.data.source}${tl.data.display_patch ? `, patch ${tl.data.display_patch}` : ''}.` : ''}
                </p>
              </>
            )}
          </Card>

          <PatchHighlights changes={[]} />
        </div>

        {/* Free (Starter) players only, never in a match */}
        <PromoBanner />
      </div>
    </div>
  );
}
