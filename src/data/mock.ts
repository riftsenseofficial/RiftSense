import type { GameMeta, PatchChange, PatchStatus, Session } from '../types';

/** Placeholder data. Ranks now come from the LCU (see useLcu); sessions/patch data are still mock. */

export const PATCH_STATUS: PatchStatus = {
  patch: 'Patch 26.23 Live',
  servers: 'EUW/EUNE Servers Online',
  online: true,
  fpsImpact: '0 FPS Drop',
};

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

export const SESSIONS: Session[] = [
  {
    id: 's1',
    game: 'lol',
    result: 'win',
    title: 'Ranked Solo • Mid Lane',
    subtitle: 'Victory • 28:14 • 2h ago',
    score: '9 / 2 / 11',
    scoreLabel: '5.0 KDA',
    lp: 22,
    championId: 103, // Ahri
  },
  {
    id: 's2',
    game: 'tft',
    result: 'win',
    title: 'Ranked • Reroll Comp',
    subtitle: 'Top 4 • 31:40 • 3h ago',
    score: '2nd',
    scoreLabel: 'Placement',
    lp: 18,
    unitName: 'Jinx',
  },
  {
    id: 's3',
    game: 'lol',
    result: 'loss',
    title: 'Ranked Solo • Jungle',
    subtitle: 'Defeat • 33:02 • Yesterday',
    score: '3 / 7 / 6',
    scoreLabel: '1.3 KDA',
    lp: -19,
    championId: 64, // Lee Sin
  },
];

export const PATCH_CHANGES: PatchChange[] = [
  {
    id: 'p1',
    title: 'Tank items reworked',
    tag: 'adjusted',
    description: 'Armor scaling down, health up on frontline items',
  },
  {
    id: 'p2',
    title: 'Mage mana costs raised',
    tag: 'nerf',
    description: 'Core spell mana costs +10%, early trades riskier',
  },
  {
    id: 'p3',
    title: 'Augment pool refreshed',
    tag: 'new',
    description: '4 augments rotated in, 2 top picks re-weighted',
  },
];
