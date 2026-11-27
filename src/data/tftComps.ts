import type { Cost, TftComp, CompUnit } from '../engine/tftTypes';

/**
 * >>> SAMPLE DATASET <<<
 * The structure is final; the CONTENT is placeholder meta. TFT rotates sets every few months and
 * Riot has no public meta-stats API, so these comps and numbers are NOT live patch data.
 * Replace `COMPS` (and META_INFO) with your own feed / hand-curated list; the engine, hub and
 * overlay all read only this shape.
 *
 * Board: 4 rows x 7 cols. row 0 = frontline (closest to the enemy), row 3 = backline.
 */
export const META_INFO = { set: 'Sample set', patch: 'sample', isSample: true } as const;

const u = (id: string, cost: Cost, stars: 1 | 2 | 3, row: number, col: number, items: string[] = [], carry = false): CompUnit => ({
  id, name: id, cost, stars, row, col, items, carry,
});

export const COMPS: TftComp[] = [
  {
    id: 'jinx-fast8', name: 'Jinx Fast 8', tier: 'S', playstyle: 'Fast 8', level: 8,
    units: [
      u('Braum', 2, 2, 0, 2), u('Poppy', 3, 2, 0, 4, ['warmogs-armor', 'gargoyle-stoneplate']),
      u('Vi', 4, 2, 1, 3, ['sunfire-cape']), u('Jinx', 4, 2, 3, 1, ['rapid-firecannon', 'giant-slayer', 'last-whisper'], true),
      u('Caitlyn', 3, 2, 3, 5), u('Lulu', 2, 2, 2, 3), u('Orianna', 4, 1, 3, 3), u('Zilean', 5, 1, 2, 5),
    ],
    avgPlace: 4.12, top4Rate: 58.4, winRate: 14.9, flexScore: 72,
    tips: ['Hold Jinx until level 8, then roll for the 4-cost', 'Frontline items are flexible: build what the lobby pressures'],
  },
  {
    id: 'ekko-slowroll', name: 'Ekko Slow Roll', tier: 'S', playstyle: 'Slow Roll Lvl 6', level: 6,
    units: [
      u('Malphite', 1, 3, 0, 3, ['bramble-vest']), u('Sion', 2, 2, 0, 5), u('Ekko', 3, 3, 3, 2, ['hextech-gunblade', 'jeweled-gauntlet', 'archangels-staff'], true),
      u('Zed', 3, 2, 2, 4), u('Katarina', 3, 2, 1, 1), u('Lux', 2, 2, 3, 4),
    ],
    avgPlace: 4.21, top4Rate: 57.1, winRate: 14.2, flexScore: 38,
    tips: ['Stop at level 6 and roll down from 50g', 'Needs AP items: Rod and Tear components first'],
  },
  {
    id: 'vi-bruiser', name: 'Vi Bruisers', tier: 'A', playstyle: 'Slow Roll Lvl 5', level: 5,
    units: [
      u('Vi', 3, 3, 0, 3, ['sterraks-gage', 'bloodthirster', 'edge-of-night'], true),
      u('Jax', 2, 2, 0, 1), u('Garen', 1, 3, 0, 5, ['warmogs-armor']), u('Darius', 2, 2, 1, 4), u('Ashe', 3, 1, 3, 3),
    ],
    avgPlace: 4.35, top4Rate: 55.2, winRate: 12.8, flexScore: 55,
    tips: ['Fits when you hit Vi duplicates early', 'Sterak\'s + Bloodthirster are the key pairings'],
  },
  {
    id: 'ahri-fast9', name: 'Ahri Mages Fast 9', tier: 'A', playstyle: 'Fast 9', level: 9,
    units: [
      u('Galio', 3, 2, 0, 3, ['gargoyle-stoneplate', 'redemption']), u('Ahri', 4, 2, 3, 3, ['rabadons-deathcap', 'jeweled-gauntlet', 'blue-buff'], true),
      u('Syndra', 3, 2, 3, 1), u('Veigar', 3, 2, 3, 5), u('Soraka', 2, 2, 2, 2), u('Karma', 5, 1, 2, 4), u('Zoe', 4, 1, 3, 0), u('Lissandra', 4, 1, 1, 3),
    ],
    avgPlace: 4.31, top4Rate: 55.9, winRate: 13.1, flexScore: 61,
    tips: ['Econ to 50g early, level 9 around 5-1', 'Rod-heavy: Rabadon / Gauntlet / Blue Buff'],
  },
  {
    id: 'garen-hyper', name: 'Garen 3-Star Hyper Roll', tier: 'B', playstyle: 'Hyper Roll', level: 4,
    units: [u('Garen', 1, 3, 0, 3, ['warmogs-armor', 'sunfire-cape', 'bramble-vest'], true), u('Malphite', 1, 2, 0, 1), u('Ashe', 1, 2, 3, 3), u('Annie', 1, 2, 2, 5)],
    avgPlace: 4.55, top4Rate: 52.3, winRate: 11.0, flexScore: 20,
    tips: ['Roll at levels 4-5 on 3-1 / 3-2 only with a winstreak or strong hit'],
  },
  {
    id: 'kaisa-flex', name: "Kai'Sa Flex", tier: 'A', playstyle: 'Standard', level: 8,
    units: [
      u('Leona', 2, 2, 0, 2, ['bramble-vest']), u('Nautilus', 3, 2, 0, 4, ['sunfire-cape']), u("Kai'Sa", 4, 2, 3, 2, ['infinity-edge', 'last-whisper', 'giant-slayer'], true),
      u('Sivir', 3, 2, 3, 4), u('Nami', 3, 2, 2, 3), u('Taric', 4, 1, 1, 3),
    ],
    avgPlace: 4.28, top4Rate: 56.3, winRate: 13.4, flexScore: 80,
    tips: ['Very forgiving item-wise: AD carry with any tank items on the frontline'],
  },
  {
    id: 'yasuo-flex', name: 'Yasuo Duelists', tier: 'B', playstyle: 'Standard', level: 7,
    units: [
      u('Yasuo', 3, 2, 1, 3, ['deathblade', 'guardian-angel', 'quicksilver'], true), u('Yone', 4, 1, 1, 5, ['bloodthirster']),
      u('Riven', 2, 2, 0, 2), u('Irelia', 3, 2, 1, 1), u('Janna', 3, 1, 3, 3),
    ],
    avgPlace: 4.48, top4Rate: 53.0, winRate: 11.6, flexScore: 66,
    tips: ['Transition from Riven / Irelia early, upgrade at level 7'],
  },
  {
    id: 'sett-slowroll', name: 'Sett Frontline', tier: 'B', playstyle: 'Slow Roll Lvl 6', level: 6,
    units: [
      u('Sett', 3, 3, 0, 3, ['sterraks-gage', 'titans-resolve', 'bloodthirster'], true), u('Gragas', 2, 2, 0, 1), u('Tahm Kench', 3, 2, 0, 5), u('Ziggs', 2, 2, 3, 3), u('Blitzcrank', 2, 2, 1, 4),
    ],
    avgPlace: 4.5, top4Rate: 52.8, winRate: 11.4, flexScore: 45,
    tips: ['Roll at 6 from 3-2, Belt components are the priority'],
  },
];

/** SAMPLE lobby info (number of other players going for the same comp). Needs a real source to be live. */
export const SAMPLE_LOBBY: Record<string, number> = {
  'jinx-fast8': 2, 'ekko-slowroll': 0, 'vi-bruiser': 1, 'ahri-fast9': 0, 'garen-hyper': 0, 'kaisa-flex': 1, 'yasuo-flex': 0, 'sett-slowroll': 3,
};

export const compById = (id: string | null | undefined): TftComp | undefined => COMPS.find((c) => c.id === id);
