import type { PatchStatus } from '../types';
import { cx } from '../lib/cx';

interface StatusStripProps {
  status: PatchStatus;
  /** Round-trip to the region servers in ms (live value from the backend in a later step). */
  latencyMs?: number;
}

/** Thin dark-blue glass strip with live technical status. */
export default function StatusStrip({ status, latencyMs }: StatusStripProps) {
  return (
    <div
      role="status"
      className="flex h-statusbar shrink-0 items-center justify-center gap-2.5 border-b border-brand-primary/20 bg-strip-glow text-xs text-ink-muted backdrop-blur-[10px]"
    >
      <span
        className={cx(
          'h-[7px] w-[7px] rounded-full animate-pulse-soft',
          status.online ? 'bg-status-success-text shadow-[0_0_8px_#34D399]' : 'bg-status-danger-text',
        )}
      />
      <span className="font-semibold text-ink">{status.patch}</span>
      <span aria-hidden>•</span>
      <span>
        {status.servers}
        {latencyMs !== undefined && <span className="num font-semibold text-brand-accent"> ({latencyMs}ms)</span>}
      </span>
      <span aria-hidden>•</span>
      <span>{status.fpsImpact}</span>
    </div>
  );
}
