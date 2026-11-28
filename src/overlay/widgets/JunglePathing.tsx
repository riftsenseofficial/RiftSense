import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtClock } from '../../engine/liveGameEngine';
import { cx } from '../../lib/cx';
import type { LiveGame } from '../../types/live';
import {
  CAMPS,
  CAMP_LABEL,
  CAMP_SHORT,
  campStatus,
  fullClearRoute,
  minimapRect,
  nextOnRoute,
  toMinimap,
  useJungleTracker,
  type CampStatus,
} from '../jungle';
import { useOverlaySettings } from '../settings';

function useViewport() {
  const [v, setV] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setV({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return v;
}

/** Sample clears for "Test live on screen": three camps of the route already taken. */
function previewCleared(route: string[], now: number): Record<string, number> {
  return Object.fromEntries(route.slice(0, 3).map((id, i) => [id, now - 40 + i * 12]));
}

/**
 * Jungle Pathing on the minimap. Drawn in a square that sits exactly over League's minimap
 * (calibrated in the Overlays tab), for the whole match: full-clear route of your side with the
 * next camp highlighted, and first-spawn / respawn countdowns on each camp.
 */
export default function JunglePathing({ game, preview }: { game: LiveGame; preview: boolean }) {
  const settings = useOverlaySettings();
  const view = useViewport();
  const nextRef = useRef<string | null>(null);
  const tracked = useJungleTracker(preview ? null : game, nextRef);

  const me = game.active;
  const team: 'ORDER' | 'CHAOS' | null = me?.team === 'ORDER' ? 'ORDER' : me?.team === 'CHAOS' ? 'CHAOS' : null;
  const myPlayer = game.players.find((p) => p.isActive);
  const isJungler = preview || myPlayer?.position === 'JUNGLE';
  const route = useMemo(() => (team ? fullClearRoute(team, settings.jungleStart) : []), [team, settings.jungleStart]);

  const now = game.gameTime;
  const cleared = preview ? previewCleared(route, now) : tracked;
  const statuses = new Map<string, CampStatus>();
  for (const c of CAMPS) {
    // Enemy camps: no data to time them. Test mode shows all 12 + Scuttles to line up the minimap.
    if (!preview && c.side !== team && c.side !== 'RIVER') continue;
    statuses.set(c.id, campStatus(c, now, cleared[c.id], settings.campTimers));
  }
  const next = isJungler ? nextOnRoute(route, statuses) : null;
  nextRef.current = next;

  if (!team) return null;
  const rect = minimapRect(settings.minimap, view.w, view.h);
  const pt = (id: string) => {
    const c = CAMPS.find((x) => x.id === id)!;
    return toMinimap(c.x, c.y, rect.size, settings.minimap.inset);
  };
  // Numbers = position in the full clear; the line runs from the next camp to the end of the clear.
  const ordered = isJungler ? route : [];
  const startIdx = next ? Math.max(0, route.indexOf(next)) : 0;
  const points = ordered.slice(startIdx).map(pt);
  const dot = Math.max(9, Math.round(rect.size * 0.045));
  const clearKey = settings.actionHotkeys['jungle:clear'];
  const nextCamp = next ? CAMPS.find((c) => c.id === next) : undefined;
  const nextStatus = next ? statuses.get(next) : undefined;

  return (
    <div className="pointer-events-none fixed" style={{ left: rect.left, top: rect.top, width: rect.size, height: rect.size }}>
      {/* Calibration frame: shown while testing so it can be lined up with the real minimap. */}
      {preview && <div className="absolute inset-0 rounded-sm outline-dashed outline-2 outline-brand-accent" />}

      {nextCamp && (
        <div className="glass-hud absolute bottom-full right-0 mb-2 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] text-ink-body">
          Next: <b className="text-ink">{CAMP_LABEL[nextCamp.kind]}</b>
          {nextStatus && nextStatus.phase !== 'up' && <span className="num ml-1 text-status-warning-text">in {fmtClock(nextStatus.secondsUntil)}</span>}
          {clearKey && <span className="ml-1.5 text-ink-muted">· {clearKey} = cleared</span>}
        </div>
      )}

      <svg width={rect.size} height={rect.size} className="absolute inset-0 overflow-visible">
        {points.length > 1 && (
          <polyline
            points={points.map((p) => `${p.px},${p.py}`).join(' ')}
            fill="none"
            stroke="#38BDF8"
            strokeOpacity={0.85}
            strokeWidth={Math.max(1.5, rect.size / 160)}
            strokeDasharray="5 4"
            strokeLinejoin="round"
          />
        )}
      </svg>

      {[...statuses.values()].map((s) => {
        const { px, py } = toMinimap(s.camp.x, s.camp.y, rect.size, settings.minimap.inset);
        const order = ordered.indexOf(s.camp.id);
        const isNext = s.camp.id === next;
        return (
          <div key={s.camp.id} className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center" style={{ left: px, top: py }}>
            <span
              title={CAMP_LABEL[s.camp.kind]}
              className={cx(
                'flex items-center justify-center rounded-full border text-[9px] font-bold leading-none',
                isNext && 'animate-pulse ring-2 ring-brand-accent',
                s.phase === 'up' ? 'border-status-success bg-status-success/80 text-white' : 'border-line-strong bg-obsidian/85 text-ink-muted',
              )}
              style={{ width: dot, height: dot }}
            >
              {order >= 0 ? order + 1 : CAMP_SHORT[s.camp.kind]}
            </span>
            {s.phase !== 'up' && (
              <span
                className={cx(
                  'num mt-0.5 rounded bg-obsidian/85 px-1 text-[10px] font-bold leading-tight',
                  s.secondsUntil <= 15 ? 'text-status-warning-text' : 'text-ink-body',
                )}
              >
                {fmtClock(s.secondsUntil)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
