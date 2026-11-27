import { Zap } from 'lucide-react';
import type { GoldSpike } from '../../engine/liveGameEngine';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';

export default function GoldSpikeBar({ spike }: { spike: GoldSpike }) {
  const dd = useDDragon();
  const pct = Math.round(spike.progress * 100);
  const icon = spike.target ? dd.item(spike.target.itemId)?.iconUrl : undefined;
  return (
    <div className={cx('glass-hud w-[320px] rounded-xl p-3', spike.ready && 'border-status-success shadow-[0_0_18px_rgba(16,185,129,0.45)]')}>
      <div className="mb-1.5 flex items-center gap-2.5 text-[12px]">
        {icon && (
          <img src={icon} alt={spike.target?.name ?? ''} className={cx('h-8 w-8 shrink-0 rounded-md border', spike.ready ? 'border-status-success' : 'border-line-strong')} />
        )}
        <span className={cx('flex min-w-0 flex-1 items-center gap-1.5 font-bold', spike.ready ? 'text-status-success-text' : 'text-ink')}>
          {!icon && <Zap size={13} />} <span className="truncate">{spike.message}</span>
        </span>
        {spike.target && <span className="num text-ink-muted">{spike.gold}/{spike.target.cost}g</span>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-white/10">
        <div className={cx('h-full rounded-full transition-[width] duration-700', spike.ready ? 'bg-status-success' : 'bg-brand-active')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
