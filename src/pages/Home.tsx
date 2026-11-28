import { useMemo, useState } from 'react';
import GameCard from '../components/GameCard';
import PatchHighlights from '../components/PatchHighlights';
import RecentSessions from '../components/RecentSessions';
import StatusStrip from '../components/StatusStrip';
import { useLcu } from '../context/LcuContext';
import { formatRank } from '../lib/rank';
import { GAMES } from '../data/mock';
import { usePatchNotes } from '../services/patchNotes';
import { useMatchHistory } from '../hooks/useMatchHistory';
import { LANE_LABEL, ago, duration, kdaRatio, queueName } from '../lib/matchFormat';
import { openMatchInsight } from '../state/profileFocus';
import { requestCoachInsight } from '../state/coachInsight';
import { requireCoachAccess } from '../coach/paywall';
import type { GameId, GameMeta, Session, View } from '../types';
import type { RankedStats } from '../types/lcu';
import type { MatchSummary } from '../types/match';

const toSession = (m: MatchSummary): Session => ({
  id: String(m.gameId),
  gameId: m.gameId,
  championId: m.championId,
  game: 'lol',
  result: m.win ? 'win' : 'loss',
  title: `${queueName(m)}${LANE_LABEL[m.lane] ? ` • ${LANE_LABEL[m.lane]}` : ''}`,
  subtitle: `${m.win ? 'Victory' : 'Defeat'} • ${duration(m.durationSec)} • ${ago(m.createdAt)}`,
  score: `${m.kills} / ${m.deaths} / ${m.assists}`,
  scoreLabel: `${kdaRatio(m)} KDA`,
});

/** Rank line for a game card: only when the client is connected and the LCU reported a rank. */
function cardRank(id: GameId, connected: boolean, ranked: RankedStats | null): string | undefined {
  if (!connected || !ranked) return undefined;
  if (id === 'lol' && ranked.soloDuo) return formatRank(ranked.soloDuo);
  if (id === 'tft' && ranked.tft) return formatRank(ranked.tft);
  return undefined;
}

interface HomeProps {
  /** Switch the app to another view (LoL / TFT). */
  onNavigate: (view: View) => void;
}

/** Screen 1: Game Hub launcher. */
export default function Home({ onNavigate }: HomeProps) {
  const { status, ranked } = useLcu();
  const connected = status === 'connected';
  // Card with the glowing blue border. Follows hover / keyboard focus; LoL by default.
  const [active, setActive] = useState<GameId>('lol');

  // Real recent games from the League client (empty when it is not running).
  const history = useMatchHistory(5);
  const sessions = useMemo<Session[]>(() => history.matches.slice(0, 3).map(toSession), [history.matches]);
  const lolPatch = usePatchNotes('lol').notes?.patch;
  const strip = {
    patch: lolPatch ? `Patch ${lolPatch} Live` : 'Patch notes loading',
    servers: connected ? 'League client connected' : 'League client not detected',
    online: connected,
    fpsImpact: '0 FPS Drop',
  };

  // "Match Insight": open Screen 5 for that exact game.
  const openInsight = (s: Session) => {
    if (s.game === 'tft' || s.gameId === undefined) {
      onNavigate(s.game === 'tft' ? 'tft' : 'lol');
      return;
    }
    openMatchInsight(s.gameId);
    onNavigate('lol');
    // Coach: without login / package the Paywall window opens; with a package the review is
    // fetched for the game. Not configured -> nothing changes.
    const gameId = s.gameId;
    void requireCoachAccess(() => void requestCoachInsight(gameId, { paywall: false }), 'insight');
  };

  const openGame = (game: GameMeta) => {
    if (game.view) onNavigate(game.view);
  };

  return (
    <div className="flex h-full flex-col">
      <StatusStrip status={strip} />

      <div className="flex-1 overflow-y-auto bg-hub-glow px-8 pb-6 pt-6">
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6">
          {/* 4 symmetrical vertical game cards */}
          <section aria-label="Games" className="grid grid-cols-4 gap-7">
            {GAMES.map((game) => (
              <GameCard
                key={game.id}
                game={game}
                active={active === game.id}
                rank={cardRank(game.id, connected, ranked)}
                clientDetected={game.id === 'lol' && connected}
                onActivate={setActive}
                onOpen={openGame}
              />
            ))}
          </section>

          {/* 65 / 35 split */}
          <div className="grid grid-cols-[65fr_35fr] gap-5">
            <RecentSessions sessions={sessions} onInsight={openInsight} />
            <PatchHighlights changes={[]} />
          </div>
        </div>
      </div>
    </div>
  );
}
