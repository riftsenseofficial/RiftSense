import { useMemo, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowRight, BarChart3, Layers, Loader2, Mic, MonitorPlay, Radio, Sparkles, Swords, Trophy } from 'lucide-react';
import DdIcon from '../components/DdIcon';
import PatchHighlights from '../components/PatchHighlights';
import { TierPill } from '../components/champions/ui';
import { crestUrl } from '../components/shell/MiniProfile';
import { requireCoachAccess } from '../coach/paywall';
import { useLcu } from '../context/LcuContext';
import { useDDragon } from '../hooks/useDDragon';
import { useMatchHistory } from '../hooks/useMatchHistory';
import { cx } from '../lib/cx';
import { LANE_LABEL, ago, duration, kdaRatio, queueName } from '../lib/matchFormat';
import { formatRank } from '../lib/rank';
import { isTauri } from '../lib/tauri';
import { setOverlayMode } from '../overlay/tftState';
import { useOverlayInfo } from '../overlay/useOverlayFeed';
import { speak, testPhrase, useVoiceSettings } from '../overlay/voice';
import { DDRAGON_CDN } from '../services/ddragon';
import { META_ROLES, META_ROLE_LABEL, tierRows, useTierList, type MetaRole, type MetaRow, type Tier } from '../services/metaApi';
import { requestCoachInsight } from '../state/coachInsight';
import { openMatchInsight } from '../state/profileFocus';
import { openSearchTarget } from '../state/searchNav';
import type { View } from '../types';
import type { MatchSummary } from '../types/match';

const IN_GAME = new Set(['GameStart', 'InProgress', 'Reconnect']);
const TIER_RANK: Record<Tier, number> = { 'S+': 0, S: 1, A: 2, B: 3, C: 4, D: 5 };
const splashUrl = (slug: string) => `${DDRAGON_CDN}/cdn/img/champion/splash/${slug}_0.jpg`;

/** Lane the player queued most in these games (ignores games without a lane, e.g. ARAM). */
function mainRole(matches: MatchSummary[]): MetaRole | null {
  const n = new Map<MetaRole, number>();
  for (const m of matches) if (m.lane) n.set(m.lane, (n.get(m.lane) ?? 0) + 1);
  let best: MetaRole | null = null;
  for (const [role, c] of n) if (!best || c > (n.get(best) ?? 0)) best = role;
  return best;
}

/** Champion played most often in these games (ties: the more recent one). */
function mostPlayed(matches: MatchSummary[]): number | null {
  const n = new Map<number, number>();
  for (const m of matches) if (m.championId) n.set(m.championId, (n.get(m.championId) ?? 0) + 1);
  let best: number | null = null;
  for (const [id, c] of n) if (best === null || c > (n.get(best) ?? 0)) best = id;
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

/** v2.3.0 Home dashboard: hero, last match, win rate, recommended champions, overlay & voice test. */
export default function Home({ onNavigate }: HomeProps) {
  const { status, summoner, ranked, gameflow } = useLcu();
  const connected = status === 'connected';
  const dd = useDDragon();
  const history = useMatchHistory(20);
  const tl = useTierList('ranked');
  const meta = useMemo(() => tierRows(tl.data), [tl.data]);

  const games = useMemo(() => history.matches.filter((m) => !m.remake), [history.matches]);
  const last = history.matches[0] ?? null;
  const role = useMemo(() => mainRole(games), [games]);
  const favourite = useMemo(() => mostPlayed(games), [games]);

  // Hero art: the champion you play most; before any games, the top champion of the tier list.
  const heroSlug = useMemo(() => {
    const fav = dd.champion(favourite);
    if (fav) return fav.id;
    const top = [...meta].sort(byTier)[0];
    return top && dd.championBySlug(top.slug) ? top.slug : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favourite, meta, dd.ready, dd.version]);
  const [heroBroken, setHeroBroken] = useState<string | null>(null);

  // Recommended: best tiers of your main role; without a known role, the best champion of each role.
  const picks = useMemo(() => {
    const known = meta.filter((r) => dd.championBySlug(r.slug));
    if (role) return known.filter((r) => r.role === role).sort(byTier).slice(0, 5);
    return META_ROLES.map((r) => known.filter((x) => x.role === r).sort(byTier)[0]).filter((x): x is MetaRow => Boolean(x));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, role, dd.ready, dd.version]);

  const solo = ranked?.soloDuo ?? null;
  const soloGames = solo ? solo.wins + solo.losses : 0;
  const soloWr = soloGames ? Math.round((solo!.wins / soloGames) * 100) : null;
  const recentWins = games.filter((m) => m.win).length;
  const recentWr = games.length ? Math.round((recentWins / games.length) * 100) : null;

  const inGame = IN_GAME.has(gameflow);
  const inDraft = gameflow === 'ChampSelect';

  const openReview = (m: MatchSummary) => {
    openMatchInsight(m.gameId);
    onNavigate('history');
    void requireCoachAccess(() => void requestCoachInsight(m.gameId, { paywall: false }), 'insight');
  };
  const openChampion = (slug: string) => {
    openSearchTarget({ kind: 'champion', slug });
    onNavigate('champions');
  };

  // ------------------------------------------------------------ overlay & voice test
  const overlay = useOverlayInfo();
  const voice = useVoiceSettings();
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const testOverlay = async () => {
    setOverlayMode('lol');
    if (!isTauri()) {
      window.open('/overlay.html?preview=1', '_blank', 'width=1280,height=720');
      return;
    }
    try {
      await invoke('overlay_set_preview', { enabled: !(overlay.preview && !overlay.previewModule) });
      setTestMsg(null);
    } catch (e) {
      setTestMsg(e instanceof Error ? e.message : String(e));
    }
  };
  const testVoice = () => {
    setTestMsg(speak(testPhrase(voice.lang), voice) ? null : 'No Windows voice is available on this PC.');
  };
  const previewOn = overlay.preview && !overlay.previewModule;

  const heroChamp = heroSlug ? dd.championBySlug(heroSlug) : undefined;
  const showSplash = heroSlug && heroBroken !== heroSlug;

  return (
    <div className="h-full overflow-y-auto bg-hub-glow">
      <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5 px-5 pb-8 pt-6 min-[1150px]:px-8">
        {/* ---------------------------------------------------------------- hero */}
        <section className="relative isolate overflow-hidden rounded-2xl border border-line bg-obsidian-card">
          {showSplash && (
            <img
              src={splashUrl(heroSlug)}
              alt=""
              draggable={false}
              onError={() => setHeroBroken(heroSlug)}
              className="absolute inset-0 -z-10 h-full w-full object-cover object-[center_20%] opacity-90"
            />
          )}
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-obsidian via-obsidian/85 to-obsidian/10" />
          <div className="absolute inset-0 -z-10 bg-gradient-to-t from-obsidian/90 via-transparent to-transparent" />

          <div className="flex min-h-[230px] flex-col justify-end gap-4 p-7">
            {(inGame || inDraft) && (
              <span className="flex w-fit items-center gap-2 rounded-full border border-status-danger/50 bg-status-danger/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-status-danger-text">
                <span className="h-1.5 w-1.5 rounded-full bg-status-danger-text animate-pulse-soft" />
                {inGame ? 'Game in progress' : 'Champion select'}
              </span>
            )}
            <div>
              <p className="text-[12.5px] font-semibold uppercase tracking-[0.14em] text-brand-soft">{connected && summoner ? 'Welcome back' : 'Welcome to RiftSense'}</p>
              <h1 className="mt-1 font-display text-[34px] font-bold leading-tight text-ink text-glow">
                {connected && summoner ? <span data-no-i18n>{summoner.gameName}</span> : 'Your League companion'}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px] text-ink-body">
                {connected ? (
                  <span className="flex items-center gap-1.5">
                    <img src={crestUrl(solo?.tier)} alt="" className="h-6 w-6 object-contain" onError={(e) => (e.currentTarget.style.display = 'none')} />
                    <span className="num font-semibold">{formatRank(solo)}</span>
                  </span>
                ) : (
                  <span>Start the League client: your rank, games and live help appear here.</span>
                )}
                {heroChamp && favourite !== null && (
                  <span className="text-ink-muted">
                    · Most played: <span className="font-semibold text-ink-body" data-no-i18n>{heroChamp.name}</span>
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {inGame || inDraft ? (
                <button type="button" onClick={() => onNavigate('live')} className="flex items-center gap-2 rounded-lg bg-status-danger px-4 py-2.5 text-[13px] font-bold text-white transition hover:brightness-110">
                  <Radio size={15} />
                  {inGame ? 'View Live Game' : 'Open Live Draft'}
                </button>
              ) : (
                <button type="button" onClick={() => onNavigate('champions')} className="flex items-center gap-2 rounded-lg bg-brand-primary px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover">
                  <BarChart3 size={15} />
                  Open Tier List
                </button>
              )}
              <button type="button" onClick={() => onNavigate('history')} className="flex items-center gap-2 rounded-lg border border-white/15 bg-black/30 px-4 py-2.5 text-[13px] font-semibold text-ink backdrop-blur-sm transition hover:bg-black/50">
                Match History
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------------- stats row */}
        <div className="grid gap-5 min-[1100px]:grid-cols-3">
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

          <Card title="Overlay & Voice test" Icon={MonitorPlay}>
            <div className="flex flex-1 flex-col gap-3">
              <p className="text-[12.5px] text-ink-body">Check your in-game overlay and spoken alerts before the next game, with one click.</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void testOverlay()}
                  className={cx(
                    'flex flex-col items-center gap-1.5 rounded-xl border py-3.5 text-[12.5px] font-semibold transition',
                    previewOn ? 'border-brand-accent bg-brand-primary/25 text-ink shadow-glow-accent' : 'border-line bg-obsidian-raised text-ink-body hover:border-line-strong hover:text-ink',
                  )}
                >
                  <Layers size={20} className="text-brand-accent" />
                  {previewOn ? 'Stop overlay test' : 'Test overlay'}
                </button>
                <button type="button" onClick={testVoice} className="flex flex-col items-center gap-1.5 rounded-xl border border-line bg-obsidian-raised py-3.5 text-[12.5px] font-semibold text-ink-body transition hover:border-line-strong hover:text-ink">
                  <Mic size={20} className="text-brand-accent" />
                  Test voice
                </button>
              </div>
              {testMsg && <p className="text-[11.5px] text-status-warning-text">{testMsg}</p>}
              <button type="button" onClick={() => onNavigate('overlays')} className="mt-auto flex items-center gap-1.5 text-[12px] font-semibold text-brand-soft hover:text-ink">
                Overlay & Voice settings <ArrowRight size={13} />
              </button>
            </div>
          </Card>
        </div>

        {/* ---------------------------------------------------------------- recommended + patch */}
        <div className="grid gap-5 min-[1100px]:grid-cols-[2fr_1fr]">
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
                ) : (
                  'Champion statistics can’t be reached right now, so there are no recommendations yet.'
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
      </div>
    </div>
  );
}
