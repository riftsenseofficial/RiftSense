import type { Build } from '../types/build';

/**
 * Demo build so the import flow works end to end before Step 4 exists.
 * The ids below are real as of writing, but runes get reshuffled between patches: the panel
 * validates them against Data Dragon and warns when one no longer exists.
 */
export const DEMO_BUILD: Build = {
  id: 'demo-galio',
  label: 'Galio vs Poke',
  championId: 3,
  runes: {
    primaryStyleId: 8400, // Resolve
    subStyleId: 8200, // Sorcery
    selectedPerkIds: [8437, 8446, 8444, 8451, 8226, 8210, 5008, 5008, 5001],
  },
  spells: [4, 12], // Flash + Teleport
  items: {
    starter: [1054, 2003], // Doran's Shield + Health Potion
    core: [3111, 3157, 3102],
    situational: { antiAD: [3075, 3110], antiAP: [3102, 3156] },
  },
  note: 'Second Wind + Magic Resist vs enemy poke',
};
