import type { Build } from '../types/build';
import { isOpggBuild, type BuildStats } from '../services/metaApi';
import { explainBuild, generateAdaptiveBuild, withEnemyBoots, type BuildFocus } from './buildGenerator';
import { bayesDelta, baseWinRate, itemEdges, smartCore, withSmartScore } from './itemScore';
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
 * v2.4.0: "Vs this enemy team" ranks the meta items by Bayesian win-rate delta + enemy threat
 * matrix (engine/itemScore.ts) and explains the percentages in "Why this build".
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
  { id: 'vs-ad', focus: 'ad', title: 'Vs AD-heavy', subtitle: 'Plated Steelcaps, armor item, real rune page that fits AD damage', enemy: { adHeavy: true } },
  { id: 'vs-ap', focus: 'ap', title: 'Vs AP-heavy', subtitle: 'Mercury’s Treads, magic resist item, real rune page that fits AP damage', enemy: { apHeavy: true } },
  { id: 'vs-burst', focus: 'burst', title: 'Vs Burst / Dive', subtitle: 'Defensive item early, survive the opener', enemy: { burstCount: 3, dive: true } },
  { id: 'vs-tanks', focus: 'tanks', title: 'Vs Tanks + Healing', subtitle: 'Penetration, anti-heal, real rune page with Cut Down when played', enemy: { tankCount: 3, healCount: 2 } },
];

const sig = (b: Build) => JSON.stringify([b.runes, b.items.starter, b.items.core]);

// ------------------------------------------------------------------ real rune pages

type PageFocus = 'standard' | BuildFocus;
type StatPage = BuildStats['runes'][number];

const pct0 = (x: number) => `${Math.round(x * 100)}%`;
const pct1 = (x: number) => `${(x * 100).toFixed(1)}%`;

/** How well a real page fits a situation (0 = not specially). Only runes the page really has count. */
function fitScore(p: StatPage, focus: PageFocus): number {
  const has = (id: number) => p.perks.includes(id);
  const resolve = p.sub_style === 8400 || p.primary_style === 8400;
  switch (focus) {
    case 'ad':
      return (has(8473) ? 2 : 0) + (has(8429) ? 1 : 0) + (resolve ? 1 : 0);
    case 'ap':
      return (has(8444) ? 2 : 0) + (has(8429) ? 1 : 0) + (resolve ? 1 : 0);
    case 'burst':
      return (has(8473) ? 2 : 0) + (has(8444) ? 1 : 0) + (has(8439) || has(8437) ? 1 : 0) + (resolve ? 1 : 0);
    case 'tanks':
      return (has(8017) ? 2 : 0) + (has(8010) || has(8008) ? 1 : 0) + (has(8446) ? 1 : 0);
    default:
      return 0;
  }
}

const FOCUS_WHY: Record<BuildFocus, string> = {
  ad: 'vs AD damage',
  ap: 'vs AP damage',
  burst: 'vs burst / dive',
  tanks: 'vs tanks',
};

/**
 * The real rune page (one the champion's high-elo players actually run) that fits a situation best.
 * Pages with too few games are skipped; when no real page fits better, the most played one is used.
 */
export function realPage(stats: BuildStats | null, focus: PageFocus): { runes: Build['runes']; note: string } | null {
  const pages = stats?.runes ?? [];
  if (!pages.length) return null;
  const top = pages.reduce((a, b) => (b.games > a.games ? b : a));
  const total = pages.reduce((n, r) => n + r.games, 0) || 1;
  const candidates = pages.filter((p) => p.games >= Math.max(20, top.games * 0.02));
  let page = top;
  if (focus !== 'standard') {
    const best = [...candidates].sort((a, b) => fitScore(b, focus) - fitScore(a, focus) || b.games - a.games)[0];
    if (best && fitScore(best, focus) > fitScore(top, focus)) page = best;
  }
  const src = isOpggBuild(stats) ? stats.source : 'Challenger + Grandmaster';
  const share = pct0(page.games / total);
  const what = page === top ? 'Most played rune page' : `Most played page ${FOCUS_WHY[focus as BuildFocus]}`;
  return {
    runes: { primaryStyleId: page.primary_style, subStyleId: page.sub_style, selectedPerkIds: [...page.perks] },
    note: `${what}: ${share} of games, ${pct1(page.win_rate)} WR (${src}, patch ${stats?.display_patch ?? '?'})`,
  };
}

/** Enemy team -> which real page to run in "Vs this enemy team". */
function focusFor(analysis: DraftAnalysis | null | undefined): PageFocus {
  const e = analysis?.matchup.enemy;
  if (!e) return 'standard';
  if (e.burstCount >= 2 || e.dive) return 'burst';
  if (e.tankCount >= 2) return 'tanks';
  if (e.adHeavy) return 'ad';
  if (e.apHeavy) return 'ap';
  return 'standard';
}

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
  // Most built legendaries first (that's the core), then the biggest real edge among them:
  // v2.4.0 Bayesian win-rate delta vs the champion's own base win rate (small samples shrunk).
  const champBase = baseWinRate(stats);
  const edge = (i: { wins: number; games: number }) => bayesDelta(i.wins, i.games, champBase).delta;
  const core = legendaries.sort((a, b) => b.games - a.games).slice(0, 5).sort((a, b) => edge(b) - edge(a)).slice(0, 3).map((i) => i.id);
  const pages = stats.runes.filter((p) => p.games >= Math.max(20, (stats.runes[0]?.games ?? 0) * 0.02));
  const runes = [...pages].sort((a, b) => b.score - a.score)[0] ?? stats.runes[0];
  const spells = [...stats.spells].sort((a, b) => b.score - a.score)[0];
  if (core.length < 2 && !runes) return null;
  const op = isOpggBuild(stats) ? stats : null;
  // OP.GG: the real most built 3-item core path, starter and boots.
  const realCore = op && op.core.length >= 2 ? [...(op.boots ? [op.boots] : []), ...op.core] : null;
  const source = op ? op.source : 'Challenger + GM';
  const champ = dd.champion(championId);
  const build: Build = {
    ...base,
    id: `${base.id}-highest-wr`,
    label: `${champ?.name ?? base.label} Highest WR`,
    runes: runes ? { primaryStyleId: runes.primary_style, subStyleId: runes.sub_style, selectedPerkIds: runes.perks } : base.runes,
    spells: spells ? [spells.ids[0], spells.ids[1]] : base.spells,
    items: {
      ...base.items,
      starter: op && op.starter.length ? op.starter : base.items.starter,
      core: realCore ?? (core.length >= 2 ? [...(boots ? [boots.id] : []), ...core] : base.items.core),
    },
    note: `Real games (${source}), patch ${stats.display_patch ?? '?'}`,
  };
  return {
    id: 'highest-wr',
    title: 'Highest Win Rate',
    subtitle: `${ROLE_UI[role]} · ${source} · patch ${stats.display_patch ?? '?'}`,
    kind: 'real',
    build,
    games: stats.games,
    winRate: (100 * stats.wins) / Math.max(1, stats.games),
  };
}

/** All presets for one champion + role. `adaptive` is the counter build for the live draft. */
export function makePresets(
  championId: number,
  role: Role,
  adaptive: Build | null,
  dd: DraftDD,
  shardSlots: number[][] | null,
  stats: BuildStats | null = null,
  analysisOf: DraftAnalysis | null = null,
): BuildPreset[] {
  const champ = dd.champion(championId);
  if (!champ || !profileOf(dd, championId)) return [];
  const out: BuildPreset[] = [];
  const seen = new Set<string>();
  const edges = itemEdges(stats);
  const push = (p: BuildPreset) => {
    // v2.1.0 "Why this build": explained against the REAL draft, whatever preset it is.
    if (analysisOf) p = { ...p, build: { ...p.build, why: [...explainBuild(p.build, analysisOf.matchup, dd), ...(p.build.scoreWhy ?? [])] } };
    // v2.4.0: every preset carries the item edges, so the live overlay can use them whatever is picked.
    if (!p.build.itemEdge && Object.keys(edges).length) p = { ...p, build: { ...p.build, itemEdge: edges } };
    const key = sig(p.build);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };

  // Runes always come from real pages when the champion has them (the generator only knows archetypes).
  const withReal = (b: Build, focus: PageFocus): Build => {
    const page = realPage(stats, focus);
    return page ? { ...b, runes: page.runes, note: b.note ? `${b.note} · ${page.note}` : page.note } : b;
  };

  const base = neutralAnalysis(role);
  const standard = generateAdaptiveBuild(championId, base, dd, { shardSlots });
  const real = realBuild(championId, role, stats, standard, dd);

  // "Vs this enemy team": the real meta starter / boots / core path of this champion + role
  // (OP.GG), with the generator's situational blocks named after the real enemy picks. The
  // generator alone only knows archetypes, so its items are used only when there is no meta data.
  if (adaptive) {
    const meta = real && isOpggBuild(stats) ? real.build : null;
    const metaTeam: Build | null = meta
      ? { ...adaptive, spells: meta.spells, items: { ...adaptive.items, starter: meta.items.starter, core: withEnemyBoots(meta.items.core, adaptive.items.core, standard?.items.core, dd) } }
      : null;
    // v2.4.0: the core slots after the first item follow the smart score (Bayesian WR delta +
    // enemy threat matrix) among the champion's most built legendaries.
    const vsTeam: Build = metaTeam ? withSmartScore(metaTeam, smartCore(metaTeam.items.core, stats, analysisOf?.matchup ?? null, dd)) : adaptive;
    push({ id: 'adaptive', title: 'Vs this enemy team', subtitle: adaptive.note ?? 'Follows the enemy picks live', kind: 'adaptive', build: withReal(vsTeam, focusFor(analysisOf)) });
  }
  if (real) push(real);

  for (const v of VARIANTS) {
    const analysis: DraftAnalysis = { ...base, matchup: { ...base.matchup, enemy: { ...NO_ENEMY, ...v.enemy } } };
    const b = generateAdaptiveBuild(championId, analysis, dd, { shardSlots, focus: v.focus });
    if (b) push({ id: v.id, title: v.title, subtitle: v.subtitle, kind: 'variant', build: withReal({ ...b, id: `${b.id}-${v.id}`, label: `${champ.name} ${v.title}` }, v.focus) });
  }
  return out;
}
