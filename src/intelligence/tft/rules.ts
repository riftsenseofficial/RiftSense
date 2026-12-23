import { releasedRules } from '../gamedata/registry.ts';
import { text, type SetRules } from './types.ts';

/**
 * Economy and shop rules, one entry per set. Nothing here is shared silently between sets: a new set
 * gets its own entry. Sources are listed in docs/TFT_INTELLIGENCE.md.
 */
const ODDS_17: Record<number, number[]> = {
  1: [100], 2: [100], 3: [75, 25], 4: [55, 30, 15], 5: [45, 33, 20, 2], 6: [30, 40, 25, 5], 7: [19, 30, 40, 10, 1],
  8: [15, 20, 32, 30, 3], 9: [10, 17, 25, 33, 15], 10: [5, 10, 20, 40, 25], 11: [1, 2, 12, 50, 35],
};

const STREAK = {
  value: [{ from: 3, gold: 1 }, { from: 5, gold: 2 }, { from: 6, gold: 3 }], trust: 'assumed' as const, source: 'wiki TFT:Gold',
  note: text('The wiki pays from the third round of a streak, tftips.app from the second.', 'Wiki plaća od treće runde niza, tftips.app od druge.'),
};
const common = {
  shopSlots: 5, rerollCost: 2, xpPerBuy: 4, xpBuyCost: 4, passiveXp: 2, baseIncome: 5, interestStep: 10, maxInterest: 5, winGold: 1,
  playerHealth: 100, roundsPerStage: 7, board: { rows: 4, cols: 7 }, bench: 9, itemsPerUnit: 3, streak: STREAK,
};
const DAMAGE = { 1: 0, 2: 2, 3: 6, 4: 7, 5: 10, 6: 12, 7: 17, 8: 150 };

const RULES: SetRules[] = [
  {
    set: 17, patch: '16.24 files', ...common, maxLevel: 10,
    odds: { value: ODDS_17, trust: 'verified', source: 'game file (map22, 16.24)' },
    poolCopies: { value: { 1: 30, 2: 25, 3: 18, 4: 10, 5: 9 }, trust: 'assumed', source: 'tftacademy.com, tftanalytics.com' },
    poolUnits: { value: { 1: 14, 2: 13, 3: 13, 4: 14, 5: 8 }, trust: 'assumed', source: 'CommunityDragon 16.24', note: text('Champions that only an augment gives are not counted.', 'Šampioni koje daje samo augment nijesu brojani.') },
    xpToNext: { value: { 1: 2, 2: 2, 3: 6, 4: 10, 5: 20, 6: 36, 7: 60, 8: 68, 9: 68 }, trust: 'assumed', source: 'patch notes 16.1' },
    stageDamage: { value: DAMAGE, trust: 'assumed', source: 'tftips.app' },
  },
  {
    set: 19, patch: '19.2', ...common, maxLevel: 10,
    odds: {
      value: ODDS_17, trust: 'assumed', source: 'tftanalytics.com (19.1 game data), same as the set 17 and 18 game file',
      note: text('Three other pages show 16/30/43/10/1 for level 7, the value before patch 17.1.', 'Tri druge stranice za nivo 7 prikazuju 16/30/43/10/1, vrijednost prije patcha 17.1.'),
    },
    poolCopies: { value: { 1: 30, 2: 25, 3: 18, 4: 10, 5: 9 }, trust: 'verified', source: 'patch notes 19.1, tftacademy.com' },
    poolUnits: { value: { 1: 14, 2: 13, 3: 14, 4: 13, 5: 8 }, trust: 'assumed', source: 'tftacademy.com', note: text('Champions you have to unlock are left out. Add the ones that are unlocked in your example.', 'Šampioni koji se otključavaju nijesu uračunati. Dodaj one koji su otključani u tvom primjeru.') },
    xpToNext: { value: { 1: 2, 2: 2, 3: 6, 4: 10, 5: 20, 6: 36, 7: 60, 8: 68, 9: 68 }, trust: 'verified', source: 'patch notes 19.1, wiki TFT:Experience' },
    stageDamage: { value: DAMAGE, trust: 'assumed', source: 'tftips.app' },
  },
];

/** The set this version of the app was built for. */
export const CURRENT_SET = 19;
export const setsWithRules = (): number[] => RULES.map((r) => r.set).sort((a, b) => b - a);
/** The rules written into the app; what the update pipeline starts from. */
export const bundledRules = (set: number): SetRules | null => RULES.find((r) => r.set === set) ?? null;
/** No rules for a set = null, never the rules of another set. A published update comes before the app's own copy. */
export const rulesOf = (set: number): SetRules | null => releasedRules(set) ?? bundledRules(set);
