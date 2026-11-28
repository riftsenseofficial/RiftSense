import { Coins } from 'lucide-react';
import type { LiveGame } from '../../types/live';

/** Gold / CS / CS-per-minute line for the "Gold/CS & Jungle Timers" module. */
export default function GoldCsStrip({ game }: { game: LiveGame }) {
  const a = game.active;
  if (!a) return null;
  const minutes = Math.max(1, game.gameTime / 60);
  const csPerMin = a.cs / minutes;
  return (
    <div className="glass-hud flex w-[250px] items-center justify-between rounded-xl px-3 py-2 text-[12px]">
      <span className="flex items-center gap-1.5 font-semibold text-status-warning-text">
        <Coins size={13} />
        <span className="num">{Math.floor(a.currentGold)}g</span>
      </span>
      <span className="text-ink-muted">
        CS <span className="num font-bold text-ink">{a.cs}</span>
      </span>
      <span className="text-ink-muted">
        <span className="num font-bold text-ink">{csPerMin.toFixed(1)}</span>/min
      </span>
    </div>
  );
}
