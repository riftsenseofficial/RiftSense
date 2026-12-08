import { useEffect, useState } from 'react';
import { cx } from '../../lib/cx';
import type { LiveGame, Objective } from '../../types/live';
import { useGameMarks } from '../gameMarks';
import { CAMPS, CAMP_LABEL, minimapRect, timersFor, toMinimap } from '../jungle';
import { fmt } from '../liveData';
import { useOverlaySettings } from '../settings';
import { useOverlayInfo } from '../useOverlayFeed';
import { CampIcon, ObjectiveIcon, RingTimer, TimerText, clock, timerState } from './hudKit';

function useViewport() {
  const [v, setV] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setV({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return v;
}

const OBJ_ORDER: Objective['kind'][] = ['Dragon', 'Elder Dragon', 'Baron', 'Herald', 'Voidgrubs'];
const OBJ_LABEL: Record<Objective['kind'], string> = { Dragon: 'Dragon', 'Elder Dragon': 'Elder', Baron: 'Baron', Herald: 'Herald', Voidgrubs: 'Grubs' };
export const OBJ_COLOR: Record<Objective['kind'], string> = { Dragon: '#F97316', 'Elder Dragon': '#E9D5FF', Baron: '#A855F7', Herald: '#C084FC', Voidgrubs: '#818CF8' };
/** Length of a full ring (respawn / first-spawn window), seconds. */
export const OBJ_RESPAWN: Record<Objective['kind'], number> = { Dragon: 300, 'Elder Dragon': 360, Baron: 360, Herald: 360, Voidgrubs: 240 };

/** Compact objective cards right above the minimap: icon, tabular countdown, gold-orange at 15 s, READY. */
function ObjectiveStrip({ objectives, now, left, top, width, alignRight }: { objectives: Objective[]; now: number; left: number; top: number; width: number; alignRight: boolean }) {
  const list = objectives
    .filter((o) => o.status !== 'expired')
    .sort((a, b) => OBJ_ORDER.indexOf(a.kind) - OBJ_ORDER.indexOf(b.kind));
  if (!list.length) return null;
  return (
    <div className="pointer-events-none fixed" style={{ left, top, width, transform: 'translateY(-100%)' }}>
      <div className={cx('flex flex-nowrap gap-1.5 pb-2', alignRight ? 'justify-end' : 'justify-start')}>
        {list.map((o) => {
          const until = o.spawnAt !== null ? o.spawnAt - now : null;
          const taken = o.status === 'taken';
          const ready = o.status === 'up' || (!taken && until !== null && until <= 0);
          const state = taken ? 'idle' : ready ? 'ready' : until !== null ? timerState(until) : 'idle';
          return (
            <div
              key={o.kind}
              data-state={state}
              title={`${o.kind}${o.detail ? ` · ${o.detail}` : ''}`}
              className={cx('rs-card flex min-w-[60px] shrink-0 flex-col gap-0.5 px-2 py-1.5', taken && 'opacity-60')}
            >
              <div className="flex items-center gap-1.5">
                {/* v2.2.0: circular countdown around the objective icon */}
                <RingTimer left={taken ? OBJ_RESPAWN[o.kind] : ready ? 0 : (until ?? OBJ_RESPAWN[o.kind])} total={OBJ_RESPAWN[o.kind]} size={24} color={OBJ_COLOR[o.kind]}>
                  <ObjectiveIcon kind={o.kind} size={13} color={OBJ_COLOR[o.kind]} />
                </RingTimer>
                <span className="text-[13px] leading-none">
                  {taken ? (
                    <span className="text-[10px] font-bold uppercase tracking-wide text-[#94A3B8]">Taken</span>
                  ) : ready ? (
                    <TimerText left={0} />
                  ) : until !== null ? (
                    <TimerText left={until} />
                  ) : (
                    <span className="rs-num font-bold text-[#94A3B8]">–:––</span>
                  )}
                </span>
              </div>
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#9CA3AF]">{OBJ_LABEL[o.kind]}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Jungle & Objective Timers, for every role.
 *  - On the minimap: a compact chip per camp (all 12 + both Scuttlers) with the camp icon and its
 *    countdown, gold-orange in the last 15 s, green when up. First spawns come from the game clock
 *    (exact). League tells apps nothing about camp kills, so a respawn starts when the camp is
 *    marked: Alt+O, then a click on the camp (a 2nd click takes it back).
 *  - Above the minimap: Dragon / Baron / Herald / Grubs cards from the Live Client objective data.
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
  const chipH = Math.max(16, Math.round(rect.size * 0.075));
  const font = Math.max(9, Math.round(chipH * 0.56));
  const icon = Math.max(9, Math.round(chipH * 0.62));

  return (
    <>
      <ObjectiveStrip
        objectives={game.objectives}
        now={now}
        left={rect.left}
        top={rect.top}
        width={rect.size}
        alignRight={settings.minimap.side === 'right'}
      />
      <div className="pointer-events-none fixed" style={{ left: rect.left, top: rect.top, width: rect.size, height: rect.size }}>
        {preview && <div className="absolute inset-0 rounded-sm outline-dashed outline-2 outline-[#10B981]" />}
        {CAMPS.map((c, i) => {
          const t = timersFor(c.kind, settings.campTimers);
          const cleared = preview && i % 4 === 1 ? now - 30 : preview && i % 4 === 2 ? now - t.respawn + 9 : marks[c.id];
          const at = cleared !== undefined ? cleared + t.respawn : t.first;
          const left = at - now;
          const { px, py } = toMinimap(c.x, c.y, rect.size, settings.minimap.inset);
          const state = timerState(left);
          return (
            <button
              key={c.id}
              type="button"
              disabled={!interactive}
              data-state={state}
              data-kind={c.kind}
              title={`${CAMP_LABEL[c.kind]}: ${left > 0 ? `spawns in ${fmt(left)}` : 'up'}${interactive ? ' · click when cleared' : ''}`}
              onClick={() => toggle(c.id, cleared !== undefined ? cleared + t.respawn : undefined)}
              className={cx(
                'rs-chip absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-[2px] rounded-full font-bold leading-none',
                interactive && 'pointer-events-auto cursor-pointer',
              )}
              style={{ left: px, top: py, height: chipH, minWidth: chipH, padding: state === 'ready' ? 0 : `0 ${Math.round(chipH * 0.22)}px 0 ${Math.round(chipH * 0.14)}px`, fontSize: font }}
            >
              <CampIcon kind={c.kind} size={icon} />
              {state !== 'ready' && <span className="rs-num">{clock(left, true)}</span>}
            </button>
          );
        })}
      </div>
    </>
  );
}
