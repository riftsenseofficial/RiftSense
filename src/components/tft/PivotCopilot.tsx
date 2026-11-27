import { Compass } from 'lucide-react';
import type { TftAdvice } from '../../hooks/useTftAdvice';
import type { TftState } from '../../overlay/tftState';
import { cx } from '../../lib/cx';
import HexBoard from './HexBoard';
import { TierBadge } from './tftUi';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Auto-Pivot Copilot body. Same markup in the hub preview and in the overlay (wrapped by the caller). */
export default function PivotCopilot({ advice, state, boardSize = 30 }: { advice: TftAdvice; state: TftState; boardSize?: number }) {
  const owned = new Set(state.ownedUnits.map(norm));
  const focus = advice.focus;
  return (
    <div>
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-brand-soft">
        <Compass size={12} /> Auto-Pivot Copilot
      </div>

      <ul className="flex flex-col gap-1.5">
        {advice.pivots.map((p, i) => (
          <li key={p.comp.id} className="rounded-lg bg-white/5 px-2.5 py-1.5">
            <div className="flex items-center gap-2">
              <TierBadge tier={p.comp.tier} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-bold text-ink">{p.comp.name}</p>
                <p className="truncate text-[10.5px] text-ink-muted">{p.reason}</p>
              </div>
              <span className={cx('num text-[13px] font-extrabold', i === 0 ? 'text-status-success-text' : 'text-ink-body')}>{p.fit}%</span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
              <div className={cx('h-full rounded-full', i === 0 ? 'bg-status-success' : 'bg-brand-active')} style={{ width: `${p.fit}%` }} />
            </div>
          </li>
        ))}
      </ul>

      {focus && (
        <div className="mt-3">
          <p className="mb-1.5 text-[10.5px] text-ink-muted">
            Positioning · <span className="font-semibold text-ink-body">{focus.name}</span> (ghosted = not owned)
          </p>
          <HexBoard units={focus.units} owned={owned} size={boardSize} showLabels={boardSize >= 28} />
        </div>
      )}
    </div>
  );
}
