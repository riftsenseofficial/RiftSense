import { History } from 'lucide-react';
import PromoBanner from '../components/home/PromoBanner';
import { splashUrl } from '../components/brand/SceneArt';
import PageShell from '../components/shell/PageShell';
import ProfileTab from './ProfileTab';

/** v2.3.0 Match History: this season's games, Match Insight, turning points and the gold chart. */
export default function HistoryPage() {
  return (
    <PageShell art={{ game: 'lol', src: splashUrl('Jinx') }} Icon={History} title="Match History" subtitle="Your games this season. Pick one for its review, turning points and gold curve." wide>
      <ProfileTab />
      <div className="mt-4">
        <PromoBanner />
      </div>
    </PageShell>
  );
}
