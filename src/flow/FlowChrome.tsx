import type { ReactNode } from 'react';
import WindowControls from '../components/WindowControls';
import { RsIcon, RsLogo } from '../components/brand/RsIcons';
import { cx } from '../lib/cx';

/**
 * Window frame of the flow screens (game picker, Riot link): the design's header with the logo,
 * the three-step progress and the signed-in user, plus the real window controls. The header drags
 * the window like the title bar of the app.
 */

const STEPS = ['Sign in', 'Choose a game', 'Riot account'] as const;

function Stepper({ step }: { step: 2 | 3 }) {
  return (
    <ol className="flex items-center gap-3.5 text-[13px] font-semibold" aria-label="Setup progress">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < step;
        const now = n === step;
        return (
          <li key={label} className="flex items-center gap-3.5" aria-current={now ? 'step' : undefined}>
            {i > 0 && <span aria-hidden className={cx('h-0.5 w-12', n <= step ? 'bg-status-success/50' : 'bg-line')} />}
            <span className={cx('flex items-center gap-2.5', !done && !now && 'text-ink-muted')}>
              <span
                className={cx(
                  'flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-bold',
                  done && 'border border-status-success bg-status-success/15 text-status-success',
                  now && 'bg-brand-primary text-white',
                  !done && !now && 'border border-line bg-obsidian-raised',
                )}
              >
                {done ? <RsIcon.check size={14} strokeWidth={3} /> : n}
              </span>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function UserPill({ name }: { name: string | null }) {
  if (!name) return null;
  return (
    <span className="flex items-center gap-2.5">
      <i aria-hidden className="h-8 w-8 rounded-full bg-rs-mark" />
      <span data-no-i18n className="max-w-[180px] truncate text-[14px] font-semibold">
        {name}
      </span>
    </span>
  );
}

/** Purple glows behind the flow screens (decor). */
export function FlowGlow({ left = true }: { left?: boolean }) {
  return (
    <>
      {left && (
        <div aria-hidden className="pointer-events-none absolute -left-[320px] top-[260px] h-[900px] w-[900px] rounded-full bg-[radial-gradient(circle,rgba(123,92,250,0.2),rgba(123,92,250,0)_70%)]" />
      )}
      <div aria-hidden className="pointer-events-none absolute -right-[260px] -top-[320px] h-[820px] w-[820px] rounded-full bg-[radial-gradient(circle,rgba(91,63,224,0.24),rgba(91,63,224,0)_70%)]" />
    </>
  );
}

export default function FlowChrome({ step, user, children }: { step: 2 | 3; user: string | null; children: ReactNode }) {
  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-obsidian text-ink">
      <FlowGlow />
      <header data-tauri-drag-region className="relative z-10 flex h-20 shrink-0 items-center justify-between border-b border-line pl-10">
        <RsLogo size={36} />
        <div className="hidden min-[1100px]:block">
          <Stepper step={step} />
        </div>
        <div className="flex items-center gap-5 self-start">
          <span className="mt-6">
            <UserPill name={user} />
          </span>
          <WindowControls />
        </div>
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
