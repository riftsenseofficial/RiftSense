import FirstRunGuide from './components/FirstRunGuide';
import MatchEndedToast from './components/MatchEndedToast';
import TitleBar, { type SearchSelection } from './components/TitleBar';
import PageErrorBoundary from './components/PageErrorBoundary';
import { useNavigation } from './hooks/useNavigation';
import { useOverlayHotkeySync } from './overlay/hotkeys';
import { useAutoBorderless } from './overlay/windowMode';
import { useFullscreenWarning } from './overlay/fullscreenWarning';
import { useTrayLanguage } from './lib/tray';
import { useHudAutoScale } from './overlay/hudConfig';
import { useVoiceAlerts } from './overlay/voice';
import Home from './pages/Home';
import LolPage from './pages/LolPage';
import PlayerPage from './pages/PlayerPage';
import { useLoadingScreenAutoOpen } from './scouting/autoOpen';
import { ScoutingWatcher } from './scouting/useScoutingWatcher';
import TftPage from './pages/TftPage';
import { openPlayer, openSearchTarget } from './state/searchNav';
import UpdateBanner from './updater/UpdateBanner';

export default function App() {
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
  // Champion select over, loading screen starts: open Live Game (all 10 players) + the overlay.
  useLoadingScreenAutoOpen(() => nav.navigate('lol'));

  // Title bar search: hand the pick to the page that shows it, then switch to that page.
  const onSelect = (s: SearchSelection) => {
    if (s.type === 'player') {
      openPlayer(s.player);
      nav.navigate('player');
      return;
    }
    openSearchTarget(s.target);
    nav.navigate(s.target.kind === 'champion' || s.target.kind === 'lol-item' ? 'lol' : 'tft');
  };

  return (
    <div className="flex h-full flex-col bg-obsidian">
      <TitleBar
        canBack={nav.canBack}
        canForward={nav.canForward}
        onBack={nav.back}
        onForward={nav.forward}
        onHome={goHome}
        onRefresh={() => window.location.reload()}
        onSelect={onSelect}
      />
      <main className="min-h-0 flex-1">
        <PageErrorBoundary resetKey={nav.view} onHome={goHome}>
          {nav.view === 'home' && <Home onNavigate={nav.navigate} />}
          {nav.view === 'lol' && <LolPage onBack={goHome} />}
          {nav.view === 'tft' && <TftPage onBack={goHome} />}
          {nav.view === 'player' && <PlayerPage onBack={nav.canBack ? nav.back : goHome} />}
        </PageErrorBoundary>
      </main>
      <MatchEndedToast onOpen={() => nav.navigate('lol')} />
      <UpdateBanner auto />
      <ScoutingWatcher />
      <FirstRunGuide />
    </div>
  );
}
