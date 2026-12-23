import { useAccountBoot } from './coach/useAccountBoot';
import { useIntelligenceSync } from './intelligence/app/useIntelligenceSync';
import { useGameDataSync } from './intelligence/app/useGameData';
import FirstRunGuide from './components/FirstRunGuide';
import MatchEndedToast from './components/MatchEndedToast';
import TitleBar, { type SearchSelection } from './components/TitleBar';
import Sidebar from './components/shell/Sidebar';
import SquadRail from './components/shell/SquadRail';
import PageErrorBoundary from './components/PageErrorBoundary';
import { useNavigation } from './hooks/useNavigation';
import { useNotificationFeed, useNotificationPopups } from './hooks/useNotificationFeed';
import { useOverlayHotkeySync } from './overlay/hotkeys';
import { useAutoBorderless } from './overlay/windowMode';
import { useFullscreenWarning } from './overlay/fullscreenWarning';
import { useTrayLanguage } from './lib/tray';
import { useHudAutoScale } from './overlay/hudConfig';
import { useVoiceAlerts } from './overlay/voice';
import ChampionsPage from './pages/ChampionsPage';
import CoachPage from './pages/CoachPage';
import HistoryPage from './pages/HistoryPage';
import GameDashboard from './pages/GameDashboard';
import type { RiotLink } from './flow/flowState';
import { gameOfView } from './flow/gameNav';
import type { GameId } from './types';
import { useEffect, useRef } from 'react';
import LivePage from './pages/LivePage';
import OverlayVoicePage from './pages/OverlayVoicePage';
import PlayerPage from './pages/PlayerPage';
import SettingsPage from './pages/SettingsPage';
import { useLoadingScreenAutoOpen } from './scouting/autoOpen';
import { ScoutingWatcher } from './scouting/useScoutingWatcher';
import TftPage from './pages/TftPage';
import ValorantPage from './pages/ValorantPage';
import { openPlayer, openSearchTarget } from './state/searchNav';
import VoiceHost from './voicecoach/VoiceHost';
import UpdateBanner from './updater/UpdateBanner';

interface AppProps {
  /** Game chosen in the client flow (src/flow/ClientFlow.tsx). */
  game: GameId;
  /** Riot account linked to that game. */
  link: RiotLink;
  onSwitchGame: (game: GameId) => void;
  onChangeRiot: () => void;
  onSignOut: () => void;
}

export default function App({ game, link, onSwitchGame, onChangeRiot, onSignOut }: AppProps) {
  const nav = useNavigation('home');
  // Per-module overlay hotkeys (Alt+Shift+1..4 by default) work in game, even when this tab is closed.
  useOverlayHotkeySync();
  // League in exclusive Fullscreen hides every overlay: switch it to Borderless (setting, on by default).
  useAutoBorderless();
  // v2.1.0: warn when League runs in exclusive Fullscreen (overlays can't draw over it).
  useFullscreenWarning();
  // v2.1.0: tray menu (X hides to the tray) follows the app language.
  useTrayLanguage();
  // Skill Recommendations: League's HUD Scale straight from Config\game.cfg.
  useHudAutoScale();
  // v2.2.0 Voice Alerts: Dragon / Baron in 30 s and urgent item changes, spoken by the local Windows voice.
  useVoiceAlerts();
  const goHome = () => nav.navigate('home');
  // v3.0: a page of another game (search result, loading screen, notification) switches the game too.
  const pageGame = gameOfView(nav.view);
  const firstPage = useRef(true);
  useEffect(() => {
    const first = firstPage.current;
    firstPage.current = false;
    if (!pageGame || pageGame === game) return;
    // A page remembered from another game on start: open this game's dashboard instead.
    if (first) nav.navigate('home');
    else onSwitchGame(pageGame);
  }, [pageGame]); // eslint-disable-line react-hooks/exhaustive-deps
  const switchGame = (g: GameId) => {
    try {
      sessionStorage.setItem('riftsense:view', 'home');
      localStorage.setItem('riftsense:view', 'home');
    } catch {
      /* ignore */
    }
    nav.navigate('home');
    onSwitchGame(g);
  };
  // RiftSense Intelligence: own finished matches -> local coaching memory (no UI, never during a game).
  useIntelligenceSync();
  // Published game data (patches, sets) without a new version of the app.
  useGameDataSync();
  // v2.5.0: profile saved -> Dashboard, Riot ID from the League client, local match history.
  useAccountBoot(goHome);
  // The client follows the match in order: champion select -> Live Draft, loading screen -> Live Game
  // (all 10 players) + the in-game overlay, game over -> overlay hides, match review card.
  useLoadingScreenAutoOpen(() => nav.navigate('live'));

  // v2.6.0: the bell in the header (updates, match reviews, champion select, broken hotkeys).
  useNotificationFeed(nav.navigate);
  // ... and each new bell entry pops up as a short card (it used to only raise the counter).
  useNotificationPopups();

  // Title bar search: hand the pick to the page that shows it, then switch to that page.
  const onSelect = (s: SearchSelection) => {
    if (s.type === 'player') {
      openPlayer(s.player);
      nav.navigate('player');
      return;
    }
    openSearchTarget(s.target);
    nav.navigate(s.target.kind === 'champion' || s.target.kind === 'lol-item' ? 'champions' : 'tft');
  };

  return (
    <div className="flex h-full bg-obsidian">
      {/* v3.0: one sidebar for every page, with the game switcher and the entries of the chosen game. */}
      <Sidebar view={nav.view} game={game} onNavigate={nav.navigate} onSwitchGame={switchGame} onSignOut={onSignOut} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TitleBar
          view={nav.view}
          onNavigate={nav.navigate}
          canBack={nav.canBack}
          canForward={nav.canForward}
          onBack={nav.back}
          onForward={nav.forward}
          onHome={goHome}
          onRefresh={() => window.location.reload()}
          onSelect={onSelect}
        />
        <div className="flex min-h-0 flex-1">
          <main className="min-w-0 flex-1">
            <PageErrorBoundary resetKey={nav.view} onHome={goHome}>
              {nav.view === 'home' && <GameDashboard game={game} link={link} onNavigate={nav.navigate} onChangeRiot={onChangeRiot} />}
              {(nav.view === 'live' || nav.view === 'lol') && <LivePage onNavigate={nav.navigate} />}
              {nav.view === 'champions' && <ChampionsPage />}
              {nav.view === 'history' && <HistoryPage />}
              {nav.view === 'coach' && <CoachPage onNavigate={nav.navigate} />}
              {nav.view === 'overlays' && <OverlayVoicePage />}
              {nav.view === 'settings' && <SettingsPage onNavigate={nav.navigate} />}
              {nav.view === 'tft' && <TftPage onBack={goHome} />}
              {nav.view === 'valorant' && <ValorantPage />}
              {nav.view === 'player' && <PlayerPage onBack={nav.canBack ? nav.back : goHome} />}
            </PageErrorBoundary>
          </main>
          {nav.view !== 'home' && game === 'lol' && <SquadRail onNavigate={nav.navigate} />}
        </div>
      </div>
      <MatchEndedToast onOpen={() => nav.navigate('history')} />
      <UpdateBanner auto />
      <ScoutingWatcher />
      <FirstRunGuide />
      <VoiceHost game={game} onNavigate={nav.navigate} />
    </div>
  );
}
