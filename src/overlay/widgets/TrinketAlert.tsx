import { Eye } from 'lucide-react';
import type { TrinketAlert as Alert } from '../../engine/liveGameEngine';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';

export default function TrinketAlert({ alert }: { alert: Alert }) {
  const dd = useDDragon();
  const icon = alert.itemId ? dd.item(alert.itemId)?.iconUrl : undefined;
  const urgent = alert.severity === 'urgent';
  return (
    <div className={cx('glass-hud flex w-[340px] items-center gap-3 rounded-xl px-3.5 py-2.5', urgent && 'animate-pulse border-status-warning')}>
      {icon ? (
        <img src={icon} alt={dd.item(alert.itemId)?.name ?? 'Trinket'} className={cx('h-9 w-9 shrink-0 rounded-md border', urgent ? 'border-status-warning' : 'border-line-strong')} />
      ) : (
        <Eye size={18} className={urgent ? 'text-status-warning-text' : 'text-brand-accent'} />
      )}
      <div>
        <p className="text-[13px] font-bold text-ink">{alert.title}</p>
        <p className="text-[12px] text-ink-muted">{alert.detail}</p>
      </div>
    </div>
  );
}
