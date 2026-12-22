import type { ChampSelectSession } from '../types/lcu';

export type Role = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY';
export const ROLES: Role[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
export const ROLE_LABEL: Record<Role, string> = {
  TOP: 'Top',
  JUNGLE: 'Jungle',
  MIDDLE: 'Mid',
  BOTTOM: 'Bot',
  UTILITY: 'Support',
};

/** Damage split in percent: [physical, magic, true]. Sums to 100. */
export type DmgProfile = [ad: number, ap: number, tru: number];

export type Flag = 'melee' | 'ranged' | 'burst' | 'dive' | 'poke' | 'heal' | 'tank' | 'cc' | 'peel';

export type Archetype =
  | 'tank'
  | 'bruiser'
  | 'burstMage'
  | 'controlMage'
  | 'marksman'
  | 'assassin'
  | 'enchanter'
  | 'engageSupport';

/** Hand-curated tactical profile. All 1-5 scales: 1 = weak, 5 = best in class. */
export interface TacticalProfile {
  dmg: DmgProfile;
  engage: number;
  frontline: number;
  waveclear: number;
  scaling: number;
  roles: Role[];
  arch: Archetype;
  flags: Flag[];
  /** Data Dragon slugs this champion is good against. */
  counters: string[];
  synergies: string[];
  /** Generic strength 1-5 (a curated stand-in for tier; NOT live meta data). */
  power: number;
  /** True when built from Data Dragon tags because the champion has no curated entry. */
  derived?: boolean;
}

export type Rating = 'Low' | 'Good' | 'High';

export interface TraitScore {
  /** Average of the picked champions, 1-5 (0 when nobody is picked). */
  value: number;
  rating: Rating;
}

export interface TeamBalance {
  picked: number;
  adPercent: number;
  apPercent: number;
  truePercent: number;
  engage: TraitScore;
  frontline: TraitScore;
  waveclear: TraitScore;
  scaling: TraitScore;
}

export interface Recommendation {
  championId: number;
  slug: string;
  name: string;
  /** 0-100 */
  fitScore: number;
  /** Heuristic estimate in percent, e.g. 53.4. NOT real match data. */
  estimatedWinrate: number;
  /** One tactical sentence. */
  explanation: string;
  /** v2.11.0: your own record on this champion in this role (pick suggestions from your pool). */
  personal?: { games: number; wins: number; wr: number; shrunkWr: number };
}

export interface BanSuggestion {
  championId: number;
  slug: string;
  name: string;
  /** 0-100 */
  threat: number;
  reason: string;
}

export interface EnemyTraits {
  dive: boolean;
  poke: boolean;
  apHeavy: boolean;
  adHeavy: boolean;
  healCount: number;
  tankCount: number;
  burstCount: number;
  ccCount: number;
}

export interface LaneOpponent {
  championId: number;
  slug: string;
  name: string;
  profile: TacticalProfile;
}

export interface MatchupContext {
  laneOpponent: LaneOpponent | null;
  /** Every enemy pick seen so far (lets the build name who each situational block is for). */
  enemies?: LaneOpponent[];
  enemy: EnemyTraits;
  enemyBalance: TeamBalance;
}

export interface DraftAnalysis {
  userRole: Role;
  /** Allies excluding the user's own slot (what the user's pick has to complete). */
  teamWithoutUser: TeamBalance;
  /** Plain-language gaps, e.g. "AP damage", "frontline". */
  needs: string[];
  matchup: MatchupContext;
  recommendations: Recommendation[];
  bans: BanSuggestion[];
}

/** The slice of the Data Dragon hook the engine needs (structural, so tests can mock it). */
export interface DraftChampion {
  key: number;
  id: string;
  name: string;
  tags: string[];
}
export interface DraftDD {
  ready: boolean;
  champion: (id: number | null | undefined) => DraftChampion | undefined;
  championBySlug: (slug: string) => DraftChampion | undefined;
  allChampions: () => DraftChampion[];
  item: (id: number | null | undefined) => unknown;
}

export type DraftSession = Pick<ChampSelectSession, 'myTeam' | 'theirTeam' | 'bans'>;
