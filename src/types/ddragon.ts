/** Compact, cache-friendly shapes distilled from Data Dragon's big JSON files. */

export interface DdChampion {
  /** Numeric id as used by the LCU ("key" in Data Dragon), e.g. 3 */
  key: number;
  /** Data Dragon slug used in image URLs, e.g. "Galio" */
  id: string;
  name: string;
  title: string;
  tags: string[]; // "Fighter" | "Mage" | "Tank" | "Assassin" | "Marksman" | "Support"
  /** Square portrait file name, e.g. "Galio.png" */
  icon: string;
  /** v2.9.1 base stats (Data Dragon champion.json `stats`). Missing in caches older than v4. */
  base?: ChampionBaseStats;
}

export interface ChampionBaseStats {
  hp: number;
  hpPerLevel: number;
  armor: number;
  armorPerLevel: number;
  mr: number;
  mrPerLevel: number;
}

export interface DdSpell {
  key: number;
  id: string; // "SummonerFlash"
  name: string;
  description: string;
  icon: string;
}

export interface DdItem {
  id: number;
  name: string;
  plaintext: string;
  /** Total cost (as listed in the shop). */
  gold: number;
  /** Recipe cost only: what you pay on top of the components. */
  base: number;
  /** Component item ids. */
  from: number[];
  tags: string[];
  icon: string;
  /** Items this one builds into (empty for finished items). */
  into: number[];
  /** Shop depth: 1 = basic, 2 = epic / boots, 3 = legendary. */
  depth: number;
  /** Sold on Summoner's Rift (map 11) by the normal shop. See getAllItems(). */
  sr: boolean;
  /** Potions, wards, elixirs: used up on purchase. */
  consumable: boolean;
  /** v2.9.1: flat stats and penetration of this patch (0 = none; missing in caches older than v4). */
  armor?: number;
  mr?: number;
  hp?: number;
  /** 0..1 */
  armorPenPct?: number;
  /** 0..1 */
  magicPenPct?: number;
  lethality?: number;
  magicPenFlat?: number;
}

export interface DdPerk {
  id: number;
  key: string;
  name: string;
  shortDesc: string;
  /** Path relative to https://ddragon.leagueoflegends.com/cdn/img/ */
  icon: string;
}

export interface DdRuneStyle {
  id: number;
  key: string;
  name: string;
  icon: string;
  /** slots[0] = keystones, slots[1..3] = minor rows */
  slots: DdPerk[][];
}

export interface DDragonData {
  version: string;
  champions: Record<number, DdChampion>;
  spells: Record<number, DdSpell>;
  items: Record<number, DdItem>;
  styles: DdRuneStyle[];
}

export type DDragonStatus = 'loading' | 'ready' | 'error';

export interface DDragonState {
  status: DDragonStatus;
  version: string | null;
  data: DDragonData | null;
  error: string | null;
}

/** One ability from champion/{slug}.json, for skill-order icons. */
export interface DdAbility {
  /** "P" | "Q" | "W" | "E" | "R" */
  slot: 'P' | 'Q' | 'W' | 'E' | 'R';
  name: string;
  /** File name; passive icons live in /img/passive/, the others in /img/spell/. */
  icon: string;
  /** Data Dragon `maxrank` (5 for basic skills, 3 for most ultimates; 4/6 for Jayce, Udyr...). */
  maxRank?: number;
  /** Data Dragon base cooldown per rank, in seconds (no ability haste). */
  cooldown?: number[];
}
export interface DdChampionDetail {
  slug: string;
  abilities: DdAbility[];
}

/** TFT (tft-champion.json / tft-item.json). Names are matched, ids change every set. */
export interface DdTftUnit {
  id: string;
  name: string;
  icon: string;
  cost: number;
}
export interface DdTftItem {
  id: string;
  name: string;
  icon: string;
}
export interface DdTftData {
  version: string;
  units: Record<string, DdTftUnit>;
  items: Record<string, DdTftItem>;
  /** TFT augments of the current set (name + icon). Missing in caches from older app versions. */
  augments?: Record<string, DdTftItem>;
}
export type DdTftState =
  | { status: 'idle' | 'loading'; data: null; error: null }
  | { status: 'ready'; data: DdTftData; error: null }
  | { status: 'error'; data: null; error: string };

/** What the resolvers return: data + a ready-to-use icon URL. */
export type ResolvedChampion = DdChampion & { iconUrl: string };
export type ResolvedSpell = DdSpell & { iconUrl: string };
export type ResolvedItem = DdItem & { iconUrl: string };
export type ResolvedPerk = DdPerk & { iconUrl: string; styleId: number };
export type ResolvedStyle = Omit<DdRuneStyle, 'icon'> & { iconUrl: string };
