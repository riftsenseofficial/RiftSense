import type { BuildStats } from '../services/metaApi';
import type { Build } from '../types/build';
import type { DraftAnalysis, DraftDD, TacticalProfile } from './types';

/**
 * v2.4.0 smart item scoring, 3 layers (same math as backend/app/services/item_scoring.py):
 *
 * 1. Bayesian win-rate delta: an item's real contribution = its win rate MINUS the champion's base
 *    win rate, with small samples pulled towards the base first (Beta prior worth PRIOR_GAMES games
 *    at the base rate): shrunk = (wins + k * base) / (games + k), delta = shrunk - base.
 *    k = 600 is the empirical-Bayes value for item win rates that really differ by ~2 pp.
 * 2. Enemy threat matrix (champion select): items carry tags (anti-heal, anti-tank, magic-resist,
 *    armor, anti-burst, mobility); the enemy draft weighs every tag 0..1 and items that answer it
 *    get up to THREAT_SCALE (4 pp) on top.
 * 3. Live (Live Client API): every enemy's share of the enemy team's gold + KDA re-weights the same
 *    tags (see dynamicBuild.ts), so the next items follow whoever is really fed right now.
 *
 * Data: per-item games / wins come from the meta source the app already uses (OP.GG Ranked
 * Solo/Duo Emerald+, else the RiftSense backend's Challenger + Grandmaster sample). Nothing is
 * invented: without stats there is no delta, only the threat part.
 */

export type ItemTag = 'anti-heal' | 'anti-tank' | 'magic-resist' | 'armor' | 'anti-burst' | 'mobility';
export const ITEM_TAGS: ItemTag[] = ['anti-heal', 'anti-tank', 'magic-resist', 'armor', 'anti-burst', 'mobility'];
export type TagWeights = Record<ItemTag, number>;

export const PRIOR_GAMES = 600;
export const THREAT_SCALE = 0.04;

const CURATED: Record<number, ItemTag[]> = {
  3033: ['anti-heal', 'anti-tank'], // Mortal Reminder
  3123: ['anti-heal'], // Executioner's Calling
  6609: ['anti-heal'], // Chempunk Chainsword
  3165: ['anti-heal'], // Morellonomicon
  3916: ['anti-heal'], // Oblivion Orb
  3075: ['anti-heal', 'armor'], // Thornmail
  3076: ['anti-heal', 'armor'], // Bramble Vest
  3036: ['anti-tank'], // Lord Dominik's Regards
  3153: ['anti-tank'], // Blade of the Ruined King
  3071: ['anti-tank'], // Black Cleaver
  6694: ['anti-tank'], // Serylda's Grudge
  3135: ['anti-tank'], // Void Staff
  3137: ['anti-tank'], // Cryptbloom
  6653: ['anti-tank'], // Liandry's Torment
  3302: ['anti-tank'], // Terminus
  3157: ['anti-burst', 'armor'], // Zhonya's Hourglass
  3026: ['anti-burst', 'armor'], // Guardian Angel
  3102: ['anti-burst', 'magic-resist'], // Banshee's Veil
  3156: ['anti-burst', 'magic-resist'], // Maw of Malmortius
  3814: ['anti-burst'], // Edge of Night
  6333: ['anti-burst', 'armor'], // Death's Dance
  3053: ['anti-burst'], // Sterak's Gage
  3047: ['armor'], // Plated Steelcaps
  3111: ['magic-resist'], // Mercury's Treads
  3143: ['armor'], // Randuin's Omen
  3110: ['armor'], // Frozen Heart
  2504: ['magic-resist'], // Kaenic Rookern
  3065: ['magic-resist'], // Spirit Visage
  4401: ['magic-resist'], // Force of Nature
  3116: ['mobility'], // Rylai's Crystal Scepter
  6631: ['mobility'], // Stridebreaker
  3142: ['mobility'], // Youmuu's Ghostblade
  3078: ['mobility'], // Trinity Force
  3742: ['mobility', 'armor'], // Dead Man's Plate
};
const DD_TAG: Record<string, ItemTag> = { SpellBlock: 'magic-resist', Armor: 'armor', ArmorPenetration: 'anti-tank', MagicPenetration: 'anti-tank', NonbootsMovement: 'mobility' };

/** Curated tags plus the ones the item's Data Dragon tags imply. */
export function itemTags(id: number, ddTags: string[] = []): ItemTag[] {
  const out = new Set<ItemTag>(CURATED[id] ?? []);
  for (const t of ddTags) if (DD_TAG[t]) out.add(DD_TAG[t]);
  return [...out];
}

export const TAG_LABEL: Record<ItemTag, { en: string; sr: string }> = {
  'anti-heal': { en: 'anti-heal', sr: 'anti-heal' },
  'anti-tank': { en: 'anti-tank', sr: 'anti-tank' },
  'magic-resist': { en: 'magic resist', sr: 'magic resist' },
  armor: { en: 'armor', sr: 'armor' },
  'anti-burst': { en: 'anti-burst', sr: 'anti-burst' },
  mobility: { en: 'mobility', sr: 'mobilnost' },
};

// ------------------------------------------------------------------------- layer 1

export function bayesDelta(wins: number, games: number, baseWr: number, k = PRIOR_GAMES): { shrunk: number; delta: number } {
  const base = Math.min(1, Math.max(0, baseWr));
  if (games <= 0) return { shrunk: base, delta: 0 };
  const shrunk = (wins + k * base) / (games + k);
  return { shrunk, delta: shrunk - base };
}

/** Champion base win rate of a meta sample (0.5 when unknown). */
export function baseWinRate(stats: BuildStats | null | undefined): number {
  if (!stats || stats.games <= 0 || stats.wins <= 0) return 0.5;
  return stats.wins / stats.games;
}

export interface ItemEdge {
  delta: number;
  games: number;
}

/** Bayesian delta of every meta item of this champion (what the live overlay reuses). */
export function itemEdges(stats: BuildStats | null | undefined): Record<number, ItemEdge> {
  const out: Record<number, ItemEdge> = {};
  if (!stats) return out;
  const base = baseWinRate(stats);
  for (const it of stats.items ?? []) {
    if (it.games <= 0) continue;
    out[it.id] = { delta: Math.round(bayesDelta(it.wins, it.games, base).delta * 10000) / 10000, games: it.games };
  }
  return out;
}

/**
 * v2.9.0 win-rate bias correction (same as item_scoring.corrected_edges in the backend).
 *
 * Raw item win rates are inflated for every finished item: a player who completes a 2,000+ gold
 * item is usually ahead already, so "games with item X" win more than the champion's base even when
 * X is average. That shared lift says nothing about which item is better, but it makes the meta
 * items (which have stats) beat a situational answer (which often has none). Fix: subtract the
 * games-weighted mean delta of the champion's legendary items, so an average legendary is 0 and
 * only the difference between items is left.
 * Snowball items (stacking gold / kill items) mostly measure "already winning": their delta is 0.
 * What is NOT corrected (no data for it): gold difference at purchase time and player skill.
 */
export const SNOWBALL_ITEMS = new Set<number>([3041, 1082, 6697]); // Mejai's Soulstealer, Dark Seal, Hubris

export interface CorrectedEdge extends ItemEdge {
  /** Delta after removing the shared "finished an item" lift (what the coach uses). */
  corrected: number;
}

export function correctedEdges(edges: Record<number, ItemEdge>, isLegendary: (id: number) => boolean): { edges: Record<number, CorrectedEdge>; lift: number } {
  let sum = 0;
  let games = 0;
  for (const [k, e] of Object.entries(edges)) {
    const id = Number(k);
    if (!isLegendary(id) || SNOWBALL_ITEMS.has(id) || e.games <= 0) continue;
    sum += e.delta * e.games;
    games += e.games;
  }
  const lift = games > 0 ? sum / games : 0;
  const out: Record<number, CorrectedEdge> = {};
  for (const [k, e] of Object.entries(edges)) {
    const id = Number(k);
    const corrected = SNOWBALL_ITEMS.has(id) ? 0 : isLegendary(id) ? e.delta - lift : e.delta;
    out[id] = { ...e, corrected: Math.round(corrected * 10000) / 10000 };
  }
  return { edges: out, lift: Math.round(lift * 10000) / 10000 };
}

// ------------------------------------------------------------------------- layer 2

const zero = (): TagWeights => ({ 'anti-heal': 0, 'anti-tank': 0, 'magic-resist': 0, armor: 0, 'anti-burst': 0, mobility: 0 });
const clamp01 = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 10000) / 10000;

export interface DraftThreats {
  weights: TagWeights;
  /** Which enemy picks each tag answers. */
  who: Record<ItemTag, string[]>;
}

/** Enemy draft -> weight of every item tag (0..1). Nothing picked = all 0. */
export function draftThreats(m: DraftAnalysis['matchup']): DraftThreats {
  const foes = m.enemies ?? [];
  const named = (pred: (p: TacticalProfile) => boolean) => foes.filter((e) => pred(e.profile)).map((e) => e.name);
  const who: Record<ItemTag, string[]> = {
    armor: named((p) => p.dmg[0] >= 60),
    'magic-resist': named((p) => p.dmg[1] >= 60),
    'anti-heal': named((p) => p.flags.includes('heal')),
    'anti-tank': named((p) => p.arch === 'tank' || p.flags.includes('tank')),
    'anti-burst': named((p) => p.flags.includes('burst')),
    mobility: named((p) => p.flags.includes('dive')),
  };
  const b = m.enemyBalance;
  if (!b.picked) return { weights: zero(), who };
  return {
    weights: {
      armor: clamp01((b.adPercent - 40) / 40),
      'magic-resist': clamp01((b.apPercent - 40) / 40),
      'anti-heal': clamp01(Math.max(m.enemy.healCount, who['anti-heal'].length) / 2),
      'anti-tank': clamp01(Math.max(m.enemy.tankCount, who['anti-tank'].length) / 2),
      'anti-burst': clamp01(Math.max(m.enemy.burstCount, who['anti-burst'].length) / 3),
      mobility: clamp01(who.mobility.length / 3),
    },
    who,
  };
}

// ------------------------------------------------------------------------- scoring

export interface ScoredItem {
  id: number;
  games: number;
  winRate: number;
  delta: number;
  threatBonus: number;
  /** Tags of the item that this enemy really calls for, strongest first. */
  answers: ItemTag[];
  score: number;
}

/** Strongest answer counts fully, a second one half; capped at THREAT_SCALE. */
export function threatBonus(tags: ItemTag[], w: TagWeights): { bonus: number; answers: ItemTag[] } {
  const hit = tags.filter((t) => w[t] > 0).sort((a, b) => w[b] - w[a]);
  if (!hit.length) return { bonus: 0, answers: [] };
  const raw = w[hit[0]] + (hit[1] ? 0.5 * w[hit[1]] : 0);
  return { bonus: Math.min(1, raw) * THREAT_SCALE, answers: hit };
}

export function scoreItems(items: { id: number; games: number; wins: number }[], baseWr: number, w: TagWeights, tagsOf: (id: number) => ItemTag[]): ScoredItem[] {
  return items
    .filter((it) => it.games > 0)
    .map((it) => {
      const { delta } = bayesDelta(it.wins, it.games, baseWr);
      const { bonus, answers } = threatBonus(tagsOf(it.id), w);
      return { id: it.id, games: it.games, winRate: it.wins / it.games, delta, threatBonus: bonus, answers, score: delta + bonus };
    })
    .sort((a, b) => b.score - a.score || b.games - a.games);
}

const pp = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pp`;
const pc = (x: number) => `${Math.round(x * 100)}%`;
const num = (n: number) => n.toLocaleString('en-US');
const list = (names: string[]) => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3}`);

/**
 * "Vs this enemy team" with real meta data: keep the meta boots / first item, then fill the next
 * core slots with the best smart score among the champion's most built finished legendaries.
 * Returns the new core, the per-item edges (saved with the build for the live overlay) and the
 * "Why this build" lines with the percentages.
 */
export function smartCore(
  metaCore: number[],
  stats: BuildStats | null,
  m: DraftAnalysis['matchup'] | null,
  dd: DraftDD,
): { core: number[]; edges: Record<number, ItemEdge>; why: { en: string; sr: string }[] } {
  const edges = itemEdges(stats);
  if (!stats || !stats.items?.length || metaCore.length < 2) return { core: metaCore, edges, why: [] };
  type Info = { tags?: string[]; into?: number[]; gold?: number; sr?: boolean; name?: string };
  const info = (id: number) => dd.item(id) as Info | undefined;
  const isBoots = (id: number) => (info(id)?.tags ?? []).includes('Boots');
  const legendary = (id: number) => {
    const it = info(id);
    return Boolean(it) && it?.sr !== false && !isBoots(id) && (it?.into?.length ?? 0) === 0 && (it?.gold ?? 0) >= 2000;
  };
  const base = baseWinRate(stats);
  const threats = m ? draftThreats(m) : { weights: zero(), who: {} as Record<ItemTag, string[]> };
  const tagsOf = (id: number) => itemTags(id, info(id)?.tags ?? []);
  // The pool: most built legendaries (a real, tested option), never a 5-game curiosity.
  const pool = stats.items.filter((i) => legendary(i.id)).sort((a, b) => b.games - a.games).slice(0, 8);
  const scored = scoreItems(pool, base, threats.weights, tagsOf);
  const bootsAt = metaCore.findIndex(isBoots);
  const fixed = metaCore.filter((id, i) => i === bootsAt || id === metaCore.find((x) => !isBoots(x)));
  const slots = metaCore.length - fixed.length;
  const picked = scored.filter((s) => !fixed.includes(s.id)).slice(0, Math.max(0, slots));
  const core = [...fixed, ...picked.map((s) => s.id)];

  const name = (id: number) => info(id)?.name ?? `Item ${id}`;
  const why: { en: string; sr: string }[] = [];
  for (const s of picked.slice(0, 2)) {
    const t = s.answers[0];
    const vs = t ? threats.who[t] ?? [] : [];
    const head = `${name(s.id)}: ${pp(s.delta)}`;
    const en = `${head} win rate vs the champion's ${pc(base)} base (Bayesian, ${num(s.games)} games)${t ? `, answers ${TAG_LABEL[t].en} ${pc(threats.weights[t])}${vs.length ? ` (vs ${list(vs)})` : ''}` : ''}.`;
    const sr = `${head} winrate u odnosu na osnovnih ${pc(base)} šampiona (Bayes, ${num(s.games)} partija)${t ? `, kontrira ${TAG_LABEL[t].sr} ${pc(threats.weights[t])}${vs.length ? ` (protiv ${list(vs)})` : ''}` : ''}.`;
    why.push({ en, sr });
  }
  return { core, edges, why };
}

/** Attach the edges + reasons to a build (kept when the overlay reads the saved build). */
export function withSmartScore(build: Build, res: ReturnType<typeof smartCore>): Build {
  return { ...build, items: { ...build.items, core: res.core }, itemEdge: res.edges, scoreWhy: res.why };
}
