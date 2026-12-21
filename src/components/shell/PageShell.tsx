import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../../lib/cx';

export interface PageTab<T extends string> {
  id: T;
  label: string;
  /** Small red dot + text after the label (e.g. LIVE). */
  tag?: string | null;
}

interface PageShellProps<T extends string> {
  Icon: LucideIcon;
  title: string;
  subtitle?: string;
  tabs?: PageTab<T>[];
  tab?: T;
  onTab?: (id: T) => void;
  /** Right side of the title row (status pills, buttons). */
  aside?: ReactNode;
  /** Wider pages (tables) can opt out of the max width. */
  wide?: boolean;
  children: ReactNode;
}

/** v2.3.0 page frame: title block, underline tabs, then the page body. The frame scrolls, not the window. */
export default function PageShell<T extends string>({ Icon, title, subtitle, tabs, tab, onTab, aside, wide, children }: PageShellProps<T>) {
  return (
    <div className="h-full overflow-y-auto bg-hub-glow">
      <div className={cx('mx-auto flex w-full flex-col gap-5 px-5 pb-8 pt-6 min-[1150px]:px-8', wide ? 'max-w-[1480px]' : 'max-w-[1360px]')}>
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-brand-active/40 bg-gradient-to-br from-brand-primary/40 to-brand-accent/10 shadow-[0_0_24px_rgba(123, 92, 250,0.2)]">
            <Icon size={22} className="text-brand-soft" />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-[22px] font-bold leading-tight text-ink">{title}</h1>
            {subtitle && <p className="mt-0.5 text-[12.5px] text-ink-muted">{subtitle}</p>}
          </div>
          {aside && <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div>}
        </div>

        {tabs && tabs.length > 1 && (
          <div className="flex gap-6 border-b border-line" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => onTab?.(t.id)}
                className={cx(
                  'relative -mb-px flex items-center gap-2 border-b-2 pb-2.5 pt-1 text-[13.5px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
                  tab === t.id ? 'border-brand-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink',
                )}
              >
                {t.label}
                {t.tag && (
                  <span className="flex items-center gap-1 rounded-full bg-status-danger/20 px-1.5 py-0.5 text-[9.5px] font-bold text-status-danger-text">
                    <span className="h-1.5 w-1.5 rounded-full bg-status-danger-text animate-pulse-soft" />
                    {t.tag}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {children}
      </div>
    </div>
  );
}

/** Persisted tab choice (localStorage), falling back to the first allowed id. */
export function savedTab<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveTab(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}
