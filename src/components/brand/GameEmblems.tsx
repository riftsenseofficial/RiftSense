/**
 * Small RiftSense-drawn marks for the game cards (not the games' official logos) and the Discord
 * glyph used for the community link.
 */
type P = { size?: number; className?: string };

export const LolEmblem = ({ size = 28, className }: P) => (
  <svg viewBox="0 0 32 32" width={size} height={size} className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <path d="M16 2.5 27.5 9v14L16 29.5 4.5 23V9z" />
    <path d="M12 9v14h8.5" strokeWidth="2.6" strokeLinecap="round" />
  </svg>
);

export const TftEmblem = ({ size = 28, className }: P) => (
  <svg viewBox="0 0 32 32" width={size} height={size} className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M16 2.5 27.5 9v14L16 29.5 4.5 23V9z" />
    <path d="M16 9.5 21.5 12.7v6.6L16 22.5l-5.5-3.2v-6.6z" fill="currentColor" fillOpacity=".25" />
    <path d="M16 2.5v7M27.5 9l-6 3.7M27.5 23l-6-3.7M16 29.5v-7M4.5 23l6-3.7M4.5 9l6 3.7" />
  </svg>
);

export const ValorantEmblem = ({ size = 28, className }: P) => (
  <svg viewBox="0 0 32 32" width={size} height={size} className={className} aria-hidden fill="currentColor">
    <path d="M3 6.5 17.5 25H11L3 15z" />
    <path d="M29 6.5 20.5 17.2h-6.3L29 6.5z" />
  </svg>
);

export const Cs2Emblem = ({ size = 28, className }: P) => (
  <svg viewBox="0 0 32 32" width={size} height={size} className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="16" cy="16" r="10.5" />
    <circle cx="16" cy="16" r="2.2" fill="currentColor" stroke="none" />
    <path d="M16 2.5v6M16 23.5v6M2.5 16h6M23.5 16h6" />
  </svg>
);

/** Discord glyph (brand mark, used only to point to the RiftSense Discord server). */
export const DiscordIcon = ({ size = 20, className }: P) => (
  <svg viewBox="0 0 24 24" width={size} height={size} className={className} aria-hidden fill="currentColor">
    <path d="M20.317 4.369A19.79 19.79 0 0 0 15.432 2.85a.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.249a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.249.077.077 0 0 0-.079-.037 19.74 19.74 0 0 0-4.885 1.519.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.056 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .078-.01c3.927 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .079.009c.12.099.246.198.373.292a.077.077 0 0 1-.007.128 12.3 12.3 0 0 1-1.873.891.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.029 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.055c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.331c-1.183 0-2.157-1.086-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.332-.955 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.086-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.332-.946 2.418-2.157 2.418z" />
  </svg>
);
