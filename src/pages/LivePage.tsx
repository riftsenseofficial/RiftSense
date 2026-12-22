import { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';
import LiveDraft from '../components/livedraft/LiveDraft';
import LiveGameTab from '../components/livegame/LiveGameTab';
import { splashUrl } from '../components/brand/SceneArt';
import PageShell, { saveTab, savedTab } from '../components/shell/PageShell';
import { useLcu } from '../context/LcuContext';
import { useDraftFocus } from '../state/draftFocus';
import { useLiveGameFocus } from '../state/liveGameFocus';
import type { View } from '../types';

type Tab = 'draft' | 'live';
const TABS: readonly Tab[] = ['draft', 'live'];
const KEY = 'riftsense:live-tab';
const IN_GAME = new Set(['GameStart', 'InProgress', 'Reconnect']);

/**
 * v2.3.0 Live Game: Live Draft (champion select: picks, bans, runes, builds) and Live Game
 * (loading screen / in game: win chance, all 10 players, overlay panel). Follows the client:
 * champion select opens Live Draft, the loading screen opens Live Game.
 */
export default function LivePage({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { gameflow } = useLcu();
  const [tab, setTabState] = useState<Tab>(() =>
    gameflow === 'ChampSelect' ? 'draft' : IN_GAME.has(gameflow) ? 'live' : savedTab(KEY, TABS, 'draft'),
  );
  const setTab = (t: Tab) => {
    setTabState(t);
    saveTab(KEY, t);
  };

  const liveFocus = useLiveGameFocus();
  useEffect(() => {
    if (liveFocus > 0) setTab('live');
  }, [liveFocus]);
  const draftFocus = useDraftFocus();
  useEffect(() => {
    if (draftFocus > 0) setTab('draft');
  }, [draftFocus]);
  // Entering champion select while this page is open: show the draft.
  useEffect(() => {
    if (gameflow === 'ChampSelect') setTab('draft');
  }, [gameflow]);

  return (
    <PageShell
      art={{ game: 'lol', src: splashUrl('Yasuo') }}
      Icon={Radio}
      title="Live Game"
      subtitle="Champion select help, then every player of your match and your overlays."
      tabs={[
        { id: 'draft', label: 'Live Draft', tag: gameflow === 'ChampSelect' ? 'NOW' : null },
        { id: 'live', label: 'Live Game', tag: IN_GAME.has(gameflow) ? 'LIVE' : null },
      ]}
      tab={tab}
      onTab={setTab}
    >
      {tab === 'live' ? <LiveGameTab onOpenOverlaySettings={() => onNavigate('overlays')} /> : <LiveDraft />}
    </PageShell>
  );
}
