import type { Build } from '../types/build';
import { generateAdaptiveBuild } from './buildGenerator';
import { neutralAnalysis, ROLE_UI } from './championGuide';
import { profileOf } from './draftEngine';
import type { DraftAnalysis, DraftDD, EnemyTraits, Role } from './types';

/**
 * Build presets for the Builds view. Every preset is a REAL output of the build generator for a
 * different situation (matchup-adjusted, standard, vs AD, vs AP, vs burst, vs tanks). The
 * win-rate / games numbers attached to presets, and the OTP / Pro cards, are SAMPLE data (there is
 * no public source for them) and the UI labels them as such.
 */

export type PresetKind = 'adaptive' | 'standard' | 'variant';

export interface BuildPreset {
  id: string;
  title: string;
  subtitle: string;
  kind: PresetKind;
  build: Build;
  /** Sample numbers: deterministic per champion + preset, NOT match data. */
  winRate: number;
  games: number;
}

export interface SampleBuildCard {
  id: string;
  player: string;
  detail: string;
  preset: BuildPreset;
  /** Enemy champion shown after "vs" (a real champion from the current draft, when known). */
  vsChampionId: number | null;
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

const NO_ENEMY: EnemyTraits = { dive: false, poke: false, apHeavy: false, adHeavy: false, healCount: 0, tankCount: 0, burstCount: 0, ccCount: 0 };

const VARIANTS: { id: string; title: string; subtitle: string; enemy: Partial<EnemyTraits> }[] = [
  { id: 'vs-ad', title: 'Vs AD-heavy', subtitle: 'Armor shard, anti-AD items', enemy: { adHeavy: true } },
  { id: 'vs-ap', title: 'Vs AP-heavy', subtitle: 'Magic resist shard, anti-AP items', enemy: { apHeavy: true } },
  { id: 'vs-burst', title: 'Vs burst / dive', subtitle: 'Survive the opener', enemy: { burstCount: 3, dive: true } },
  { id: 'vs-tanks', title: 'Vs tanks + healing', subtitle: 'Penetration and anti-heal', enemy: { tankCount: 3, healCount: 2 } },
];

const sig = (b: Build) => JSON.stringify([b.runes, b.spells, b.items]);

function withStats(championId: number, role: Role, p: Omit<BuildPreset, 'winRate' | 'games'>, boost: number): BuildPreset {
  const h = hash(`${championId}:${role}:${p.id}`);
  return { ...p, winRate: Math.round((49.2 + boost + h * 2.6) * 10) / 10, games: Math.round(6000 + h * 96000) };
}

/** All presets for one champion + role. `adaptive` is the matchup-aware build already computed by the page. */
export function makePresets(championId: number, role: Role, adaptive: Build | null, dd: DraftDD, shardSlots: number[][] | null): BuildPreset[] {
  const champ = dd.champion(championId);
  if (!champ || !profileOf(dd, championId)) return [];
  const out: BuildPreset[] = [];
  const seen = new Set<string>();
  const push = (p: Omit<BuildPreset, 'winRate' | 'games'>, boost: number) => {
    const key = sig(p.build);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(withStats(championId, role, p, boost));
  };

  if (adaptive) push({ id: 'adaptive', title: 'AI Adaptive', subtitle: adaptive.note ?? 'Adjusted to this draft', kind: 'adaptive', build: adaptive }, 1.4);

  const base = neutralAnalysis(role);
  const standard = generateAdaptiveBuild(championId, base, dd, { shardSlots });
  if (standard) push({ id: 'standard', title: `Standard ${ROLE_UI[role]}`, subtitle: 'Archetype template, no matchup input', kind: 'standard', build: { ...standard, label: `${champ.name} ${ROLE_UI[role]}`, note: undefined } }, 0.6);

  for (const v of VARIANTS) {
    const analysis: DraftAnalysis = { ...base, matchup: { ...base.matchup, enemy: { ...NO_ENEMY, ...v.enemy } } };
    const b = generateAdaptiveBuild(championId, analysis, dd, { shardSlots });
    if (b) push({ id: v.id, title: v.title, subtitle: v.subtitle, kind: 'variant', build: { ...b, id: `${b.id}-${v.id}`, label: `${champ.name} ${v.title.toLowerCase()}` } }, 0);
  }
  return out;
}

const OTP_TAGS = [
  { player: 'PlayerOne #TUN', detail: 'MASTER 1156 LP' },
  { player: 'SamplePlayer #EUW', detail: 'CHALLENGER 1342 LP' },
];
const PRO_NAMES = ['Sample Pro 1', 'Sample Pro 2', 'Sample Pro 3', 'Sample Pro 4', 'Sample Pro 5', 'Sample Pro 6'];
const WHEN = ['5 days ago', '5 days ago', 'Last week', 'Last week', 'Last week', '2 weeks ago'];

/** Sample OTP + Pro cards built from the real presets (placeholder players and dates). */
export function sampleCards(presets: BuildPreset[], enemyIds: number[]): { otp: SampleBuildCard[]; pro: SampleBuildCard[] } {
  if (!presets.length) return { otp: [], pro: [] };
  const pick = (i: number) => presets[i % presets.length]!;
  const vs = (i: number) => (enemyIds.length ? enemyIds[i % enemyIds.length]! : null);
  return {
    otp: OTP_TAGS.slice(0, 1).map((t, i) => ({ id: `otp-${i}`, player: t.player, detail: t.detail, preset: pick(1), vsChampionId: null })),
    pro: PRO_NAMES.map((name, i) => ({ id: `pro-${i}`, player: name, detail: WHEN[i]!, preset: pick(i + 1), vsChampionId: vs(i) })),
  };
}

/** The second summoner-spell pair shown next to the build's own. */
export function altSpells(role: Role, current: [number, number]): [number, number] {
  const F = 4, IGN = 14, TP = 12, SMITE = 11, HEAL = 7, EXH = 3, BAR = 21, GHOST = 6, CLEANSE = 1;
  const candidates: Record<Role, [number, number][]> = {
    TOP: [[F, TP], [F, IGN], [F, GHOST]],
    JUNGLE: [[F, SMITE], [GHOST, SMITE]],
    MIDDLE: [[F, IGN], [F, TP], [F, BAR]],
    BOTTOM: [[F, HEAL], [F, BAR], [F, CLEANSE]],
    UTILITY: [[F, IGN], [F, EXH], [F, HEAL]],
  };
  const same = (a: [number, number]) => a.every((x) => current.includes(x));
  return candidates[role].find((c) => !same(c)) ?? [F, IGN];
}
