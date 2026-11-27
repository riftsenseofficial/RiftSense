import { useEffect, useMemo, useState } from 'react';
import AdvantageChart from '../components/profile/AdvantageChart';
import MatchBanner from '../components/profile/MatchBanner';
import MatchList from '../components/profile/MatchList';
import ProfileSidebar from '../components/profile/ProfileSidebar';
import TurningPointCards from '../components/profile/TurningPointCards';
import CoachInsightPanel from '../components/coach/CoachInsightPanel';
import { coachConfigured } from '../coach/config';
import { useLcu } from '../context/LcuContext';
import { summarizeMatches } from '../engine/profileStats';
import { useMatchAnalysis } from '../hooks/useMatchAnalysis';
import { useMatchHistory } from '../hooks/useMatchHistory';
import { useProfileFocus } from '../state/profileFocus';

/**
 * Screen 5: My Profile + Post-Match AI Review.
 *   left 26%  identity, rank, win-rate ring, top champions
 *   right 74% match picker, Victory/Defeat banner, 3 turning points, gold/CS advantage chart
 */
export default function ProfileTab() {
  const lcu = useLcu();
  const history = useMatchHistory();
  const focus = useProfileFocus();
  const [gameId, setGameId] = useState<number | null>(null);
  const [tpId, setTpId] = useState<string | null>(null);

  // "AI Match Insight" / toast asked for a specific game (or the latest one).
  useEffect(() => {
    if (focus.token === 0) return;
    setGameId(focus.gameId ?? history.matches[0]?.gameId ?? null);
    setTpId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus.token]);

  const entry = history.matches.find((m) => m.gameId === gameId) ?? history.matches[0] ?? null;
  const tier = lcu.ranked?.soloDuo?.tier ?? (history.isDemo ? 'Emerald' : null);
  const { match, analysis, loading } = useMatchAnalysis(entry, !history.isDemo, tier);
  const stats = useMemo(() => summarizeMatches(history.matches), [history.matches]);

  const selectedTp = tpId ?? analysis?.turningPoints[0]?.id ?? null;

  return (
    <div className="grid grid-cols-[26fr_74fr] items-start gap-5">
      <ProfileSidebar summoner={lcu.summoner} rank={lcu.ranked?.soloDuo ?? null} stats={stats} demo={history.isDemo} />

      <div className="flex min-w-0 flex-col gap-4">
        {history.isDemo && (
          <p className="rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-[12px] text-status-warning-text">
            Demo data: the League client is not connected. Start League and your real games appear here.
          </p>
        )}
        {history.error && <p className="rounded-lg border border-status-danger/40 bg-obsidian-card px-3 py-2 text-[12px] text-status-danger-text">{history.error}</p>}

        {history.matches.length === 0 ? (
          <p className="panel p-6 text-sm text-ink-muted">{history.loading ? 'Loading your recent games…' : 'No recent games found.'}</p>
        ) : (
          <>
            <MatchList matches={history.matches} selectedId={entry?.gameId ?? null} onSelect={(id) => { setGameId(id); setTpId(null); }} />
            {match && <MatchBanner match={match} analysis={analysis} />}
            {loading && <p className="text-[12px] text-ink-muted">Loading timeline…</p>}
            {analysis && (
              <>
                <TurningPointCards points={analysis.turningPoints} selectedId={selectedTp} onSelect={setTpId} estimated={analysis.source === 'estimate'} />
                <AdvantageChart analysis={analysis} selectedTpId={selectedTp} onSelectTp={setTpId} />
              </>
            )}
            {coachConfigured && <CoachInsightPanel gameId={entry?.gameId ?? null} demo={history.isDemo} />}
          </>
        )}
      </div>
    </div>
  );
}
