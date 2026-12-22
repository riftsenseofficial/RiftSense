import * as z from 'zod';

/**
 * RS Core: the contracts every RiftSense Intelligence module shares. Types are inferred from the
 * runtime schemas, so a value that passed `parse` really has its type.
 *
 * Rules that hold everywhere:
 *  - a value we do not know is `null` and named in `missing`, never 0 or a guess;
 *  - nothing here knows about an AI provider: a producer is rules, a model or the user;
 *  - times are epoch milliseconds (UTC), durations are seconds, event times are ms from game start.
 *
 * Adding a game = one more id in GAME_IDS + one more stats schema in MatchSummary.
 */

export const SCHEMA_VERSION = 1;

const id = z.string().min(1).max(200);
const epochMs = z.number().int().positive().max(8_640_000_000_000_000);
const count = z.number().int().nonnegative();
const nCount = count.nullable();
const text = (max: number) => z.string().trim().min(1).max(max);

// ------------------------------------------------------------------ identity

export const GAME_IDS = ['lol', 'tft'] as const;
export const GameId = z.enum(GAME_IDS);
export type GameId = z.infer<typeof GameId>;

export const GameIdentity = z.strictObject({
  game: GameId,
  /** Riot queue id, null when the source does not say. */
  queueId: z.number().int().nullable(),
  /** The source's own mode name ("CLASSIC", "ARAM"). */
  mode: z.string().max(60).nullable(),
});
export type GameIdentity = z.infer<typeof GameIdentity>;

/**
 * The League client and the Riot API can report different PUUIDs for one account, and a Riot ID can
 * be renamed, so a player is known by a set of aliases, not by one id.
 */
export const PlayerAlias = z.strictObject({
  kind: z.enum(['lcu_puuid', 'riot_puuid', 'riot_id', 'local']),
  value: text(120),
});
export type PlayerAlias = z.infer<typeof PlayerAlias>;

export const PlayerIdentity = z.strictObject({
  playerId: id,
  /** "GameName#TAG" as last seen, for display. */
  riotId: z.string().max(60).nullable(),
  aliases: z.array(PlayerAlias).min(1).max(40),
});
export type PlayerIdentity = z.infer<typeof PlayerIdentity>;

export const MatchIdentity = z.strictObject({
  /** "lol:EUW1_123"; "lol:UNKNOWN_123" when the platform is not known. */
  matchId: id,
  game: GameId,
  platform: z.string().max(10).nullable(),
  /** Id of the match at the source, without the platform. */
  sourceId: text(120),
});
export type MatchIdentity = z.infer<typeof MatchIdentity>;

export const GamePatch = z.strictObject({
  /** "16.24" (major.minor of the game version), null when unknown. */
  patch: z.string().regex(/^\d+\.\d+$/).nullable(),
  /** The version text exactly as the source gave it. */
  raw: z.string().max(120).nullable(),
  tftSet: z.number().int().positive().nullable(),
});
export type GamePatch = z.infer<typeof GamePatch>;

// ------------------------------------------------------------------ provenance

export const SOURCE_KINDS = ['riot_api', 'league_client', 'json_import', 'local_record', 'manual', 'recording', 'user', 'derived'] as const;
export const SourceRef = z.strictObject({
  kind: z.enum(SOURCE_KINDS),
  /** Which adapter wrote it, e.g. "lcu-summary@1". */
  adapter: text(60),
  fetchedAt: epochMs,
});
export type SourceRef = z.infer<typeof SourceRef>;

/** Who produced a result. `name` is a rule set or a model name: consumers must not branch on it. */
export const Producer = z.strictObject({
  kind: z.enum(['rules', 'statistics', 'model', 'user']),
  name: text(80),
  version: text(40),
});
export type Producer = z.infer<typeof Producer>;

// ------------------------------------------------------------------ matches

export const LANES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;
export const Lane = z.enum(LANES);

export const LolStats = z.strictObject({
  game: z.literal('lol'),
  championId: z.number().int().positive().nullable(),
  role: Lane.nullable(),
  level: nCount,
  kills: nCount,
  deaths: nCount,
  assists: nCount,
  cs: nCount,
  gold: nCount,
  damage: nCount,
  visionScore: nCount,
  /** Final items without empty slots; null when the source has no item data. */
  items: z.array(z.number().int().positive()).max(10).nullable(),
  /** Team totals including the player, null without a full roster. */
  teamKills: nCount,
  teamDamage: nCount,
});
export type LolStats = z.infer<typeof LolStats>;

export const TftStats = z.strictObject({
  game: z.literal('tft'),
  placement: z.number().int().min(1).max(8).nullable(),
  level: z.number().int().min(1).max(20).nullable(),
  goldLeft: nCount,
  lastRound: nCount,
  playersEliminated: nCount,
  // The default keeps records written before these two fields existed.
  damageToPlayers: nCount.default(null),
  /** Names only, in the player's own history. Riot forbids win rates of augments, so nothing is calculated from them. */
  augments: z.array(text(80)).max(12).nullable().default(null),
  units: z.array(z.strictObject({ unitId: text(80), stars: z.number().int().min(1).max(5).nullable(), items: z.array(text(80)).max(5) })).max(30).nullable(),
  traits: z.array(z.strictObject({ traitId: text(80), units: nCount, tier: nCount })).max(60).nullable(),
});
export type TftStats = z.infer<typeof TftStats>;

export const MatchSummary = z
  .strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    identity: MatchIdentity,
    game: GameIdentity,
    playerId: id,
    patch: GamePatch,
    /** Start of the match, or the only time the source gives (TFT reports the end, a manual entry its own time). Orders matches. */
    playedAt: epochMs.nullable(),
    durationSec: z.number().int().positive().max(6 * 3600).nullable(),
    result: z.enum(['win', 'loss', 'remake']).nullable(),
    stats: z.discriminatedUnion('game', [LolStats, TftStats]),
    /** Every source that contributed, first one first. */
    sources: z.array(SourceRef).min(1).max(10),
    /** Names of the fields no source could fill. */
    missing: z.array(z.string().max(60)).max(40),
  })
  .refine((m) => m.identity.game === m.game.game && m.stats.game === m.game.game, 'game differs between identity, game and stats');
export type MatchSummary = z.infer<typeof MatchSummary>;

export const GameEvent = z.strictObject({
  tMs: count,
  kind: z.enum(['kill', 'monster', 'building', 'ward', 'ward_kill']),
  /** Seen from the player: did they do it, die to it, help, or none of these. */
  involvement: z.enum(['actor', 'victim', 'assist', 'none']),
  /** Which side benefits; null when the source does not say. */
  side: z.enum(['own', 'enemy']).nullable(),
  detail: z.string().max(60).nullable(),
});
export type GameEvent = z.infer<typeof GameEvent>;

export const MatchTimeline = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  matchId: id,
  playerId: id,
  frames: z.array(z.strictObject({ tMs: count, teamGoldDiff: z.number().int(), playerGold: count, playerCs: count })).max(200),
  events: z.array(GameEvent).max(3000),
  source: SourceRef,
});
export type MatchTimeline = z.infer<typeof MatchTimeline>;

// ------------------------------------------------------------------ confidence and evidence

export const AnalysisConfidence = z.strictObject({
  level: z.enum(['insufficient', 'low', 'medium', 'high']),
  /** Matches (or observations) the statement rests on. */
  sampleSize: count,
  /** Plain reasons, e.g. "only 6 matches". */
  reasons: z.array(text(200)).max(8),
});
export type AnalysisConfidence = z.infer<typeof AnalysisConfidence>;

export const CoachingEvidence = z.strictObject({
  source: z.enum(SOURCE_KINDS),
  /** Matches it was read from. */
  matchIds: z.array(id).max(100),
  metric: z.string().max(60).nullable(),
  value: z.number().nullable(),
  /** What the value was compared with, and where that number comes from. */
  reference: z.strictObject({ value: z.number(), origin: text(120) }).nullable(),
  /** Game time of a single moment. */
  tMs: count.nullable(),
  note: z.string().max(300).nullable(),
});
export type CoachingEvidence = z.infer<typeof CoachingEvidence>;

/** Fields every analytical result carries, whatever module made it. */
const envelope = {
  id,
  game: GameId,
  playerId: id,
  /** Null only for a result about several matches: those are listed in `evidence`. */
  matchId: id.nullable(),
  /** Null when the match has no known patch, or the result spans several. */
  patch: GamePatch.shape.patch,
  createdAt: epochMs,
  evidence: z.array(CoachingEvidence).min(1).max(20),
  confidence: AnalysisConfidence,
  analysisVersion: text(40),
  producer: Producer,
  explanation: text(1000),
};

/** Something read from a finished recording (RS Vision). Never made during a live game. */
export const VisionObservation = z.strictObject({
  ...envelope,
  kind: z.literal('vision_observation'),
  recordingId: id,
  label: text(80),
  tMs: count,
  region: z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1) }).nullable(),
});
export type VisionObservation = z.infer<typeof VisionObservation>;

/** One choice the player made and what is known about it. `verdict` stays "unclear" without evidence. */
export const PlayerDecision = z.strictObject({
  ...envelope,
  kind: z.literal('player_decision'),
  category: text(60),
  tMs: count.nullable(),
  chosen: text(300),
  alternatives: z.array(text(300)).max(5),
  verdict: z.enum(['good', 'questionable', 'unclear']),
});
export type PlayerDecision = z.infer<typeof PlayerDecision>;

export const CoachingInsight = z.strictObject({
  ...envelope,
  kind: z.literal('coaching_insight'),
  type: z.enum(['strength', 'weakness', 'repeated_mistake', 'playstyle', 'preference', 'trend']),
  /** Stable name of the statement ("weakness:lol:BOTTOM:cs_per_min"): corrections point here. */
  topic: id,
  title: text(120),
});
export type CoachingInsight = z.infer<typeof CoachingInsight>;

export const PlayerProgress = z.strictObject({
  ...envelope,
  kind: z.literal('player_progress'),
  metric: text(60),
  previous: z.strictObject({ value: z.number(), matches: count }),
  recent: z.strictObject({ value: z.number(), matches: count }),
  /** "no_clear_change" whenever the difference is inside normal match-to-match noise. */
  direction: z.enum(['improved', 'declined', 'no_clear_change']),
});
export type PlayerProgress = z.infer<typeof PlayerProgress>;

export const AnalysisResult = z.discriminatedUnion('kind', [VisionObservation, PlayerDecision, CoachingInsight, PlayerProgress]);
export type AnalysisResult = z.infer<typeof AnalysisResult>;

export const TrainingObjective = z.strictObject({
  id,
  game: GameId,
  title: text(160),
  /** Measured goal, null for a free-text goal only the user can tick off. */
  target: z.strictObject({ metric: text(60), comparison: z.enum(['at_least', 'at_most']), value: z.number() }).nullable(),
  topic: id.nullable(),
  status: z.enum(['active', 'achieved', 'dropped']),
  createdBy: z.enum(['user', 'coach']),
  createdAt: epochMs,
  updatedAt: epochMs,
});
export type TrainingObjective = z.infer<typeof TrainingObjective>;

export const AnalysisJob = z.strictObject({
  id,
  type: text(60),
  /** Same key while queued or running = the same job, not a second one. */
  key: id,
  status: z.enum(['queued', 'running', 'done', 'failed', 'cancelled']),
  attempts: count,
  createdAt: epochMs,
  finishedAt: epochMs.nullable(),
  error: z.string().max(500).nullable(),
});
export type AnalysisJob = z.infer<typeof AnalysisJob>;

// ------------------------------------------------------------------ profile

/** One coaching profile per RiftSense user (or per device while nobody is signed in). */
export const PlayerProfile = z.strictObject({
  profileId: id,
  /** Riot accounts that belong to this user. */
  playerIds: z.array(id).max(20),
  /** What the user says about themself: always wins over what we count. */
  declared: z.strictObject({
    games: z.array(GameId).max(2),
    roles: z.array(Lane).max(5),
    champions: z.array(text(60)).max(30),
    compositions: z.array(text(120)).max(30),
    builds: z.array(text(200)).max(30),
    playstyle: z.array(text(60)).max(10),
  }),
  createdAt: epochMs,
  updatedAt: epochMs,
});
export type PlayerProfile = z.infer<typeof PlayerProfile>;
