import type { ClientStatus } from './index';

/** Mirrors src-tauri/src/lcu/models.rs (camelCase on the wire). */

export interface Summoner {
  summonerId: number;
  accountId: number;
  gameName: string;
  tagLine: string;
  summonerLevel: number;
  profileIconId: number;
  puuid: string;
  percentToNextLevel: number;
  /** "EUNE", "EUW"...; missing or "" = the client did not say. */
  region?: string;
}

export interface RankEntry {
  queue: string;
  /** Title case: "Emerald", "Grandmaster" */
  tier: string;
  /** "I".."IV"; empty for Master+ */
  division: string;
  leaguePoints: number;
  wins: number;
  losses: number;
  isProvisional: boolean;
}

export interface RankedStats {
  soloDuo: RankEntry | null;
  tft: RankEntry | null;
}

/** Known phases, plus a string escape hatch because Riot adds phases over time. */
export type GameflowPhase =
  | 'None'
  | 'Lobby'
  | 'Matchmaking'
  | 'ReadyCheck'
  | 'ChampSelect'
  | 'GameStart'
  | 'InProgress'
  | 'WaitingForStats'
  | 'PreEndOfGame'
  | 'EndOfGame'
  | (string & {});

export type AssignedPosition = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY' | '';

export interface CsPlayer {
  cellId: number;
  /** Locked-in champion id, 0 = not locked. Names come from Data Dragon / CommunityDragon. */
  championId: number;
  /** Hovered champion id, 0 = none (or already locked). */
  hoveredChampionId: number;
  locked: boolean;
  assignedPosition: AssignedPosition;
  puuid: string;
  gameName: string;
  tagLine: string;
  spell1Id: number;
  spell2Id: number;
  isLocal: boolean;
}

export interface CsBans {
  myTeam: number[];
  theirTeam: number[];
}

export interface ChampSelectSession {
  phase: string; // "PLANNING" | "BAN_PICK" | "FINALIZATION" | ...
  /** Epoch ms when the current phase ends (count down locally). */
  timerEndsAtMs: number | null;
  isInfinite: boolean;
  localPlayerCellId: number;
  myTeam: CsPlayer[];
  theirTeam: CsPlayer[];
  bans: CsBans;
  isCustomGame: boolean;
  /** True while YOUR ban action is in progress (the only time a ban is accepted). Optional for older backends. */
  myBanTurn?: boolean;
}

/** Return type of `lcu_snapshot` (Rust). */
export interface LcuSnapshot {
  status: ClientStatus;
  summoner: Summoner | null;
  ranked: RankedStats | null;
  gameflow: GameflowPhase;
  champSelect: ChampSelectSession | null;
}

/** What `useLcu()` gives components. */
export interface LcuData {
  status: ClientStatus;
  summoner: Summoner | null;
  ranked: RankedStats | null;
  gameflow: GameflowPhase;
  champSelect: ChampSelectSession | null;
}
