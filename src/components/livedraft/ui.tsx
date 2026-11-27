import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

/** Matte dark workspace palette (reference-style): base / card / raised row / subtle border. */
export const DT = {
  base: 'bg-[#111318]',
  card: 'bg-[#181B22]',
  raised: 'bg-[#20242E]',
  border: 'border border-[#2A2F3D]',
  emerald: '#10B981',
} as const;

/** Emerald Live Sync style switch. */
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cx(
        'relative h-[18px] w-8 shrink-0 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10B981]',
        on ? 'bg-[#10B981]' : 'bg-[#2A2F3D]',
      )}
    >
      <span className={cx('absolute left-[2px] top-[2px] h-[14px] w-[14px] rounded-full bg-white transition-transform', on && 'translate-x-[14px]')} />
    </button>
  );
}

/** Section heading with an optional emerald toggle, e.g. "Runes [on]". */
export function SectionHead({ title, toggle, right }: { title: string; toggle?: { on: boolean; onChange: (v: boolean) => void }; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      <h3 className="font-display text-[15px] font-semibold text-[#10B981]">{title}</h3>
      {toggle && <Toggle on={toggle.on} onChange={toggle.onChange} label={`Sync ${title}`} />}
      {right && <div className="ml-auto">{right}</div>}
    </div>
  );
}

export const SamplePill = ({ children = 'Sample data' }: { children?: string }) => (
  <span className="rounded-full border border-status-warning/40 bg-status-warning/10 px-2 py-0.5 text-[10px] font-semibold text-status-warning-text">{children}</span>
);

export const SELECT_CLS =
  'h-9 rounded-lg border border-[#2A2F3D] bg-[#181B22] px-3 text-[13px] font-semibold text-ink outline-none transition hover:bg-[#20242E] focus-visible:border-[#10B981]';
