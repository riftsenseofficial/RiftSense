import { usePerfStats } from '../hooks/usePerfStats';
import { cx } from '../lib/cx';

/** "Zero-Lag • 42MB RAM" pill. Turns amber when memory goes over the 50 MB budget. */
export default function PerfBadge() {
  const { ramMb } = usePerfStats();
  const overBudget = ramMb > 50;

  return (
    <span
      className={cx(
        'pill h-6 border',
        overBudget
          ? 'border-status-warning/40 bg-status-warning/10 text-status-warning-text'
          : 'border-brand-accent/30 bg-gradient-to-r from-status-success/15 to-brand-accent/15 text-emerald-200',
      )}
    >
      <span
        className={cx(
          'h-1.5 w-1.5 rounded-full animate-pulse-soft',
          overBudget ? 'bg-status-warning-text' : 'bg-status-success-text',
        )}
      />
      Zero-Lag • <span className="num">{ramMb}</span>MB RAM
    </span>
  );
}
