import { GraduationCap } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { splashUrl } from '../components/brand/SceneArt';
import PageShell from '../components/shell/PageShell';
import { openMatchInsight } from '../state/profileFocus';
import type { View } from '../types';

const PersonalCoach = lazy(() => import('../components/personalcoach/PersonalCoach'));

/** Personal coach for League. The TFT one is a tab of the TFT Hub. */
export default function CoachPage({ onNavigate }: { onNavigate: (v: View) => void }) {
  return (
    <PageShell art={{ game: 'lol', src: splashUrl('Ryze') }} Icon={GraduationCap} title="Personal coach" subtitle="Learns from your finished matches, remembers them and tells you what it is based on." wide>
      <Suspense fallback={null}>
        <PersonalCoach game="lol" onOpenMatch={(id) => { openMatchInsight(id); onNavigate('history'); }} />
      </Suspense>
    </PageShell>
  );
}
