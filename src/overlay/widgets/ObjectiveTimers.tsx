import { Skull } from 'lucide-react';
import { fmtClock, type ObjectiveAlert } from '../../engine/liveGameEngine';
import { cx } from '../../lib/cx';

const STATE_LABEL = { up: 'UP', taken: 'Taken' } as const;

export default function ObjectiveTimers({ objectives }: { objectives: ObjectiveAlert[] }) {
  if (objectives.length === 0) return null;
  return (
    <div className="glass-hud w-[250px] rounded-xl p-3 shadow-glow-accent">
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-brand-soft">
        <Skull size={12} /> Objectives
      </div>
      <ul className="flex flex-col gap-1.5">
        {objectives.map((o) => {
          const pre = o.phase === 'prespawn';
          return (
            <li
              key={o.kind}
              className={cx(
                'flex items-center justify-between rounded-md px-2 py-1 text-[13px]',
                pre ? 'animate-pulse bg-status-warning/20 text-status-warning-text' : 'bg-white/5 text-ink-body',
              )}
            >
              <span className="font-semibold">
                {o.kind}
                {o.detail && <span className="ml-1.5 text-[11px] font-normal text-ink-muted">{o.detail}</span>}
              </span>
              <span className={cx('num font-bold', o.phase === 'up' && 'text-status-success-text', o.phase === 'taken' && 'text-ink-muted')}>
                {o.secondsUntil !== null ? fmtClock(o.secondsUntil) : o.phase === 'up' || o.phase === 'taken' ? STATE_LABEL[o.phase] : '--'}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
