import { Layers } from 'lucide-react';
import { splashUrl } from '../components/brand/SceneArt';
import PageShell from '../components/shell/PageShell';
import OverlaysTab from './OverlaysTab';

/** v2.3.0 Overlay & Voice: every in-game overlay module, hotkeys, presets and Voice Alerts. */
export default function OverlayVoicePage() {
  return (
    <PageShell art={{ game: 'lol', src: splashUrl('LeeSin') }} Icon={Layers} title="Overlay & Voice" subtitle="Choose what shows in game, test it, and set up spoken alerts." wide>
      <OverlaysTab />
    </PageShell>
  );
}
