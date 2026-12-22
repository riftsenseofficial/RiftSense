import type { Text } from '../lol/model.ts';
export { text, type Text } from '../lol/model.ts';

// ------------------------------------------------------------------ patch data (scripts/theory/build-patch.mjs)

/** One term of a formula, exactly as the game files describe it. */
export type Part =
  | { k: 'n'; v: number }
  | { k: 'v'; v: string }
  | { k: 's'; s: StatName; f: 'total' | 'base' | 'bonus'; c: Part }
  | { k: 'lvl'; a: number; b: number; curve?: boolean }
  | { k: 'lvlv'; a: string; b: string }
  | { k: 'bp'; a: number; per: number; at: [level: number, perLevelFromHere: number, onceHere: number][] }
  | { k: '+' | '*'; p: Part[] }
  | { k: 'ref'; v: string }
  | { k: 'unknown'; type: string; stat?: number };
export interface Calc { parts: Part[]; mult?: Part; ranged?: Part }
export type StatName = 'ap' | 'armor' | 'ad' | 'bonusAs' | 'mr' | 'ms' | 'critChance' | 'critDamage' | 'hp' | 'lethality';

export interface ChampionStats {
  key: number; name: string; resource: string; tags: string[];
  /** Share of an attack that is wind-up; null = not in the data. */
  windup: number | null;
  hp: number; hpG: number; ad: number; adG: number; armor: number; armorG: number; mr: number; mrG: number;
  as: number; asRatio: number; asG: number; hpReg: number; hpRegG: number; ms: number; range: number;
  /** Critical strike damage multiplier without items (2 = 200%). */
  crit: number;
  mp: number; mpG: number; mpReg: number; mpRegG: number;
}
export interface SpellData {
  cd: number[]; cost: number[]; castTime: number | null; castTimeOld: number | null; channel: number | null;
  /** Index = ability rank. */
  values: Record<string, number[]>;
  calcs: Record<string, Calc>;
  sig: string;
}
export type Slot = 'Q' | 'W' | 'E' | 'R';
export interface KitData {
  slots: Record<Slot, { spell: string | null; name: string; maxRank: number; icon: string }>;
  passive: { name: string; icon: string; spell: string | null };
  spells: Record<string, SpellData>;
}
export type ItemStat =
  | 'ad' | 'ap' | 'as' | 'hp' | 'armor' | 'mr' | 'critChance' | 'critDamage' | 'haste' | 'lifesteal' | 'omnivamp' | 'lethality' | 'armorPen'
  | 'magicPenFlat' | 'magicPen' | 'mana' | 'hpRegen' | 'manaRegen' | 'ms' | 'msPct' | 'tenacity' | 'healPower' | 'slowResist';
export interface ItemData {
  name: string; total: number; base: number; from: number[]; into: number[]; depth: number; boots: boolean; unique: boolean;
  stats: Partial<Record<ItemStat, number>>;
  values: Record<string, number>; calcs: Record<string, Calc>;
  groups: string[]; text: string;
  /** Stats of the item that this model has no name for. */
  otherStats?: string[];
  /** Needs something other than gold. */
  needs?: string;
  /** Only for these kinds of champion ('Ranged', 'Melee'), or for one champion. */
  only?: string[];
  champion?: string;
  sig: string;
}
export interface RuneData { name: string; icon: string; values: Record<string, number>; calcs: Record<string, Calc>; text: string; sig: string }
export interface RuneStyleData { id: number; name: string; keystones: number[]; rows: number[][] }
export interface PatchData {
  format: number; patch: string; gameVersion: string; ddragon: string;
  champions: Record<string, ChampionStats>;
  kits: Record<string, KitData>;
  items: Record<string, ItemData>;
  /** How many items of a group a player may own. */
  groups: Record<string, number>;
  runes: Record<string, RuneData>;
  styles: RuneStyleData[];
  shards: number[][];
  /** Where the game files and Data Dragon disagree (the game files are used). */
  conflicts: { what: string; game: number | null; ddragon: number | null }[];
}

// ------------------------------------------------------------------ what the user sets up

export interface RunePage { primary: number; keystone: number; minors: number[]; secondary: number; secondaryMinors: number[]; shards: number[] }
/** Things that grow during a match and cannot be read from the build. */
export interface Progress {
  /** 0-1: how far Legend runes are stacked. */
  legend: number;
  /** Minutes on the clock (Gathering Storm, Conditioning). */
  minute: number;
  darkHarvestSouls: number;
  /** 0-1: Yun Tal's permanent critical strike chance. */
  yunTal: number;
}
export interface Loadout {
  champion: string; level: number; ranks: Record<Slot, number>;
  /** Kayn: 'base' | 'rhaast' | 'shadow'. */
  form?: string;
  items: number[]; runes: RunePage | null; progress: Progress;
}
/** Enemy as plain numbers. */
export interface TargetStats { hp: number; bonusHp: number; armor: number; mr: number }
export interface Scenario {
  attacker: Loadout;
  enemy: Loadout;
  /** Replaces the enemy's own health, armor and magic resist. */
  target: Partial<TargetStats>;
  seconds: number;
  /** false: the enemy stands still (training dummy). */
  enemyFights: boolean;
  /** Stuns, fears and suppression stop the other side. */
  crowdControl: boolean;
  /** 0-1: share of the time the attacker is in reach for basic attacks. */
  uptime: number;
  /** Ultimate available at the start. */
  useUltimate: boolean;
}
export const DEFAULT_PROGRESS: Progress = { legend: 1, minute: 25, darkHarvestSouls: 0, yunTal: 1 };

// ------------------------------------------------------------------ coverage

/**
 * verified: the formula comes from the game files and the rule from the game's own text (or a documented reference), with a unit test.
 * assumed: the numbers come from the game files, but part of the rule is our documented reading.
 * unsupported: not simulated. Never replaced by a guess.
 */
export type Trust = 'verified' | 'assumed' | 'unsupported';
export interface Mechanic { id: string; trust: Trust; note?: Text }
