import { useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import ChampionsTab from '../components/champions/ChampionsTab';
import TierListTab from '../components/champions/TierListTab';
import LiveDraft from '../components/livedraft/LiveDraft';
import LiveGameTab from '../components/livegame/LiveGameTab';
import RiotStatus from '../components/RiotStatus';
import { useLcu } from '../context/LcuContext';
import { cx } from '../lib/cx';
import { useDraftFocus } from '../state/draftFocus';
import { useLiveGameFocus } from '../state/liveGameFocus';
import { useProfileFocus } from '../state/profileFocus';
import { useSearchNav } from '../state/searchNav';
import OverlaysTab from './OverlaysTab';
import ProfileTab from './ProfileTab';

interface LolPageProps {
  onBack: () => void;
}

const TAB_LABEL = { draft: 'Live Draft', live: 'Live Game', tiers: 'Tier List', champions: 'Champions', overlays: 'In-Game Overlays', profile: 'My Profile' } as const;
type Tab = keyof typeof TAB_LABEL;

/**
 * Screen 3: League of Legends. Tabs: Live Draft (the Suggestions / Builds workspace lives in
 * components/livedraft), Tier List, Champions, In-Game Overlays and My Profile.
 */
export default function LolPage({ onBack }: LolPageProps) {
  const lcu = useLcu();
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const t = localStorage.getItem('riftsense:lol-tab');
      return t && (Object.keys(TAB_LABEL) as string[]).includes(t as Tab) ? (t as Tab) : 'draft';
    } catch {
      return 'draft';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('riftsense:lol-tab', tab);
    } catch {
      /* ignore */
    }
  }, [tab]);
  // v2.2.0: loading screen started: show Live Game (win chance + all 10 players).
  const liveFocus = useLiveGameFocus();
  useEffect(() => {
    if (liveFocus > 0) setTab('live');
  }, [liveFocus]);
  // "Match Insight" (Home) or the match-ended toast opens My Profile directly.
  const focus = useProfileFocus();
  useEffect(() => {
    if (focus.token > 0) setTab('profile');
  }, [focus.token]);
  // Loading screen started: show Live Draft, where Pre-Game Scouting of all 10 players is.
  const draftFocus = useDraftFocus();
  useEffect(() => {
    if (draftFocus > 0) setTab('draft');
  }, [draftFocus]);
  // Title bar search: a champion or item opens the Champions tab (ChampionsTab shows the pick).
  const search = useSearchNav();
  useEffect(() => {
    if (search.target?.kind === 'champion' || search.target?.kind === 'lol-item') setTab('champions');
  }, [search.token]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="h-full overflow-y-auto bg-hub-glow px-4 pb-6 pt-5 min-[1150px]:px-8">
      <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            aria-label="Back to hub"
            onClick={onBack}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
          >
            <ChevronLeft size={18} />
          </button>
          <h1 className="font-display text-xl font-bold">League of Legends</h1>

          <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="tablist">
            {(Object.keys(TAB_LABEL) as Tab[]).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cx('rounded-md px-3 py-1 text-[12px] font-semibold transition', tab === id ? 'bg-brand-primary text-white' : 'text-ink-muted hover:text-ink')}
              >
                {TAB_LABEL[id]}
              </button>
            ))}
          </div>

          <div className="ml-auto">
            <RiotStatus status={lcu.status} />
          </div>
        </div>

        {tab === 'profile' ? <ProfileTab /> : tab === 'tiers' ? <TierListTab /> : tab === 'champions' ? <ChampionsTab /> : tab === 'overlays' ? <OverlaysTab /> : tab === 'live' ? <LiveGameTab onOpenOverlaySettings={() => setTab('overlays')} /> : <LiveDraft />}
      </div>
    </div>
  );
}
