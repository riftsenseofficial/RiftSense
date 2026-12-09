/**
 * A complete, importable build for one champion. This is the contract Step 4's AI Draft engine
 * will fill in (matchup-specific runes + items); the importer only ever consumes this shape.
 */
export interface Build {
  id: string;
  /** Short label, also used as the rune page / item set name (e.g. "Galio vs Poke"). */
  label: string;
  /** 0 = valid for any champion. Auto-import only fires when this matches the locked-in pick. */
  championId: number;
  runes: {
    primaryStyleId: number;
    subStyleId: number;
    /** 4 primary + 2 secondary + 3 stat shards, in that order. */
    selectedPerkIds: number[];
  };
  spells: [number, number];
  items: {
    starter: number[];
    core: number[];
    situational: {
      antiAD?: number[];
      antiAP?: number[];
      /** Zhonya / Guardian Angel / Maw style items vs assassins. */
      antiBurst?: number[];
      /** Grievous Wounds vs healing champions. */
      antiHeal?: number[];
      /** Armor / magic penetration vs stacked health. */
      antiTank?: number[];
    };
  };
  /** Optional one-liner explaining the adaptation (shown in the UI). */
  note?: string;
  /**
   * Which enemy champions each situational block answers (names), and the order the blocks go
   * into the in-game shop (biggest threat first). Both optional: older builds just use the
   * default order without names.
   */
  situationalVs?: Partial<Record<SituationalKey, string[]>>;
  situationalOrder?: SituationalKey[];
  /**
   * v2.1.0 "Why this build": short reasons in English and Serbian (enemy comp summary, boots,
   * the biggest situational answers). Optional: presets from real games have none.
   */
  why?: { en: string; sr: string }[];
  /**
   * v2.4.0 smart scoring: Bayesian win-rate delta of every meta item of this champion (item win
   * rate minus the champion's base, small samples shrunk). Saved with the build so the in-game
   * overlay can weigh its live picks with it.
   */
  itemEdge?: Record<number, { delta: number; games: number }>;
  /** v2.4.0: "Why this build" lines for the smart-scored items (percentages), appended to `why`. */
  scoreWhy?: { en: string; sr: string }[];
}

export type SituationalKey = 'antiAD' | 'antiAP' | 'antiBurst' | 'antiHeal' | 'antiTank';

/** Mirrors importer.rs input types (camelCase). */
export interface RunePageInput {
  name: string;
  primaryStyleId: number;
  subStyleId: number;
  selectedPerkIds: number[];
}
export interface SpellsInput {
  spell1Id: number;
  spell2Id: number;
}
export interface ItemBlockInput {
  name: string;
  itemIds: number[];
}
export interface ItemSetInput {
  title: string;
  championId: number | null;
  blocks: ItemBlockInput[];
}
export interface BuildImportInput {
  runes?: RunePageInput;
  spells?: SpellsInput;
  itemSet?: ItemSetInput;
}
export interface StepResult {
  ok: boolean;
  error: string | null;
}
export interface ImportReport {
  runes: StepResult | null;
  spells: StepResult | null;
  itemSet: StepResult | null;
}
