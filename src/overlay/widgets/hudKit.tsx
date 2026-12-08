import type { CSSProperties, ReactNode } from 'react';
import { cx } from '../../lib/cx';
import type { CampKind } from '../jungle';
import type { ObjectiveKind } from '../../types/live';

/**
 * Shared look of the v2.0.1 in-game HUD: dark emerald glass cards (rgba(9,13,20,0.88), blur,
 * thin #10B981 border), crisp inline SVG icons and one timer colour code for every module:
 *   idle    white countdown
 *   warn    gold-orange, the last 15 s before a spawn
 *   ready   green "READY"
 * Styles live in overlay.css (.rs-card, .rs-chip, ...). Purely visual: no game logic here.
 */

export const WARN_SECONDS = 15;

export type TimerState = 'idle' | 'warn' | 'ready';
export const timerState = (left: number): TimerState => (left <= 0 ? 'ready' : left <= WARN_SECONDS ? 'warn' : 'idle');

export const TEAM_COLOR = { ORDER: '#3B82F6', CHAOS: '#EF4444' } as const;

/** m:ss (or plain seconds under a minute when `short`), always tabular. */
export function clock(sec: number, short = false): string {
  const s = Math.max(0, Math.ceil(sec));
  if (short && s < 60) return String(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function HudCard({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={cx('rs-card', className)} style={style}>
      {children}
    </div>
  );
}

export function HudTitle({ icon, children, right }: { icon?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 px-0.5">
      {icon && <span className="text-[#10B981]">{icon}</span>}
      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9CA3AF]">{children}</span>
      {right && <span className="ml-auto">{right}</span>}
    </div>
  );
}

/** Countdown text in the module colour code. READY replaces the number at 0. */
export function TimerText({ left, short, className }: { left: number; short?: boolean; className?: string }) {
  const st = timerState(left);
  if (st === 'ready') {
    return (
      <span className={cx('rs-ready-text inline-flex items-center gap-1 font-extrabold tracking-wide', className)}>
        <span className="rs-ready-dot" />
        READY
      </span>
    );
  }
  return <span className={cx('rs-num font-bold', st === 'warn' ? 'text-[#FBBF24]' : 'text-white', className)}>{clock(left, short)}</span>;
}

/**
 * v2.2.0 circular countdown: the ring fills up as the spawn gets closer (full = up). Same colour
 * code as TimerText (white, gold-orange in the last 15 s, green when ready). Inline colours only,
 * so it looks the same in the overlay and in the main window.
 */
export function RingTimer({ left, total, size = 34, color = '#10B981', children }: { left: number; total: number; size?: number; color?: string; children?: ReactNode }) {
  const st = timerState(left);
  const r = (size - 4) / 2;
  const c = 2 * Math.PI * r;
  const done = total > 0 ? Math.min(1, Math.max(0, 1 - left / total)) : 1;
  const stroke = st === 'ready' ? '#10B981' : st === 'warn' ? '#FBBF24' : color;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="rgba(8,12,19,0.55)" stroke="rgba(148,163,184,0.22)" strokeWidth={2.5} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - done)}
          style={{ transition: 'stroke-dashoffset 0.9s linear, stroke 0.3s' }}
        />
      </svg>
      <span className="relative flex items-center justify-center">{children}</span>
    </span>
  );
}

// ------------------------------------------------------------------ icons (inline SVG, 24x24 grid)

type IconProps = { size?: number; className?: string; color?: string };

function Svg({ size = 16, className, color = 'currentColor', children }: IconProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {children}
    </svg>
  );
}

/** Jungle camps: simple silhouettes that read at 10-14 px on the minimap. */
export function CampIcon({ kind, ...p }: IconProps & { kind: CampKind }) {
  switch (kind) {
    case 'blue': // Sentinel: crystal crown
      return (
        <Svg {...p}>
          <path d="M12 3l3.5 5L12 21 8.5 8z" fill="currentColor" fillOpacity={0.25} />
          <path d="M5 9l3.5-1M19 9l-3.5-1" />
        </Svg>
      );
    case 'red': // Brambleback: flame
      return (
        <Svg {...p}>
          <path d="M12 3c1 3.5 5 5 5 10a5 5 0 01-10 0c0-2.5 1.5-3.8 2.5-5 .3 1.6 1 2.4 2 2.8C11 8 11 5.5 12 3z" fill="currentColor" fillOpacity={0.25} />
        </Svg>
      );
    case 'gromp': // toad
      return (
        <Svg {...p}>
          <ellipse cx="12" cy="14" rx="7" ry="5" fill="currentColor" fillOpacity={0.2} />
          <circle cx="8.5" cy="8.5" r="2" />
          <circle cx="15.5" cy="8.5" r="2" />
        </Svg>
      );
    case 'wolves': // ears + snout
      return (
        <Svg {...p}>
          <path d="M5 4l3 6M19 4l-3 6M8 10h8l-1.5 6L12 20l-2.5-4z" fill="currentColor" fillOpacity={0.2} />
        </Svg>
      );
    case 'raptors': // feather
      return (
        <Svg {...p}>
          <path d="M19 4C11 5 6 10 5 19c5-1 10-5 14-15z" fill="currentColor" fillOpacity={0.2} />
          <path d="M5 19l8-8" />
        </Svg>
      );
    case 'krugs': // rock
      return (
        <Svg {...p}>
          <path d="M4 17l3-8 5-3 5 3 3 8-8 3z" fill="currentColor" fillOpacity={0.2} />
          <path d="M9 12l3 2 3-2" />
        </Svg>
      );
    case 'scuttle': // crab shell
      return (
        <Svg {...p}>
          <path d="M5 14a7 5 0 0114 0z" fill="currentColor" fillOpacity={0.2} />
          <path d="M4 17h16M7 17l-1.5 3M17 17l1.5 3M8 9l-2-3M16 9l2-3" />
        </Svg>
      );
  }
}

export function ObjectiveIcon({ kind, ...p }: IconProps & { kind: ObjectiveKind }) {
  switch (kind) {
    case 'Dragon':
    case 'Elder Dragon':
      return (
        <Svg {...p}>
          <path d="M4 14c2-6 6-9 12-9-1.5 1.5-2 3-2 4.5L20 11l-4 2 1 5-4-2-3 4-1-5-5-1z" fill="currentColor" fillOpacity={kind === 'Elder Dragon' ? 0.45 : 0.22} />
        </Svg>
      );
    case 'Baron':
      return (
        <Svg {...p}>
          <path d="M12 3c-4 0-7 3-7 7 0 3 1.5 5 3 6v4h8v-4c1.5-1 3-3 3-6 0-4-3-7-7-7z" fill="currentColor" fillOpacity={0.22} />
          <path d="M9 10.5h.01M15 10.5h.01M10 20v-3M14 20v-3" strokeWidth={2.4} />
        </Svg>
      );
    case 'Herald':
      return (
        <Svg {...p}>
          <circle cx="12" cy="12" r="7.5" fill="currentColor" fillOpacity={0.2} />
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" />
        </Svg>
      );
    case 'Voidgrubs':
      return (
        <Svg {...p}>
          <path d="M6 15a6 5 0 0112 0v3H6z" fill="currentColor" fillOpacity={0.2} />
          <path d="M9 10V7M15 10V7M9 14h.01M15 14h.01" strokeWidth={2.2} />
        </Svg>
      );
  }
}

/** Inhibitor crystal on its pedestal. */
export function InhibitorIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 2.5l4.5 7.5L12 17.5 7.5 10z" fill="currentColor" fillOpacity={0.3} />
      <path d="M12 2.5v15M5 21h14M7 17.5h10l-1 3.5H8z" />
    </Svg>
  );
}

export function ClockIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2.5M9.5 2.5h5" />
    </Svg>
  );
}

export function LevelUpIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 4l7 7h-4v8H9v-8H5z" fill="currentColor" fillOpacity={0.25} />
    </Svg>
  );
}
