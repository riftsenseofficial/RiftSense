export type GameId = 'lol' | 'tft' | 'valorant' | 'cs2';

/**
 * Top-level views of the app (v2.3.0 sidebar): Home, Live Game (Live Draft + Live Game),
 * Tier List & Champions, Match History, Overlay & Voice, Settings, plus TFT, VALORANT (v2.8.0) and the Player page.
 * 'lol' is the old combined League page: still accepted so a saved view from v2.2 reopens Live.
 */
export type View = 'home' | 'live' | 'champions' | 'history' | 'overlays' | 'settings' | 'tft' | 'player' | 'valorant' | 'lol' | 'coach';

export type GameStatus = 'available' | 'beta' | 'coming-soon';

/** Riot Client / LCU connection state. Driven by the Rust LCU poller (`lcu:status`). */
export type ClientStatus = 'searching' | 'connected' | 'disconnected';

export interface GameMeta {
  id: GameId;
  name: string;
  status: GameStatus;
  /** The view opened when the card is clicked. Undefined = not playable yet. */
  view?: Extract<View, 'lol' | 'tft'>;
  /** Tailwind classes for the placeholder artwork background. */
  art: string;
}

export interface Session {
  id: string;
  game: 'lol' | 'tft';
  result: 'win' | 'loss';
  title: string;
  subtitle: string;
  /** e.g. "9 / 2 / 11" or "2nd" */
  score: string;
  /** e.g. "5.0 KDA" or "Placement" */
  scoreLabel: string;
  /** Signed LP change (not available from LCU match history, so optional). */
  lp?: number;
  /** Set for real / demo LoL matches: opens the Match Insight for that game. */
  gameId?: number;
  /** LoL: champion played (LCU numeric id), shown as its Data Dragon portrait. */
  championId?: number;
  /** TFT: carry unit name, shown as its Data Dragon TFT portrait. */
  unitName?: string;
}

export type PatchTag = 'buff' | 'nerf' | 'new' | 'adjusted';

export interface PatchChange {
  id: string;
  title: string;
  tag: PatchTag;
  description: string;
}

export interface PatchStatus {
  patch: string;
  servers: string;
  online: boolean;
  fpsImpact: string;
}
