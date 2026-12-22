import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import AdvantageChart from '../components/profile/AdvantageChart';
import DdIcon from '../components/DdIcon';
import MatchBanner from '../components/profile/MatchBanner';
import MatchList from '../components/profile/MatchList';
import ProfileSidebar from '../components/profile/ProfileSidebar';
import TurningPointCards from '../components/profile/TurningPointCards';
import CoachInsightPanel from '../components/coach/CoachInsightPanel';
import { CoachTabs, type CoachTab } from '../components/lolcoach/tabs';
import { coachConfigured } from '../coach/config';
import { useLcu } from '../context/LcuContext';
import { summarizeMatches } from '../engine/profileStats';
import { useDDragon } from '../hooks/useDDragon';
import { useMatchAnalysis } from '../hooks/useMatchAnalysis';
import { useMatchHistory } from '../hooks/useMatchHistory';
import { cx } from '../lib/cx';
import { MODE_FILTERS, matchesMode } from '../lib/matchModes';
import { openPlayer } from '../state/searchNav';
import { useProfileFocus } from '../state/profileFocus';
import type { MatchSummary, RosterEntry } from '../types/match';

const LolCoach = lazy(() => import('../components/lolcoach/LolCoach'));
const StoredReviews = lazy(() => import('../components/lolcoach/StoredReviews'));
const VisionReview = lazy(() => import('../components/vision/VisionReview'));

/**
 * Screen 5: My Profile + post-match Match Insight.
 *   left 26%  identity, rank, win-rate ring, top champions
 *   right 74% mode filter, match picker (whole season, "Load more"), Victory/Defeat banner,
 *             then tabs: Match Overview (3 turning points, gold/CS advantage chart, both teams; click a
 *             player to open them) and the post-game coach (src/components/lolcoach)
 */
export default function ProfileTab() {
  const lcu = useLcu();
  const history = useMatchHistory();
  const focus = useProfileFocus();
  const [gameId, setGameId] = useState<number | null>(null);
  const [tpId, setTpId] = useState<string | null>(null);
  const [tab, setTab] = useState<CoachTab>('overview');
  const [filterId, setFilterId] = useState('all');
  const filter = MODE_FILTERS.find((f) => f.id === filterId) ?? MODE_FILTERS[0]!;
  const shown = useMemo(() => history.matches.filter((m) => matchesMode(filter, m.queueId)), [history.matches, filter]);

  // "Match Insight" / toast asked for a specific game (or the latest one).
  useEffect(() => {
    if (focus.token === 0) return;
    setTab('overview');
    setFilterId('all');
    setGameId(focus.gameId ?? history.matches[0]?.gameId ?? null);
    setTpId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus.token]);

  const entry = shown.find((m) => m.gameId === gameId) ?? shown[0] ?? null;
  const tier = lcu.ranked?.soloDuo?.tier ?? null;
  const { match, analysis, loading } = useMatchAnalysis(entry, !history.offline, tier);
  const stats = useMemo(() => summarizeMatches(shown), [shown]);

  const selectedTp = tpId ?? analysis?.turningPoints[0]?.id ?? null;

  return (
    <div className="grid grid-cols-1 items-start gap-5 min-[1150px]:grid-cols-[26fr_74fr]">
      <ProfileSidebar summoner={lcu.summoner} rank={lcu.ranked?.soloDuo ?? null} stats={stats} demo={false} />

      <div className="flex min-w-0 flex-col gap-4">
        {history.offline && (
          <p className="panel px-4 py-3 text-[13px] text-ink-muted">The League client is not connected. Start League and your games of this season appear here.</p>
        )}
        {history.offline && <Suspense fallback={null}><StoredReviews /></Suspense>}
        {history.error && <p className="rounded-lg border border-status-danger/40 bg-obsidian-card px-3 py-2 text-[13px] text-status-danger-text">{history.error}</p>}

        {!history.offline && (
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Game mode">
            {MODE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter.id === f.id}
                onClick={() => {
                  setFilterId(f.id);
                  setGameId(null);
                  setTpId(null);
                }}
                className={cx(
                  'rounded-full border px-3 py-1 text-[12.5px] font-semibold transition',
                  filter.id === f.id ? 'border-brand-accent bg-brand-primary/25 text-ink' : 'border-line bg-obsidian-raised text-ink-muted hover:text-ink',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {shown.length === 0 ? (
          !history.offline && (
            <p className="panel p-6 text-sm text-ink-muted">
              {history.loading ? 'Loading your games…' : filter.id === 'all' ? 'No games this season yet.' : `No ${filter.label} games in the loaded matches.`}
            </p>
          )
        ) : (
          <>
            <MatchList matches={shown} selectedId={entry?.gameId ?? null} onSelect={(id) => { setGameId(id); setTpId(null); }} />
            {match && <MatchBanner match={match} analysis={analysis} />}
            <CoachTabs tab={tab} onTab={setTab} />
            {tab === 'video' ? <Suspense fallback={null}><VisionReview game="lol" /></Suspense> : tab === 'overview' ? (
              <>
                {loading && <p className="text-[13px] text-ink-muted">Loading timeline…</p>}
                {analysis && (
                  <>
                    <TurningPointCards points={analysis.turningPoints} selectedId={selectedTp} onSelect={setTpId} estimated={analysis.source === 'estimate'} />
                    <AdvantageChart analysis={analysis} selectedTpId={selectedTp} onSelectTp={setTpId} />
                  </>
                )}
                {match && match.roster.length > 0 && <Roster match={match} />}
                {coachConfigured && <CoachInsightPanel gameId={entry?.gameId ?? null} demo={false} />}
              </>
            ) : entry && (
              <Suspense fallback={null}>
                <LolCoach key={entry.gameId} match={{ gameId: String(entry.gameId), platform: entry.platformId || null, participantId: entry.participantId, championId: entry.championId || null }} tab={tab} onTab={setTab} />
              </Suspense>
            )}
          </>
        )}
        {!history.offline && (history.more || history.loading) && history.matches.length > 0 && (
          <button
            type="button"
            disabled={history.loading}
            onClick={() => void history.loadMore()}
            className="panel w-full py-2.5 text-[13.5px] font-semibold text-ink-body transition hover:text-ink disabled:opacity-60"
          >
            {history.loading ? 'Loading matches…' : 'Load more matches'}
          </button>
        )}
      </div>
    </div>
  );
}

/** Both teams of the selected game; any other player opens their profile (Match Insight from there). */
function Roster({ match }: { match: MatchSummary }) {
  const dd = useDDragon();
  const teams = [100, 200].map((id) => ({ id, win: match.teams.find((t) => t.teamId === id)?.win, players: match.roster.filter((r) => r.teamId === id) }));
  const open = (r: RosterEntry) => {
    const [gameName, tag] = r.name.includes('#') ? r.name.split('#') : [r.name, r.tagLine ?? ''];
    if (gameName && tag) openPlayer({ gameName, tagLine: tag });
  };
  return (
    <section className="panel grid grid-cols-2 gap-4 px-4 py-4" aria-label="Players">
      {teams.map((t) => (
        <div key={t.id}>
          <p className={cx('mb-2 font-display text-[14px] font-bold', t.win ? 'text-status-success-text' : 'text-status-danger-text')}>
            {t.win ? 'Victory' : 'Defeat'} <span className="font-normal text-ink-muted">· {t.id === 100 ? 'Blue side' : 'Red side'}</span>
          </p>
          <ul className="flex flex-col gap-1.5">
            {t.players.map((r) => {
              const canOpen = !r.isMe && Boolean(r.name) && (r.name.includes('#') || Boolean(r.tagLine));
              const label = r.name.split('#')[0] || dd.championName(r.championId);
              return (
                <li key={r.participantId} className={cx('row-surface flex items-center gap-2.5 px-2.5 py-1.5', r.isMe && 'border border-brand-active/60')}>
                  <DdIcon src={dd.champion(r.championId)?.iconUrl} alt={dd.championName(r.championId)} size={28} />
                  {canOpen ? (
                    <button
                      type="button"
                      onClick={() => open(r)}
                      title={`Open the profile and Match Insight of ${label}`}
                      className="min-w-0 flex-1 truncate text-left text-[13.5px] font-semibold text-ink hover:text-brand-accent"
                    >
                      {label}
                    </button>
                  ) : (
                    <span className={cx('min-w-0 flex-1 truncate text-[13.5px] font-semibold', r.isMe ? 'text-brand-soft' : 'text-ink')}>{label}</span>
                  )}
                  <span className="num text-[13px] text-ink-body">
                    {r.kills}/<span className="text-status-danger-text">{r.deaths}</span>/{r.assists}
                  </span>
                  <span className="num w-14 text-right text-[12px] text-ink-muted">{(r.damage / 1000).toFixed(1)}k</span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
