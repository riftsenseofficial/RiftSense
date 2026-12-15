/**
 * VALORANT module (v2.8.0): shared types of the catalog, the service layer and the five sections.
 * The same shapes come back from the backend (`/api/v1/valorant/*`), so a page never knows whether
 * its numbers are the built-in preview data or the VALORANT API.
 */

export type ValRole = 'Duelist' | 'Initiator' | 'Controller' | 'Sentinel';
export type AbilitySlot = 'Q' | 'E' | 'C' | 'X';
export type Side = 'attack' | 'defense';

export interface ValAbility {
  slot: AbilitySlot;
  name: string;
  /** One or two plain sentences. */
  summary: string;
  /** Credits; the ultimate shows its point cost instead. */
  cost?: number;
  ultPoints?: number;
}

export interface ValAgent {
  id: string;
  name: string;
  role: ValRole;
  origin: string;
  /** Short line for cards. */
  tagline: string;
  description: string;
  abilities: ValAbility[];
  /** 1 (easy) .. 3 (hard) */
  difficulty: 1 | 2 | 3;
  /** Brand-safe accent used for the monogram when the portrait can't load. */
  hue: string;
}

export interface ValMap {
  id: string;
  name: string;
  /** Short description shown on cards. */
  summary: string;
  sites: string[];
  inPool: boolean;
}

export type WeaponClass = 'Sidearm' | 'SMG' | 'Shotgun' | 'Rifle' | 'Sniper' | 'Machine Gun' | 'Melee';

export interface ValWeapon {
  id: string;
  name: string;
  class: WeaponClass;
  cost: number;
}

export type RankTier = 'Iron' | 'Bronze' | 'Silver' | 'Gold' | 'Platinum' | 'Diamond' | 'Ascendant' | 'Immortal' | 'Radiant';
export type RankFilter = 'all' | RankTier | 'immortal+';
export type Region = 'eu' | 'na' | 'ap' | 'kr' | 'latam' | 'br';
export type QueueMode = 'competitive' | 'unrated' | 'swiftplay' | 'deathmatch' | 'spikerush';

/** One row of the agent statistics table. */
export interface AgentStat {
  agentId: string;
  pickRate: number;
  winRate: number;
  avgScore: number;
  avgDamage: number;
  headshot: number;
  kd: number;
  kda: number;
  matches: number;
  tier: 'S' | 'A' | 'B' | 'C' | 'D';
}

export interface AgentStatsResult {
  rank: RankFilter;
  map: string | 'all';
  patch: string;
  matches: number;
  source: DataSource;
  rows: AgentStat[];
}

export interface LeaderboardEntry {
  position: number;
  gameName: string;
  tagLine: string;
  rating: number;
  wins: number;
  tier: RankTier;
  /** Card / title accent of the top players. */
  topAgent: string;
  winRate: number;
}

export interface LeaderboardResult {
  region: Region;
  act: string;
  source: DataSource;
  players: LeaderboardEntry[];
}

export interface MatchSummary {
  id: string;
  /** ISO date-time */
  playedAt: string;
  mode: QueueMode;
  mapId: string;
  agentId: string;
  won: boolean;
  draw?: boolean;
  roundsWon: number;
  roundsLost: number;
  kills: number;
  deaths: number;
  assists: number;
  acs: number;
  headshot: number;
  adr: number;
  /** Ranked rating change (competitive only). */
  rrDelta?: number;
  placement: number;
}

export interface AgentPerformance {
  agentId: string;
  matches: number;
  winRate: number;
  kd: number;
  acs: number;
  adr: number;
  headshot: number;
}

export interface MapPerformance {
  mapId: string;
  matches: number;
  wins: number;
  losses: number;
  winRate: number;
  avgScore: number;
  avgDamage: number;
  kd: number;
  attackWin: number;
  defenseWin: number;
}

export interface WeaponPerformance {
  weaponId: string;
  kills: number;
  headshots: number;
  headshotRate: number;
  avgDamage: number;
  killsPerRound: number;
}

export interface PlayerProfile {
  gameName: string;
  tagLine: string;
  region: Region;
  level: number;
  rank: { tier: RankTier; division: 1 | 2 | 3 | null; rr: number };
  peak: { tier: RankTier; division: 1 | 2 | 3 | null; act: string };
  /** Last 20 ranked games, oldest first: rating after each game, for the sparkline. */
  rrHistory: number[];
  overview: {
    matches: number;
    winRate: number;
    kd: number;
    kda: number;
    acs: number;
    adr: number;
    headshot: number;
    clutches: number;
    firstBloods: number;
    hours: number;
  };
  /** Share of hits by body part, sums to 100. */
  hitDistribution: { head: number; body: number; legs: number };
  matches: MatchSummary[];
  agents: AgentPerformance[];
  maps: MapPerformance[];
  weapons: WeaponPerformance[];
  source: DataSource;
}

export interface Lineup {
  id: string;
  agentId: string;
  mapId: string;
  side: Side;
  slot: AbilitySlot;
  kind: 'Lineup' | 'Smoke' | 'Setup' | 'Post-plant' | 'Retake';
  site: string;
  title: string;
  from: string;
  to: string;
  difficulty: 1 | 2 | 3;
  steps: string[];
  /** Position on the 0..100 tactical grid of the card. */
  stand: [number, number];
  land: [number, number];
}

/** `preview` = built-in data until the VALORANT API key is connected; `riot` = VALORANT API. */
export type DataSource = 'preview' | 'riot';
