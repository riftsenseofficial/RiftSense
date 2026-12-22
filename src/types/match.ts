/** Mirrors src-tauri/src/lcu/history.rs (camelCase on the wire). */

export interface RosterEntry {
  participantId: number;
  teamId: number;
  championId: number;
  name: string;
  /** Riot ID tag; empty for old games. */
  tagLine?: string;
  kills: number;
  deaths: number;
  assists: number;
  gold: number;
  damage: number;
  cs: number;
  isMe: boolean;
}

export interface TeamLine {
  teamId: number;
  win: boolean;
  towers: number;
  inhibitors: number;
  barons: number;
  dragons: number;
  heralds: number;
}

/** Per-10-minute buckets: index 0 = 0-10 min, 1 = 10-20 ... (can be empty). */
export interface Deltas {
  goldPerMin: number[];
  csPerMin: number[];
  csDiffPerMin: number[];
  xpDiffPerMin: number[];
}

export type Lane = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY' | '';

export interface MatchSummary {
  gameId: number;
  /** "EUW1" (empty when unknown): with gameId it makes the Match-V5 id "EUW1_<gameId>". */
  platformId?: string;
  /** epoch ms */
  createdAt: number;
  durationSec: number;
  queueId: number;
  gameMode: string;
  /** Full game version ("16.24.735.1"); empty or missing when the source did not send it. */
  gameVersion?: string;
  win: boolean;
  /** Remake (early surrender): shown in the list, left out of win rates. Missing = not a remake. */
  remake?: boolean;
  participantId: number;
  teamId: number;
  championId: number;
  spell1Id: number;
  spell2Id: number;
  lane: Lane;
  level: number;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gold: number;
  damage: number;
  visionScore: number;
  items: number[];
  roster: RosterEntry[];
  teams: TeamLine[];
  deltas: Deltas;
}

export interface TimelineFrame {
  tMs: number;
  goldBlue: number;
  goldRed: number;
  myGold: number;
  myCs: number;
}

export type TimelineEventKind = 'kill' | 'monster' | 'building' | 'ward' | 'wardKill';

export interface TimelineEvent {
  tMs: number;
  kind: TimelineEventKind;
  actor: number;
  victim: number;
  assists: number[];
  /** 100 / 200: team that benefits */
  teamId: number;
  detail: string;
}

export interface MatchTimeline {
  frames: TimelineFrame[];
  events: TimelineEvent[];
}

export interface MatchEnded {
  gameId: number | null;
  win: boolean | null;
  gameMode: string;
  queueType: string;
  durationSec: number;
}

/** Queue ids worth naming; everything else shows the game mode. */
export const QUEUE_NAMES: Record<number, string> = {
  420: 'Ranked Solo',
  440: 'Ranked Flex',
  400: 'Normal Draft',
  430: 'Normal Blind',
  450: 'ARAM',
  490: 'Quickplay',
  700: 'Clash',
  480: 'Swiftplay',
  720: 'ARAM Clash',
  900: 'ARURF',
  1700: 'Arena',
  1710: 'Arena',
  1750: 'Arena',
  1900: 'URF',
  2400: 'ARAM: Mayhem',
};
