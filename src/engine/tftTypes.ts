import type { Component } from '../data/tftItems';

export type Cost = 1 | 2 | 3 | 4 | 5;
export type Tier = 'S' | 'A' | 'B';
export type Playstyle = 'Fast 8' | 'Fast 9' | 'Slow Roll Lvl 6' | 'Slow Roll Lvl 5' | 'Hyper Roll' | 'Standard';

export interface CompUnit {
  id: string;
  name: string;
  cost: Cost;
  /** Star level you want it at (priority: 3 = 3-star carry). */
  stars: 1 | 2 | 3;
  /** Hex position: row 0 = front, 3 = back; col 0-6. */
  row: number;
  col: number;
  /** Best-in-slot completed item ids (see data/tftItems.ts). */
  items: string[];
  carry: boolean;
}

export interface TftComp {
  id: string;
  name: string;
  tier: Tier;
  playstyle: Playstyle;
  /** Level you aim to play this comp at. */
  level: number;
  units: CompUnit[];
  avgPlace: number;
  top4Rate: number;
  winRate: number;
  /** 0-100: how easily the comp adapts to different items / augments. */
  flexScore: number;
  tips: string[];
}

export interface ComponentFit {
  comp: TftComp;
  /** Completed BiS items you can craft right now (names). */
  craftable: string[];
  totalBis: number;
  /** 0-100 */
  score: number;
}

export interface PivotSuggestion {
  comp: TftComp;
  /** 0-100 "% Fit" */
  fit: number;
  haveUnits: string[];
  missingUnits: string[];
  craftable: string[];
  reason: string;
}

export interface EconomyAdvice {
  severity: 'info' | 'good' | 'warn' | 'critical';
  /** e.g. "Stage 3-2 • Level 6 now & keep 30g" */
  headline: string;
  detail: string;
  targetLevel: number;
  keepGold: number | null;
}

export type { Component };
