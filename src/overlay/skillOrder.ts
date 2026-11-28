/**
 * Live "which skill next" logic for the Recommended Skill Order overlay.
 *
 * Inputs are all real game state: champion level + current Q/W/E/R ranks from the Live Client API
 * (activePlayer.level, activePlayer.abilities[k].abilityLevel), max ranks from Data Dragon
 * (`maxrank`), and the max-priority from championGuide.skillPlan (the same one the Live Draft
 * "Ability Max Order" grid shows). Nothing here is champion-specific.
 *
 * League rules used:
 *  - a basic skill can reach rank n from champion level 2n-1 (rank 1 at 1, rank 2 at 3, ...);
 *  - a 3-rank ultimate unlocks ranks at 6 / 11 / 16; a 4-rank one (Jayce, Elise, Nidalee, Karma)
 *    starts at rank 1 for free at level 1 and then also levels at 6 / 11 / 16;
 *  - skills whose ultimate has 5+ ranks (Udyr) are levelled like basic skills.
 */

export type SkillKey = 'Q' | 'W' | 'E' | 'R';
export const SKILL_KEYS: SkillKey[] = ['Q', 'W', 'E', 'R'];
export type Ranks = Record<SkillKey, number>;
export type MaxRanks = Record<SkillKey, number>;

export const DEFAULT_MAX: MaxRanks = { Q: 5, W: 5, E: 5, R: 3 };

const ULT_LEVELS = [6, 11, 16];

function basicCap(level: number, max: number): number {
  return Math.min(max, Math.ceil(level / 2));
}

/** The skill to put the point of `level` into, given what is already taken. null = nothing can be levelled. */
export function pickSkill(priority: SkillKey[], ranks: Ranks, max: MaxRanks, level: number): SkillKey | null {
  const ultIsBasic = max.R >= 5;
  const basics: SkillKey[] = ultIsBasic ? [...priority.filter((k) => k !== 'R'), 'R'] : priority.filter((k) => k !== 'R');
  const canTake = (k: SkillKey) => ranks[k] < basicCap(level, max[k]);

  if (!ultIsBasic) {
    // 1) Ultimate whenever a rank is due (6 / 11 / 16; +1 free rank for 4-rank ultimates).
    const ultDue = Math.min(max.R, ULT_LEVELS.filter((l) => l <= level).length + (max.R === 4 ? 1 : 0));
    if (ranks.R < ultDue) return 'R';
  }
  // 2) Open every basic skill once (in priority order) before maxing.
  const unopened = basics.find((k) => ranks[k] === 0 && canTake(k));
  if (unopened && basics.filter((k) => ranks[k] > 0).length < Math.min(3, level)) return unopened;
  // 3) Max in priority order.
  return basics.find(canTake) ?? (!ultIsBasic && ranks.R < max.R && canTake('R') ? 'R' : null);
}

export interface SkillAdvice {
  level: number;
  ranks: Ranks;
  /** Unspent skill points right now (level - points spent). */
  unspent: number;
  /** Skill to level now (unspent > 0) or at the next level-up. */
  next: SkillKey | null;
  /** The next few picks after `next`, for a "then" line. */
  then: SkillKey[];
}

export function adviseSkills(priority: SkillKey[], ranks: Ranks, max: MaxRanks, level: number, lookahead = 3): SkillAdvice {
  // The free level-1 rank of a 4-rank ultimate is not a spent skill point.
  const free = max.R === 4 && ranks.R > 0 ? 1 : 0;
  const spent = SKILL_KEYS.reduce((n, k) => n + ranks[k], 0) - free;
  const unspent = Math.max(0, level - spent);
  const sim: Ranks = { ...ranks };
  const picks: SkillKey[] = [];
  // Points still to spend at the current level come first, then one per future level.
  let lv = unspent > 0 ? level : level + 1;
  let budget = unspent > 0 ? unspent : 1;
  while (picks.length < 1 + lookahead && lv <= 18) {
    const k = pickSkill(priority, sim, max, lv);
    if (!k) break;
    sim[k] += 1;
    picks.push(k);
    budget -= 1;
    if (budget <= 0) {
      lv += 1;
      budget = 1;
    }
  }
  return { level, ranks, unspent, next: picks[0] ?? null, then: picks.slice(1) };
}
