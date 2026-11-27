export type GameId = 'lol' | 'tft' | 'valorant' | 'cs2';

/** Top-level views of the app. Valorant / CS2 get a view when they ship. */
export type View = 'home' | 'lol' | 'tft' | 'player';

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
  /** Set for real / demo LoL matches: opens the AI Match Insight for that game. */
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
