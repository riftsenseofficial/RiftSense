import type { QueueMode, RankTier, Region, ValMap, ValWeapon } from '../types';

export const MAPS: ValMap[] = [
  { id: 'ascent', name: 'Ascent', sites: ['A', 'B'], inPool: true, summary: 'Open mid with doors on both sites; mid control decides the round.' },
  { id: 'haven', name: 'Haven', sites: ['A', 'B', 'C'], inPool: true, summary: 'Three sites: rotations are long, information is everything.' },
  { id: 'bind', name: 'Bind', sites: ['A', 'B'], inPool: true, summary: 'No mid, two one-way teleporters for fast rotations and fakes.' },
  { id: 'split', name: 'Split', sites: ['A', 'B'], inPool: true, summary: 'Vertical map with ropes; mid and heaven control win sites.' },
  { id: 'breeze', name: 'Breeze', sites: ['A', 'B'], inPool: true, summary: 'Huge open sites and long angles that favour rifles and snipers.' },
  { id: 'icebox', name: 'Icebox', sites: ['A', 'B'], inPool: true, summary: 'Vertical sites with ziplines and tight plant spots.' },
  { id: 'lotus', name: 'Lotus', sites: ['A', 'B', 'C'], inPool: true, summary: 'Three sites with rotating doors and a destructible wall.' },
  { id: 'sunset', name: 'Sunset', sites: ['A', 'B'], inPool: false, summary: 'Tight city streets around a contested mid market.' },
  { id: 'pearl', name: 'Pearl', sites: ['A', 'B'], inPool: false, summary: 'Underwater city with a long mid and deep sites.' },
  { id: 'fracture', name: 'Fracture', sites: ['A', 'B'], inPool: false, summary: 'Attackers spawn on both sides of the defenders.' },
  { id: 'abyss', name: 'Abyss', sites: ['A', 'B'], inPool: false, summary: 'No outer walls: a fall off the edge is a death.' },
  { id: 'corrode', name: 'Corrode', sites: ['A', 'B'], inPool: false, summary: 'Castle grounds with a long mid and close fights.' },
];
export const MAP_BY_ID: Record<string, ValMap> = Object.fromEntries(MAPS.map((m) => [m.id, m]));
/** The seven maps of the Guides filter. */
export const GUIDE_MAPS = ['ascent', 'haven', 'bind', 'split', 'breeze', 'icebox', 'lotus'] as const;

export const WEAPONS: ValWeapon[] = [
  { id: 'classic', name: 'Classic', class: 'Sidearm', cost: 0 },
  { id: 'shorty', name: 'Shorty', class: 'Sidearm', cost: 150 },
  { id: 'frenzy', name: 'Frenzy', class: 'Sidearm', cost: 450 },
  { id: 'ghost', name: 'Ghost', class: 'Sidearm', cost: 500 },
  { id: 'sheriff', name: 'Sheriff', class: 'Sidearm', cost: 800 },
  { id: 'stinger', name: 'Stinger', class: 'SMG', cost: 1100 },
  { id: 'spectre', name: 'Spectre', class: 'SMG', cost: 1600 },
  { id: 'bucky', name: 'Bucky', class: 'Shotgun', cost: 850 },
  { id: 'judge', name: 'Judge', class: 'Shotgun', cost: 1850 },
  { id: 'bulldog', name: 'Bulldog', class: 'Rifle', cost: 2050 },
  { id: 'guardian', name: 'Guardian', class: 'Rifle', cost: 2250 },
  { id: 'phantom', name: 'Phantom', class: 'Rifle', cost: 2900 },
  { id: 'vandal', name: 'Vandal', class: 'Rifle', cost: 2900 },
  { id: 'marshal', name: 'Marshal', class: 'Sniper', cost: 950 },
  { id: 'outlaw', name: 'Outlaw', class: 'Sniper', cost: 2400 },
  { id: 'operator', name: 'Operator', class: 'Sniper', cost: 4700 },
  { id: 'ares', name: 'Ares', class: 'Machine Gun', cost: 1600 },
  { id: 'odin', name: 'Odin', class: 'Machine Gun', cost: 3200 },
  { id: 'melee', name: 'Melee', class: 'Melee', cost: 0 },
];
export const WEAPON_BY_ID: Record<string, ValWeapon> = Object.fromEntries(WEAPONS.map((w) => [w.id, w]));

export const RANK_TIERS: RankTier[] = ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal', 'Radiant'];

/** Rank colours on the RiftSense palette (badges only). */
export const RANK_COLOR: Record<RankTier, string> = {
  Iron: '#64748B',
  Bronze: '#B45309',
  Silver: '#CBD5E1',
  Gold: '#D4AF37',
  Platinum: '#2DD4BF',
  Diamond: '#A78BFA',
  Ascendant: '#10B981',
  Immortal: '#F87171',
  Radiant: '#E8CC6A',
};

export const REGIONS: { id: Region; label: string }[] = [
  { id: 'eu', label: 'Europe' },
  { id: 'na', label: 'North America' },
  { id: 'ap', label: 'Asia Pacific' },
  { id: 'kr', label: 'Korea' },
  { id: 'latam', label: 'LATAM' },
  { id: 'br', label: 'Brazil' },
];

export const QUEUES: { id: QueueMode; label: string }[] = [
  { id: 'competitive', label: 'Competitive' },
  { id: 'unrated', label: 'Unrated' },
  { id: 'swiftplay', label: 'Swiftplay' },
  { id: 'spikerush', label: 'Spike Rush' },
  { id: 'deathmatch', label: 'Deathmatch' },
];

/** Acts shown in the act pickers (newest first). The live act comes from the API once connected. */
export const ACTS = ['Current act', 'Previous act', 'Two acts ago'] as const;
