import type { GameMeta } from '../types';

/** The game cards of the Home hub. Ranks come from the LCU, sessions and patch data are live. */

// Artwork classes are full literal strings so Tailwind can see them at build time.
export const GAMES: GameMeta[] = [
  {
    id: 'lol',
    name: 'League of Legends',
    status: 'available',
    view: 'lol',
    art: 'bg-gradient-to-b from-[#1E3A8A] via-[#16203A] to-obsidian',
  },
  {
    id: 'tft',
    name: 'Teamfight Tactics',
    status: 'available',
    view: 'tft',
    art: 'bg-gradient-to-br from-[#FDBA74] via-[#FB7185] to-[#7C3AED]',
  },
  {
    id: 'valorant',
    name: 'VALORANT',
    status: 'beta',
    art: 'bg-gradient-to-br from-[#3B0F1C] via-[#1A1220] to-obsidian',
  },
  {
    id: 'cs2',
    name: 'Counter-Strike 2',
    status: 'coming-soon',
    art: 'bg-gradient-to-br from-[#334155] via-[#1E293B] to-[#F59E0B]/60',
  },
];
