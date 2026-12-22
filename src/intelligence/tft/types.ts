import { text, type Text } from '../lol/model.ts';
export { text, type Text };

/** How sure a number or a rule is. `unsupported` = known to exist, not calculated. */
export type Trust = 'verified' | 'assumed' | 'unsupported';

// ------------------------------------------------------------------ set data (scripts/tft/build-set.mjs)

export interface UnitStats { hp: number; ad: number; armor: number; mr: number; as: number; crit: number; critDamage: number; mana: number; startMana: number; range: number; moveSpeed: number | null }
export interface UnitData {
  id: string; name: string; cost: number; range: number | null; role: string | null; traits: string[];
  /** Must be unlocked before it can be in the shop; null = not known. */
  unlock: boolean | null;
  stats: UnitStats | null;
  ability: { name: string; text: string; scales: string[]; vars: Record<string, number[]> } | null;
}
export interface TraitData { id: string; name: string; text: string; levels: { min: number; vars: Record<string, number> }[] }
export type ItemKind = 'component' | 'completed' | 'emblem' | 'radiant' | 'artifact' | 'support' | 'other';
export interface ItemData {
  id: string; name: string; kind: ItemKind; recipe: string[] | null; unique: boolean; traits: string[]; vars: Record<string, number>; text: string;
  /** Numbers carried over from the last set whose files are public, plus published changes. */
  carried?: boolean;
  /** Id of the same item in the full set: effects are described once, under that id. */
  base?: string;
}
export interface SetData {
  set: number; name: string; patch: string; detail: 'full' | 'names'; source: string;
  units: UnitData[]; traits: TraitData[]; items: ItemData[];
  /** Riot's own item list for each unit role. */
  roleItems: Record<string, string[]>;
  /** Portrait files of a set that is no longer in the newest Data Dragon. */
  icons?: { version: string; units: Record<string, string> };
}

// ------------------------------------------------------------------ rules of a set (rules.ts)

/** A number with where it comes from. */
export interface Sourced<T> { value: T; trust: Exclude<Trust, 'unsupported'>; source: string; note?: Text }

export interface SetRules {
  set: number; patch: string;
  /** Chance of each cost at each level: odds[level][cost - 1]. */
  odds: Sourced<Record<number, number[]>>;
  poolCopies: Sourced<Record<number, number>>;
  /** Different champions of each cost that are in every shop pool from the start. */
  poolUnits: Sourced<Record<number, number>>;
  shopSlots: number; rerollCost: number;
  /** XP needed to go from this level to the next. */
  xpToNext: Sourced<Record<number, number>>;
  maxLevel: number;
  xpPerBuy: number; xpBuyCost: number; passiveXp: number;
  baseIncome: number; interestStep: number; maxInterest: number;
  /** Extra gold for a win or loss streak of at least `from` rounds. */
  streak: Sourced<{ from: number; gold: number }[]>;
  winGold: number;
  playerHealth: number;
  /** Damage of a lost round = this + one for each surviving enemy unit. */
  stageDamage: Sourced<Record<number, number>>;
  roundsPerStage: number;
  board: { rows: number; cols: number };
  bench: number;
  itemsPerUnit: number;
}
