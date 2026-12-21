import type { CSSProperties, ReactNode, SVGProps } from 'react';
import type { GameId } from '../../types';

/**
 * v3.0 client design: the RiftSense mark, the game badges and the stroke icon set of the
 * redesigned client (login, game picker, Riot link, sidebar, dashboards). One file so every
 * screen draws the same shapes.
 */

/** The RiftSense "R" bolt mark (white), as drawn in the design. */
export function RsMarkGlyph({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 36 36" className={className}>
      <path d="M9 30 L16 7 L20 7 L15 22 L22 22 L26 30 Z" fill="#fff" />
      <path d="M21 7 L28 7 L25 17 L21 17 Z" fill="#fff" fillOpacity="0.6" />
    </svg>
  );
}

/** The mark on its purple gradient tile (logo in the sidebar, headers and the login hero). */
export function RsMark({ size = 36 }: { size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center bg-rs-mark"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27) }}
    >
      <RsMarkGlyph size={Math.round(size * 0.62)} />
    </span>
  );
}

/** Mark + RIFTSENSE wordmark. */
export function RsLogo({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <span data-no-i18n className={`flex items-center gap-3 select-none ${className ?? ''}`}>
      <RsMark size={size} />
      <span className="font-extrabold tracking-[0.06em] text-ink" style={{ fontSize: Math.round(size * 0.47) }}>
        RIFTSENSE
      </span>
    </span>
  );
}

/** Large decorative bolt of the login hero and the dashboard banner. */
export function RsBoltArt({ width = 300, height = 420, gradient = true, style }: { width?: number; height?: number; gradient?: boolean; style?: CSSProperties }) {
  return (
    <svg aria-hidden="true" width={width} height={height} viewBox="0 0 300 420" style={style}>
      <defs>
        <linearGradient id="rs-bolt" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#D9D0FF" />
          <stop offset="1" stopColor="#7B5CFA" stopOpacity="0.15" />
        </linearGradient>
      </defs>
      <path d="M90 400 L170 20 L215 20 L160 280 L250 280 L290 400 Z" fill={gradient ? 'url(#rs-bolt)' : '#FFFFFF'} fillOpacity={gradient ? 1 : 0.22} />
      <path d="M225 20 L300 20 L265 160 L212 160 Z" fill="#FFFFFF" fillOpacity={gradient ? 0.35 : 0.4} />
    </svg>
  );
}

// ------------------------------------------------------------------ games

export interface GameMeta {
  id: GameId;
  name: string;
  short: string;
  /** Accent of the game (tile, buttons, dashboard banner). */
  accent: string;
  /** Text on the accent. */
  onAccent: string;
  /** Riot account, or another platform (CS2: Steam). */
  riot: boolean;
  /** Playable in the client now. */
  available: boolean;
  status: string;
  icon: string;
}

export const GAME_META: Record<GameId, GameMeta> = {
  lol: { id: 'lol', name: 'League of Legends', short: 'LoL', accent: '#C89B3C', onAccent: '#1A1406', riot: true, available: true, status: 'Available', icon: '/games/icons/lol.png' },
  valorant: { id: 'valorant', name: 'VALORANT', short: 'VAL', accent: '#FF4655', onAccent: '#FFFFFF', riot: true, available: true, status: 'Available', icon: '/games/icons/val.png' },
  tft: { id: 'tft', name: 'Teamfight Tactics', short: 'TFT', accent: '#E8A33C', onAccent: '#1A1206', riot: true, available: true, status: 'Beta', icon: '/games/icons/tft.png' },
  cs2: { id: 'cs2', name: 'Counter-Strike 2', short: 'CS2', accent: '#3E8E8A', onAccent: '#FFFFFF', riot: false, available: false, status: 'Coming soon', icon: '/games/icons/cs2-mark.png' },
};

export const GAME_ORDER: GameId[] = ['lol', 'valorant', 'tft', 'cs2'];
export const RIOT_GAMES: GameId[] = ['lol', 'valorant', 'tft'];

/** Square game badge with the short name on the game's accent (design: "LoL", "VAL", "TFT"). */
export function GameBadge({ game, size = 36, muted = false }: { game: GameId; size?: number; muted?: boolean }) {
  const g = GAME_META[game];
  return (
    <span
      data-no-i18n
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center font-black"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        background: muted ? '#1A1930' : g.accent,
        color: muted ? g.accent : g.onAccent,
        fontSize: Math.max(9, Math.round(size * 0.33)),
        border: `1px solid ${muted ? '#2A2847' : g.accent}`,
      }}
    >
      {g.short}
    </span>
  );
}

/** Small coloured dot + game name chip of the login hero. */
export function GameChip({ game }: { game: GameId }) {
  const g = GAME_META[game];
  return (
    <span data-no-i18n className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.06] px-3.5 py-2 text-[13px] font-semibold">
      <i className="h-2 w-2 rounded-full" style={{ background: g.accent }} />
      {game === 'tft' ? 'TFT' : g.name}
    </span>
  );
}

// ------------------------------------------------------------------ stroke icons (24 px grid)

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number; strokeWidth?: number };

function stroke(paths: ReactNode, name: string) {
  const Icon = ({ size = 18, strokeWidth = 2, ...rest }: IconProps) => (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      {paths}
    </svg>
  );
  Icon.displayName = `RsIcon.${name}`;
  return Icon;
}

export type RsIconComponent = ReturnType<typeof stroke>;

export const RsIcon = {
  grid: stroke(<path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z" />, 'grid'),
  zap: stroke(<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />, 'zap'),
  users: stroke(<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />, 'users'),
  list: stroke(<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />, 'list'),
  pkg: stroke(<path d="M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12" />, 'pkg'),
  clock: stroke(<path d="M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20M12 6v6l4 2" />, 'clock'),
  layers: stroke(<path d="M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />, 'layers'),
  map: stroke(<path d="M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4zM8 2v16M16 6v16" />, 'map'),
  trend: stroke(<path d="M23 6l-9.5 9.5-5-5L1 18M17 6h6v6" />, 'trend'),
  award: stroke(<path d="M12 1a7 7 0 1 0 0 14 7 7 0 1 0 0-14M8.21 13.89 7 23l5-3 5 3-1.21-9.12" />, 'award'),
  star: stroke(<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />, 'star'),
  book: stroke(<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />, 'book'),
  user: stroke(<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8" />, 'user'),
  target: stroke(<path d="M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20M12 6a6 6 0 1 0 0 12 6 6 0 1 0 0-12M12 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4" />, 'target'),
  calc: stroke(<path d="M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h8" />, 'calc'),
  mail: stroke(<><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></>, 'mail'),
  lock: stroke(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>, 'lock'),
  link: stroke(<><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>, 'link'),
  shield: stroke(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />, 'shield'),
  check: stroke(<polyline points="20 6 9 17 4 12" />, 'check'),
  chevronRight: stroke(<polyline points="9 18 15 12 9 6" />, 'chevronRight'),
  arrowLeft: stroke(<><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></>, 'arrowLeft'),
  arrowRight: stroke(<path d="M5 12h14M12 5l7 7-7 7" />, 'arrowRight'),
  bell: stroke(<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />, 'bell'),
  search: stroke(<path d="M11 3a8 8 0 1 0 0 16 8 8 0 1 0 0-16M21 21l-4.35-4.35" />, 'search'),
  sliders: stroke(<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />, 'sliders'),
  logout: stroke(<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />, 'logout'),
  chat: stroke(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />, 'chat'),
  eye: stroke(<><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>, 'eye'),
  eyeOff: stroke(<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24M1 1l22 22" />, 'eyeOff'),
  mic: stroke(<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />, 'mic'),
  refresh: stroke(<path d="M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />, 'refresh'),
} as const;

export type RsIconName = keyof typeof RsIcon;

