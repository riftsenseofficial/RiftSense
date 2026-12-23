import type { SetData, SetRules } from '../../tft/types.ts';
import type { PatchData } from '../../theory/types.ts';
import { PACK_FORMAT, type LolPack, type TftPack } from '../schema.ts';

/**
 * The data shipped inside the app, in the form of a pack: what the very first update is compared with.
 * Sections the shipped files do not have stay empty and are reported as "recorded for the first time".
 */
export const bundledLol = (theory: PatchData): LolPack => ({
  kind: 'lol', format: PACK_FORMAT, version: theory.patch, patch: theory.patch, build: theory.gameVersion, notes: null, pending: [], theory, spells: {}, jungle: {}, objectives: {},
  experience: { total: [0], kill: [], minionShare: [], respawn: { seconds: [0], scalingFrom: 0, scalingEvery: 0, scalingCap: 0, points: [] }, killGold: null }, icons: { version: theory.ddragon, files: {} },
});
export const bundledTft = (set: SetData, rules: SetRules | null, patch: string, live: boolean): TftPack => ({
  kind: 'tft', format: PACK_FORMAT, version: `${set.set}-${patch}`, patch, build: 'app', notes: null, pending: [], set, live, augments: [], odds: null, streak: null, rules,
});
