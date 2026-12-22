import { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import ChampionsTab from '../components/champions/ChampionsTab';
import TierListTab from '../components/champions/TierListTab';
import { splashUrl } from '../components/brand/SceneArt';
import PageShell, { saveTab, savedTab } from '../components/shell/PageShell';
import { useSearchNav } from '../state/searchNav';

type Tab = 'tiers' | 'champions';
const TABS: readonly Tab[] = ['tiers', 'champions'];
const KEY = 'riftsense:champions-tab';

/** v2.3.0 Tier List & Champions: the live meta tier list and the champion / item browser. */
export default function ChampionsPage() {
  const [tab, setTabState] = useState<Tab>(() => savedTab(KEY, TABS, 'tiers'));
  const setTab = (t: Tab) => {
    setTabState(t);
    saveTab(KEY, t);
  };
  // Header search: a champion or item opens the Champions tab (ChampionsTab shows the pick).
  const search = useSearchNav();
  useEffect(() => {
    if (search.target?.kind === 'champion' || search.target?.kind === 'lol-item') setTab('champions');
  }, [search.token]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <PageShell
      art={{ game: 'lol', src: splashUrl('Ahri') }}
      Icon={BarChart3}
      title="Tier List & Champions"
      subtitle="Best champions this patch by role. Open one for runes, item build and counters."
      tabs={[
        { id: 'tiers', label: 'Tier List' },
        { id: 'champions', label: 'Champions & Items' },
      ]}
      tab={tab}
      onTab={setTab}
      wide
    >
      {tab === 'champions' ? <ChampionsTab /> : <TierListTab />}
    </PageShell>
  );
}
