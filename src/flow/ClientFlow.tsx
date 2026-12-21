import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import App from '../App';
import { RsMark } from '../components/brand/RsIcons';
import type { GameId } from '../types';
import { setActiveGame, signOutClient, unlinkRiotAccount, useActiveGame, useRiotLink, useSessionState } from './clientFlow';
import GameSelectScreen from './GameSelectScreen';
import LoginScreen from './LoginScreen';
import { shouldForgetSession } from './remember';
import RiotLinkScreen from './RiotLinkScreen';

/**
 * v3.0 client flow (root of the main window):
 *   1. Login (Supabase)  ->  2. choose a game  ->  3. link the Riot account for that game  ->  the game's dashboard.
 * Switching to another game in the sidebar runs steps 2-3 for that game when it isn't linked yet.
 */
export default function ClientFlow() {
  const session = useSessionState();
  const game = useActiveGame();
  const userId = session.status === 'signed_in' ? (session.user?.id ?? null) : null;
  const userName = session.status === 'signed_in' ? (session.user?.email?.split('@')[0] ?? null) : null;
  const link = useRiotLink(userId, game);
  // Game picked in this run of the picker but not linked yet (so "Change game" can go back).
  const [relink, setRelink] = useState<GameId | null>(null);

  // "Remember me" off: a new start of the client signs out first.
  useEffect(() => {
    if (shouldForgetSession()) void signOutClient();
  }, []);

  if (session.status === 'loading') {
    return (
      <div data-tauri-drag-region className="flex h-full flex-col items-center justify-center gap-5 bg-obsidian">
        <RsMark size={56} />
        <Loader2 size={20} className="animate-spin text-brand-accent" />
      </div>
    );
  }

  if (session.status === 'signed_out') return <LoginScreen />;

  if (!game || game === 'cs2') {
    return (
      <GameSelectScreen
        user={userName}
        onPick={(g) => {
          setRelink(null);
          setActiveGame(g);
        }}
      />
    );
  }

  if (!link || relink === game) {
    return (
      <RiotLinkScreen
        key={game}
        game={game}
        userId={userId}
        user={userName}
        onBack={() => {
          setRelink(null);
          setActiveGame(null);
        }}
        onLinked={() => setRelink(null)}
      />
    );
  }

  return (
    <App
      game={game}
      link={link}
      onSwitchGame={(g) => setActiveGame(g)}
      onChangeRiot={() => {
        unlinkRiotAccount(userId, game);
        setRelink(game);
      }}
      onSignOut={() => void signOutClient()}
    />
  );
}
