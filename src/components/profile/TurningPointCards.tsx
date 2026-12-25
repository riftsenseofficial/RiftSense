import { Eye, Flag, Swords, Target } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TpCategory, TurningPoint } from '../../engine/postMatchEngine';
import { cx } from '../../lib/cx';

const ICON: Record<TpCategory, ReactNode> = {
  Objective: <Flag size={13} />,
  Vision: <Eye size={13} />,
  Teamfight: <Swords size={13} />,
  Laning: <Target size={13} />,
};

interface Props {
  points: TurningPoint[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  estimated: boolean;
}

/** The 3 key turning points; clicking one highlights its marker on the chart below. */
export default function TurningPointCards({ points, selectedId, onSelect, estimated }: Props) {
  if (points.length === 0) return null;
  return (
    <section aria-label="Key turning points">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="font-display text-[15px] font-bold">Key Turning Points</h2>
        <span className="pill border border-line bg-obsidian-card text-ink-muted" title={estimated ? 'No timeline from the client for this game: moments are estimated from the match summary (times are approximate).' : 'Win-probability swings from a gold + objective model. They are estimates, not measured values.'}>
          {estimated ? 'Estimated' : 'Modelled'}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {points.map((p, i) => {
          const on = p.id === selectedId;
          const good = p.delta >= 0;
          return (
            <button
              key={p.id} type="button" aria-pressed={on} onClick={() => onSelect(p.id)}
              className={cx(
                'panel flex flex-col gap-2 px-4 py-3.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
                on ? 'border-brand-active shadow-glow-accent' : 'hover:border-line-strong',
              )}
            >
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-primary text-[12px] font-bold text-white">{i + 1}</span>
                <span className="num text-[13px] font-semibold text-ink-body">{p.approx ? '≈' : ''}{p.clock}</span>
                <span className="pill ml-auto gap-1 border border-line bg-obsidian-raised text-ink-body">{ICON[p.category]} {p.category}</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className={cx('num font-display text-[22px] font-extrabold', good ? 'text-status-success-text' : 'text-status-danger-text')}>
                  {good ? '+' : '−'}{Math.abs(p.delta)}%
                </span>
                <span className="text-[13.5px] font-semibold text-ink">{p.title}</span>
              </div>
              <p className="text-[13px] leading-snug text-ink-muted">{p.takeaway}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
