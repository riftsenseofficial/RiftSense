import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

/** Tooltip next to a rail button. The button needs `group relative`; it opens on hover and on keyboard focus. */
export default function RailTip({ side, children }: { side: 'left' | 'right'; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className={cx(
        'pointer-events-none absolute top-1/2 z-50 flex -translate-y-1/2 flex-col whitespace-nowrap rounded-lg border border-line-strong bg-obsidian-raised px-3 py-1.5 text-left text-[13px] font-semibold text-ink opacity-0 shadow-card-hover transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100',
        side === 'right' ? 'left-[calc(100%+14px)]' : 'right-[calc(100%+14px)]',
      )}
    >
      {children}
    </span>
  );
}
