/** Mirrors src-tauri/src/live/models.rs (camelCase on the wire). */

export interface LiveItem {
  id: number;
  name: string;
  count: number;
  price: number;
  slot: number;
  canUse: boolean;
}

export interface LiveAbility {
  key: string;
  name: string;
  level: number;
}

export type Team = 'ORDER' | 'CHAOS' | (string & {});

export interface LivePlayer {
  summonerName: string;
  riotId: string;
  /** Display name, e.g. "Kai'Sa" (in the client's language) */
  championName: string;
  /** Data Dragon id, e.g. "Kaisa" (any client language; missing in older payloads) */
  championId?: string;
  team: Team;
  position: string;
  level: number;
  isDead: boolean;
  respawnTimer: number;
  isBot: boolean;
  isActive: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  wardScore: number;
  items: LiveItem[];
  spells: string[];
  /** Data Dragon spell ids ("SummonerFlash"), icons only. Missing in older builds / mocks. */
  spellIds?: string[];
  /** Keystone rune id / secondary tree id (0 = unknown). Missing in older builds / mocks. */
  keystoneId?: number;
  secondaryTreeId?: number;
}

export interface ActivePlayer {
  riotId: string;
  summonerName: string;
  championName: string;
  championId?: string;
  team: Team;
  level: number;
  currentGold: number;
  abilities: LiveAbility[];
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  /** championStats (RiftSense Coach). Optional: older builds / mocks don't send them. */
  currentHealth?: number;
  maxHealth?: number;
  /** Your rune page in this match (activePlayer.fullRunes). Enemies' runes are not in the API. */
  runes?: ActiveRunes;
}

export interface ActiveRunes {
  keystoneId: number;
  keystone: string;
  primaryTreeId: number;
  secondaryTreeId: number;
  runeIds: number[];
}

/** Raw Live Client event, e.g. { name: 'DragonKill', time: 612.3 } (RiftSense Coach). */
export interface GameEvent {
  name: string;
  time: number;
  /** InhibKilled / InhibRespawned / TurretKilled: which structure, e.g. "Barracks_T1_L1". */
  target?: string;
}

export interface KillEvent {
  time: number;
  killer: string;
  victim: string;
  assisters: string[];
}

export type ObjectiveKind = 'Dragon' | 'Elder Dragon' | 'Baron' | 'Herald' | 'Voidgrubs';
export type ObjectiveStatus = 'pending' | 'up' | 'dead' | 'taken' | 'expired';

export interface Objective {
  kind: ObjectiveKind;
  status: ObjectiveStatus;
  /** Game seconds at which it spawns / respawns. */
  spawnAt: number | null;
  detail: string | null;
}

export interface LiveGame {
  gameTime: number;
  gameMode: string;
  mapNumber: number;
  active: ActivePlayer | null;
  players: LivePlayer[];
  kills: KillEvent[];
  objectives: Objective[];
  events?: GameEvent[];
}

export type LiveStatus = 'idle' | 'waiting' | 'live';
