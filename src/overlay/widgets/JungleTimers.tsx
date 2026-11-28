import { useEffect, useState } from 'react';
import { cx } from '../../lib/cx';
import type { LiveGame } from '../../types/live';
import { useGameMarks } from '../gameMarks';
import { CAMPS, CAMP_LABEL, CAMP_SHORT, minimapRect, timersFor, toMinimap } from '../jungle';
import { fmt } from '../liveData';
import { useOverlaySettings } from '../settings';
import { useOverlayInfo } from '../useOverlayFeed';

function useViewport() {
  const [v, setV] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setV({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return v;
}

/**
 * Jungle Timers on the minimap, for every role: all 12 camps and both Scuttlers. First spawns
 * come from the game clock (exact). League tells apps nothing about camp kills, so a respawn
 * starts when the camp is marked: Alt+O, then a click on the camp (a 2nd click takes it back).
 * Uses the same minimap calibration as Jungle Pathing.
 */
export default function JungleTimers({ game, preview }: { game: LiveGame; preview: boolean }) {
  const settings = useOverlaySettings();
  const info = useOverlayInfo();
  const view = useViewport();
  const { marks, toggle } = useGameMarks('riftsense:jungleTimers', preview ? undefined : game.gameTime);
  if (game.mapNumber && game.mapNumber !== 11) return null;
  const now = game.gameTime;
  const rect = minimapRect(settings.minimap, view.w, view.h);
  const interactive = !info.clickThrough;
  const dot = Math.max(16, Math.round(rect.size * 0.075));

  return (
    <div className="pointer-events-none fixed" style={{ left: rect.left, top: rect.top, width: rect.size, height: rect.size }}>
      {preview && <div className="absolute inset-0 rounded-sm outline-dashed outline-2 outline-brand-accent" />}
      {CAMPS.map((c, i) => {
        const t = timersFor(c.kind, settings.campTimers);
        const cleared = preview && i % 4 === 1 ? now - 30 : marks[c.id];
        const at = cleared !== undefined ? cleared + t.respawn : t.first;
        const left = at - now;
        const { px, py } = toMinimap(c.x, c.y, rect.size, settings.minimap.inset);
        const soon = left > 0 && left <= 30;
        return (
          <button
            key={c.id}
            type="button"
            disabled={!interactive}
            title={`${CAMP_LABEL[c.kind]}: ${left > 0 ? `spawns in ${fmt(left)}` : 'up'}${interactive ? ' · click when cleared' : ''}`}
            onClick={() => toggle(c.id, cleared !== undefined ? cleared + t.respawn : undefined)}
            className={cx(
              'num absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border font-bold leading-none',
              left > 0 ? (soon ? 'border-status-warning bg-black/75 text-status-warning-text' : 'border-white/30 bg-black/70 text-white') : 'border-status-success/70 bg-status-success/25 text-status-success-text',
              c.kind === 'scuttle' && 'border-[#60A5FA]/80',
              interactive && 'pointer-events-auto cursor-pointer',
            )}
            style={{ left: px, top: py, minWidth: dot, height: dot, padding: '0 3px', fontSize: Math.max(9, dot * 0.5) }}
          >
            {left > 0 ? (left >= 60 ? fmt(left) : Math.ceil(left)) : CAMP_SHORT[c.kind]}
          </button>
        );
      })}
    </div>
  );
}
