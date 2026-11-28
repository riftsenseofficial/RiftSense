import type { Build } from '../types/build';
import { generateAdaptiveBuild } from './buildGenerator';
import { profileOf } from './draftEngine';
import { PROFILES } from './profiles';
import type { DraftAnalysis, DraftDD, Role, TeamBalance, TraitScore } from './types';

/**
 * "Champion guide" helpers for the Tier List / Champions tabs: roles, a neutral (no-draft) build,
 * skill-order priority and counters. All of it is derived from the same hand-curated profiles as
 * the draft engine, NOT from match statistics.
 */

// ---------------------------------------------------------------- roles

export const ROLE_UI: Record<Role, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };
export const ROLE_ORDER: Role[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

/** Roles a champion is played in: curated list, else a guess from Data Dragon tags. */
export function rolesOf(slug: string, tags: string[]): Role[] {
  const curated = PROFILES[slug]?.roles;
  if (curated && curated.length) return curated;
  const has = (t: string) => tags.includes(t);
  if (has('Marksman')) return ['BOTTOM'];
  if (has('Support')) return ['UTILITY'];
  if (has('Assassin')) return has('Mage') ? ['MIDDLE'] : ['MIDDLE', 'JUNGLE'];
  if (has('Mage')) return ['MIDDLE'];
  if (has('Tank')) return ['TOP', 'JUNGLE'];
  if (has('Fighter')) return ['TOP'];
  return ['MIDDLE'];
}

// ---------------------------------------------------------------- neutral build

const NO_TRAIT: TraitScore = { value: 0, rating: 'Low' };
const EMPTY_BALANCE: TeamBalance = {
  picked: 0,
  adPercent: 0,
  apPercent: 0,
  truePercent: 0,
  engage: NO_TRAIT,
  frontline: NO_TRAIT,
  waveclear: NO_TRAIT,
  scaling: NO_TRAIT,
};

/** A draft with no information: the generator then returns the archetype's standard build. */
export function neutralAnalysis(role: Role): DraftAnalysis {
  return {
    userRole: role,
    teamWithoutUser: EMPTY_BALANCE,
    needs: [],
    matchup: {
      laneOpponent: null,
      enemy: { dive: false, poke: false, apHeavy: false, adHeavy: false, healCount: 0, tankCount: 0, burstCount: 0, ccCount: 0 },
      enemyBalance: EMPTY_BALANCE,
    },
    recommendations: [],
    bans: [],
  };
}

/** Standard (matchup-neutral) build for a champion in a role. Same shape the importer already takes. */
export function standardBuild(championId: number, role: Role, dd: DraftDD, shardSlots: number[][] | null): Build | null {
  const champ = dd.champion(championId);
  const built = generateAdaptiveBuild(championId, neutralAnalysis(role), dd, { shardSlots });
  if (!champ || !built) return null;
  return {
    ...built,
    id: `${champ.id.toLowerCase()}-${role.toLowerCase()}-standard`,
    label: `${champ.name} ${ROLE_UI[role]}`,
    note: `Standard ${ROLE_UI[role]} build for ${champ.name}. Runes and items come from the archetype template, so no matchup adjustments.`,
  };
}

// ---------------------------------------------------------------- skill order

export type Skill = 'Q' | 'W' | 'E';

/**
 * Max-priority overrides for popular champions (first = maxed first). Champions not listed use
 * their archetype default. This is community-standard priority, not computed from match data.
 */
const CURATED: Record<string, Skill[]> = {
  Aatrox: ['Q', 'E', 'W'], Darius: ['Q', 'E', 'W'], Garen: ['Q', 'E', 'W'], Malphite: ['Q', 'E', 'W'],
  Sett: ['Q', 'W', 'E'], Teemo: ['E', 'Q', 'W'], Tryndamere: ['Q', 'E', 'W'], Shen: ['Q', 'E', 'W'],
  Yasuo: ['Q', 'E', 'W'], Yone: ['Q', 'W', 'E'], Zed: ['Q', 'E', 'W'], Ahri: ['Q', 'W', 'E'],
  Annie: ['Q', 'W', 'E'], Orianna: ['Q', 'W', 'E'], Syndra: ['Q', 'W', 'E'], Viktor: ['E', 'Q', 'W'],
  Veigar: ['Q', 'W', 'E'], Lux: ['E', 'Q', 'W'], Xerath: ['Q', 'W', 'E'], Katarina: ['Q', 'E', 'W'],
  Akali: ['Q', 'E', 'W'], Vladimir: ['Q', 'E', 'W'], Jinx: ['Q', 'W', 'E'], Caitlyn: ['Q', 'W', 'E'],
  Ashe: ['W', 'Q', 'E'], Kaisa: ['Q', 'E', 'W'], Lucian: ['Q', 'E', 'W'], MissFortune: ['Q', 'W', 'E'],
  Vayne: ['Q', 'W', 'E'], Jhin: ['Q', 'W', 'E'], Draven: ['Q', 'W', 'E'], Leona: ['W', 'E', 'Q'],
  Lulu: ['E', 'W', 'Q'], Janna: ['E', 'W', 'Q'], Nami: ['W', 'E', 'Q'], LeeSin: ['Q', 'W', 'E'],
  Kayn: ['Q', 'W', 'E'], Vi: ['Q', 'E', 'W'], Hecarim: ['Q', 'E', 'W'], Warwick: ['Q', 'W', 'E'],
  Graves: ['Q', 'E', 'W'], Nidalee: ['Q', 'E', 'W'], Khazix: ['Q', 'W', 'E'], Evelynn: ['Q', 'E', 'W'],
  Diana: ['Q', 'W', 'E'], Ekko: ['Q', 'E', 'W'],
};

const ARCHETYPE_DEFAULT: Record<string, Skill[]> = {
  tank: ['Q', 'E', 'W'],
  bruiser: ['Q', 'E', 'W'],
  burstMage: ['Q', 'W', 'E'],
  controlMage: ['Q', 'W', 'E'],
  marksman: ['Q', 'W', 'E'],
  assassin: ['Q', 'E', 'W'],
  enchanter: ['E', 'W', 'Q'],
  engageSupport: ['Q', 'E', 'W'],
};

export interface SkillPlan {
  /** Max priority, e.g. ['Q','E','W'] -> "Q > E > W". */
  priority: Skill[];
  /** 18 entries: which ability is levelled at each champion level. */
  levels: (Skill | 'R')[];
  curated: boolean;
}

export function skillPlan(dd: DraftDD, championId: number): SkillPlan | null {
  const champ = dd.champion(championId);
  const profile = profileOf(dd, championId);
  if (!champ || !profile) return null;
  const curated = CURATED[champ.id];
  const priority = curated ?? ARCHETYPE_DEFAULT[profile.arch] ?? ['Q', 'W', 'E'];

  // Level 1-3: open with the main skill, then the other two. R at 6 / 11 / 16.
  // Then max in priority order (5 ranks each), filling spare levels from the next skill.
  const ranks: Record<Skill, number> = { Q: 0, W: 0, E: 0 };
  const levels: (Skill | 'R')[] = [];
  const level = (s: Skill) => {
    ranks[s] += 1;
    levels.push(s);
  };
  for (let lv = 1; lv <= 18; lv++) {
    if (lv === 6 || lv === 11 || lv === 16) {
      levels.push('R');
      continue;
    }
    if (lv <= 3) {
      level(priority[lv - 1]!);
      continue;
    }
    const next = priority.find((s) => ranks[s] < 5);
    level(next ?? priority[0]!);
  }
  return { priority, levels, curated: Boolean(curated) };
}

// ---------------------------------------------------------------- counters

/** Champions that `slug` is strong against (curated list). */
export function strongAgainst(slug: string): string[] {
  return PROFILES[slug]?.counters ?? [];
}

let inverse: Map<string, string[]> | null = null;

/** Champions whose curated counter list contains `slug`: the ones that are good against it. */
export function weakAgainst(slug: string): string[] {
  if (!inverse) {
    inverse = new Map();
    for (const [attacker, p] of Object.entries(PROFILES)) {
      for (const victim of p.counters) {
        const list = inverse.get(victim) ?? [];
        list.push(attacker);
        inverse.set(victim, list);
      }
    }
  }
  return inverse.get(slug) ?? [];
}

// ---------------------------------------------------------------- real skill order (match data)

/**
 * Skill plan from real games (OP.GG: most played max order + its level-up order). Levels the
 * source doesn't list (16-18) are filled with the same rules as `skillPlan`. Null without data.
 */
export function realSkillPlan(real: { priority: ('Q' | 'W' | 'E' | 'R')[]; order: ('Q' | 'W' | 'E' | 'R')[] } | null | undefined): SkillPlan | null {
  if (!real) return null;
  const priority = real.priority.filter((s): s is Skill => s !== 'R');
  if (priority.length !== 3) return null;
  const levels: (Skill | 'R')[] = real.order.slice(0, 18);
  const ranks: Record<Skill | 'R', number> = { Q: 0, W: 0, E: 0, R: 0 };
  for (const s of levels) ranks[s] += 1;
  for (let lv = levels.length + 1; lv <= 18; lv++) {
    if ((lv === 6 || lv === 11 || lv === 16) && ranks.R < 3) {
      levels.push('R');
      ranks.R += 1;
      continue;
    }
    const next = priority.find((s) => ranks[s] < 5) ?? priority[0]!;
    ranks[next] += 1;
    levels.push(next);
  }
  return { priority, levels, curated: true };
}
