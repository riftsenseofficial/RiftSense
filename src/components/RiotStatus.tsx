import type { ClientStatus } from '../types';
import { cx } from '../lib/cx';

const CONFIG: Record<ClientStatus, { label: string; pill: string; dot: string }> = {
  connected: {
    label: 'Riot Client Connected',
    pill: 'border-status-success/40 bg-status-success/15 text-emerald-200 shadow-glow-success',
    dot: 'bg-status-success-text',
  },
  searching: {
    label: 'Looking for Riot Client…',
    pill: 'border-status-warning/40 bg-status-warning/10 text-status-warning-text',
    dot: 'bg-status-warning-text',
  },
  disconnected: {
    label: 'Riot Client Offline',
    pill: 'border-ink-muted/30 bg-obsidian-card text-ink-muted',
    dot: 'bg-ink-muted',
  },
};

interface RiotStatusProps {
  status: ClientStatus;
}

export default function RiotStatus({ status }: RiotStatusProps) {
  const c = CONFIG[status];
  return (
    <span role="status" className={cx('pill h-7 border', c.pill)}>
      <span className={cx('h-[7px] w-[7px] rounded-full', c.dot, status !== 'disconnected' && 'animate-pulse-soft')} />
      {c.label}
    </span>
  );
}
