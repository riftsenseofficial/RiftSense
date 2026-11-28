import type { Build } from '../types/build';
import type { BuildStats } from '../services/metaApi';
import { generateAdaptiveBuild, type BuildFocus } from './buildGenerator';
import { neutralAnalysis, ROLE_UI } from './championGuide';
import { profileOf } from './draftEngine';
import type { DraftAnalysis, DraftDD, EnemyTraits, Role } from './types';

/**
 * Build presets for the Builds view:
 *  - "Vs this enemy team": the live counter build, re-generated whenever the enemy team locks in
 *    another champion (runes, boots, situational blocks named after the real enemy picks);
 *  - "Highest Win Rate": what Challenger / Grandmaster players really run on this champion and
 *    role this patch (RiftSense backend, Riot Match-V5). Only shown when that data exists;
 *  - four situational builds (Vs AD-heavy, Vs AP-heavy, Vs Burst/Dive, Vs Tanks + Healing), each
 *    with different boots, core items, secondary runes and shards.
 * No invented win rates: only the Highest Win Rate preset carries numbers, and they are real.
 */

export type PresetKind = 'adaptive' | 'real' | 'variant';

export interface BuildPreset {
  id: string;
  title: string;
  subtitle: string;
  kind: PresetKind;
  build: Build;
  /** Only for kind 'real': sampled high-elo games and their win rate (0-100). */
  games?: number;
  winRate?: number;
}

const NO_ENEMY: EnemyTraits = { dive: false, poke: false, apHeavy: false, adHeavy: false, healCount: 0, tankCount: 0, burstCount: 0, ccCount: 0 };

const VARIANTS: { id: string; focus: BuildFocus; title: string; subtitle: string; enemy: Partial<EnemyTraits> }[] = [
  { id: 'vs-ad', focus: 'ad', title: 'Vs AD-heavy', subtitle: 'Steelcaps, armor item, Bone Plating, armor shards', enemy: { adHeavy: true } },
  { id: 'vs-ap', focus: 'ap', title: 'Vs AP-heavy', subtitle: 'Mercury’s Treads, magic resist item, Second Wind', enemy: { apHeavy: true } },
  { id: 'vs-burst', focus: 'burst', title: 'Vs Burst / Dive', subtitle: 'Defensive item early, survive the opener', enemy: { burstCount: 3, dive: true } },
  { id: 'vs-tanks', focus: 'tanks', title: 'Vs Tanks + Healing', subtitle: 'Penetration, anti-heal, Cut Down', enemy: { tankCount: 3, healCount: 2 } },
];

const sig = (b: Build) => JSON.stringify([b.runes, b.items.starter, b.items.core]);

interface ItemInfo {
  tags?: string[];
  into?: number[];
  gold?: number;
  depth?: number;
  sr?: boolean;
}

/** The real high-elo build from backend stats, or null when there aren't enough games. */
export function realBuild(championId: number, role: Role, stats: BuildStats | null, base: Build | null, dd: DraftDD): BuildPreset | null {
  if (!stats || !base || stats.games < stats.min_games) return null;
  const info = (id: number) => dd.item(id) as ItemInfo | undefined;
  const isBoots = (id: number) => (info(id)?.tags ?? []).includes('Boots');
  const finished = (id: number) => {
    const it = info(id);
    if (!it || it.sr === false) return false;
    if (isBoots(id)) return (it.depth ?? 0) >= 2;
    return (it.into?.length ?? 0) === 0 && (it.gold ?? 0) >= 900;
  };
  const items = stats.items.filter((i) => finished(i.id));
  const boots = items.filter((i) => isBoots(i.id)).sort((a, b) => b.games - a.games)[0];
  const legendaries = items.filter((i) => !isBoots(i.id) && (info(i.id)?.gold ?? 0) >= 2000);
  // Most built legendaries first (that's the core), then the best win rate among them.
  const core = legendaries.sort((a, b) => b.games - a.games).slice(0, 5).sort((a, b) => b.score - a.score).slice(0, 3).map((i) => i.id);
  const runes = stats.runes[0];
  const spells = [...stats.spells].sort((a, b) => b.score - a.score)[0];
  if (core.length < 2 && !runes) return null;
  const champ = dd.champion(championId);
  const build: Build = {
    ...base,
    id: `${base.id}-highest-wr`,
    label: `${champ?.name ?? base.label} Highest WR`,
    runes: runes ? { primaryStyleId: runes.primary_style, subStyleId: runes.sub_style, selectedPerkIds: runes.perks } : base.runes,
    spells: spells ? [spells.ids[0], spells.ids[1]] : base.spells,
    items: { ...base.items, core: core.length >= 2 ? [...(boots ? [boots.id] : []), ...core] : base.items.core },
    note: `Real Challenger + Grandmaster games, patch ${stats.display_patch ?? '?'}`,
  };
  return {
    id: 'highest-wr',
    title: 'Highest Win Rate',
    subtitle: `${ROLE_UI[role]} · Challenger + GM · patch ${stats.display_patch ?? '?'}`,
    kind: 'real',
    build,
    games: stats.games,
    winRate: (100 * stats.wins) / Math.max(1, stats.games),
  };
}

/** All presets for one champion + role. `adaptive` is the counter build for the live draft. */
export function makePresets(championId: number, role: Role, adaptive: Build | null, dd: DraftDD, shardSlots: number[][] | null, stats: BuildStats | null = null): BuildPreset[] {
  const champ = dd.champion(championId);
  if (!champ || !profileOf(dd, championId)) return [];
  const out: BuildPreset[] = [];
  const seen = new Set<string>();
  const push = (p: BuildPreset) => {
    const key = sig(p.build);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };

  if (adaptive) push({ id: 'adaptive', title: 'Vs this enemy team', subtitle: adaptive.note ?? 'Follows the enemy picks live', kind: 'adaptive', build: adaptive });

  const base = neutralAnalysis(role);
  const standard = generateAdaptiveBuild(championId, base, dd, { shardSlots });
  const real = realBuild(championId, role, stats, standard, dd);
  if (real) push(real);

  for (const v of VARIANTS) {
    const analysis: DraftAnalysis = { ...base, matchup: { ...base.matchup, enemy: { ...NO_ENEMY, ...v.enemy } } };
    const b = generateAdaptiveBuild(championId, analysis, dd, { shardSlots, focus: v.focus });
    if (b) push({ id: v.id, title: v.title, subtitle: v.subtitle, kind: 'variant', build: { ...b, id: `${b.id}-${v.id}`, label: `${champ.name} ${v.title}` } });
  }
  return out;
}
