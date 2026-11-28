import type { BuildStats } from '../services/metaApi';
import type { DraftAnalysis, Role } from './types';

/**
 * Summoner spell choice for the Builds view, three ways:
 *  1) popular  - the pair Challenger / Grandmaster players run most on this champion + role
 *                (real games from the RiftSense backend; its real win rate is shown);
 *  2) custom   - the two spells the player clicked;
 *  3) vs-enemy - picked from the real enemy team of this draft (hard CC, healing, burst, dive...).
 */
export type SpellMode = 'popular' | 'custom' | 'vs-enemy';

export const SPELL = { cleanse: 1, exhaust: 3, flash: 4, ghost: 6, heal: 7, smite: 11, teleport: 12, ignite: 14, barrier: 21 } as const;
/** Summoner's Rift spells, in the order the client lists them. */
export const SR_SPELLS: number[] = [SPELL.flash, SPELL.ignite, SPELL.teleport, SPELL.smite, SPELL.heal, SPELL.exhaust, SPELL.barrier, SPELL.ghost, SPELL.cleanse];

export interface SpellChoice {
  ids: [number, number];
  /** Why (vs-enemy) or where the pair comes from. */
  reason: string;
  /** Real numbers (popular only). */
  games?: number;
  winRate?: number;
}

/** Flash always goes on the same key (D) as the client default. */
const ordered = (a: number, b: number): [number, number] => (b === SPELL.flash ? [b, a] : [a, b]);

export function popularSpells(stats: BuildStats | null): SpellChoice | null {
  const top = stats ? [...stats.spells].sort((a, b) => b.games - a.games)[0] : undefined;
  if (!top) return null;
  return {
    ids: ordered(top.ids[0], top.ids[1]),
    reason: `Most played by Challenger + Grandmaster players this patch`,
    games: top.games,
    winRate: top.win_rate * 100,
  };
}

export function vsEnemySpells(role: Role, analysis: DraftAnalysis | null, fallback: [number, number]): SpellChoice {
  if (!analysis) return { ids: fallback, reason: 'No enemy picks yet: standard spells for this role' };
  const m = analysis.matchup;
  const foes = m.enemies ?? [];
  const lane = m.laneOpponent;
  const names = (pred: (f: (typeof foes)[number]) => boolean) => foes.filter(pred).map((f) => f.name).slice(0, 2).join(', ');
  const hardCC = m.enemy.ccCount;
  const burst = m.enemy.burstCount;
  const healLane = Boolean(lane?.profile.flags.includes('heal'));
  const laneAssassin = lane?.profile.arch === 'assassin' || Boolean(lane?.profile.flags.includes('burst'));

  switch (role) {
    case 'JUNGLE':
      return { ids: [SPELL.flash, SPELL.smite], reason: 'Smite is required to clear the jungle and secure objectives' };
    case 'BOTTOM':
      if (hardCC >= 3) return { ids: [SPELL.flash, SPELL.cleanse], reason: `Cleanse vs their hard CC (${names((f) => f.profile.flags.includes('cc')) || 'several CC champions'})` };
      if (burst >= 2 || m.enemy.dive) return { ids: [SPELL.flash, SPELL.barrier], reason: `Barrier vs burst / dive (${names((f) => f.profile.flags.includes('burst') || f.profile.flags.includes('dive')) || 'their divers'})` };
      return { ids: [SPELL.flash, SPELL.heal], reason: 'Heal: no heavy CC or burst on their side' };
    case 'UTILITY':
      if (burst >= 2 || m.enemy.dive) return { ids: [SPELL.flash, SPELL.exhaust], reason: `Exhaust to stop ${names((f) => f.profile.flags.includes('burst') || f.profile.flags.includes('dive')) || 'their divers'}` };
      if (m.enemy.healCount >= 1) return { ids: [SPELL.flash, SPELL.ignite], reason: `Ignite cuts healing of ${names((f) => f.profile.flags.includes('heal')) || 'their healers'}` };
      return { ids: [SPELL.flash, SPELL.ignite], reason: 'Ignite for early kill pressure in lane' };
    case 'TOP':
      if (healLane && lane) return { ids: [SPELL.flash, SPELL.ignite], reason: `Ignite vs ${lane.name}'s healing` };
      if (lane && (lane.profile.flags.includes('ranged') || lane.profile.flags.includes('poke'))) return { ids: [SPELL.flash, SPELL.teleport], reason: `Teleport: ${lane.name} pokes, you will need to back and return` };
      if (hardCC >= 3 && lane?.profile.flags.includes('cc')) return { ids: [SPELL.flash, SPELL.ghost], reason: 'Ghost to stick through their CC' };
      return { ids: [SPELL.flash, SPELL.teleport], reason: 'Teleport for map plays and safe lane' };
    case 'MIDDLE':
      if (hardCC >= 3 && laneAssassin) return { ids: [SPELL.flash, SPELL.cleanse], reason: `Cleanse vs their CC chain (${names((f) => f.profile.flags.includes('cc')) || 'CC champions'})` };
      if (laneAssassin && lane) return { ids: [SPELL.flash, SPELL.barrier], reason: `Barrier vs ${lane.name}'s all-in` };
      if (healLane && lane) return { ids: [SPELL.flash, SPELL.ignite], reason: `Ignite vs ${lane.name}'s healing` };
      return { ids: [SPELL.flash, SPELL.teleport], reason: 'Teleport for side-lane and objective plays' };
  }
}
