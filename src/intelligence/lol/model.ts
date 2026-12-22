import * as z from 'zod';
import { GamePatch, Lane, MatchIdentity, SCHEMA_VERSION, SourceRef } from '../core/index.ts';

/**
 * One finished League match with all ten participants. Names, Riot IDs and PUUIDs of the players are
 * never part of it: "participant 7" is all the analysis needs. null = the source did not say.
 */

const count = z.number().int().nonnegative();
const n = count.nullable();

export const Participant = z.strictObject({
  id: z.number().int().min(1).max(10),
  teamId: z.union([z.literal(100), z.literal(200)]),
  /** As the source gives it. `roles` of the record says whether it can be trusted. */
  role: Lane.nullable(),
  championId: z.number().int().positive().nullable(),
  spells: z.array(z.strictObject({ id: count, casts: n })).max(2).nullable(),
  runes: z.strictObject({ primaryStyle: n, subStyle: n, perks: z.array(count).max(9) }).nullable(),
  items: z.array(z.number().int().positive()).max(10).nullable(),
  level: n, gold: n, xp: n, kills: n, deaths: n, assists: n,
  /** Lane minions + monsters. */
  cs: n, jungleCs: n, enemyJungleCs: n,
  damage: n, damageTaken: n, damageToObjectives: n,
  visionScore: n, wardsPlaced: n, wardsKilled: n, controlWards: n,
  objectivesStolen: n, timeDeadSec: n,
});
export type Participant = z.infer<typeof Participant>;

export const Team = z.strictObject({
  id: z.union([z.literal(100), z.literal(200)]),
  win: z.boolean().nullable(),
  towers: n, inhibitors: n, dragons: n, barons: n, heralds: n,
});

export const PlayerSample = z.strictObject({
  id: z.number().int().min(1).max(10),
  gold: n, currentGold: n, xp: n, level: n, cs: n, jungleCs: n,
  /** Position at this one moment. Where the player was between two samples is not known. */
  pos: z.tuple([z.number().int(), z.number().int()]).nullable(),
});
export const Frame = z.strictObject({ tMs: count, players: z.array(PlayerSample).length(10) });
export type Frame = z.infer<typeof Frame>;

export const EVENT_KINDS = ['kill', 'monster', 'building', 'plate', 'ward', 'ward_kill', 'buy', 'sell', 'undo', 'level'] as const;
export const LolEvent = z.strictObject({
  tMs: count,
  kind: z.enum(EVENT_KINDS),
  /** Killer, buyer, ward owner... null = nobody / not known (minions, turrets, execution). */
  actor: z.number().int().min(1).max(10).nullable(),
  victim: z.number().int().min(1).max(10).nullable(),
  assists: z.array(z.number().int().min(1).max(10)).max(9),
  /** The team that profits. */
  team: z.union([z.literal(100), z.literal(200)]).nullable(),
  /** DRAGON, BARON_NASHOR, TOWER_BUILDING, CONTROL_WARD... */
  type: z.string().max(60).nullable(),
  /** FIRE_DRAGON, OUTER_TURRET... */
  subType: z.string().max(60).nullable(),
  lane: z.string().max(20).nullable(),
  /** Item id of buy / sell / undo, new level of "level". */
  value: n,
  pos: z.tuple([z.number().int(), z.number().int()]).nullable(),
});
export type LolEvent = z.infer<typeof LolEvent>;

export const LolTimeline = z.strictObject({
  frames: z.array(Frame).max(200),
  events: z.array(LolEvent).max(5000),
});
export type LolTimeline = z.infer<typeof LolTimeline>;

export const LolRecord = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  identity: MatchIdentity,
  patch: GamePatch,
  queueId: count.nullable(),
  playedAt: z.number().int().positive().nullable(),
  durationSec: z.number().int().positive().nullable(),
  remake: z.boolean().nullable(),
  /** The participant this record is seen from. */
  me: z.number().int().min(1).max(10),
  participants: z.array(Participant).length(10),
  teams: z.array(Team).max(2),
  timeline: LolTimeline.nullable(),
  source: SourceRef,
}).refine((r) => new Set(r.participants.map((p) => p.id)).size === 10 && r.participants.filter((p) => p.teamId === 100).length === 5, 'needs ten different players in two teams of five');
export type LolRecord = z.infer<typeof LolRecord>;

/** Text shown to the user in both languages of the app. */
export interface Text {
  en: string;
  sr: string;
}
export const text = (en: string, sr: string): Text => ({ en, sr });

/**
 * What the player could know when it happened. The timeline is written after the game and contains
 * more than anybody saw during it.
 */
export type Knowledge = 'involved' | 'announced' | 'not_known';

export function knowledgeOf(e: LolEvent, me: number, myTeam: number): Knowledge {
  if (e.actor === me || e.victim === me || e.assists.includes(me)) return 'involved';
  // Champion kills, epic monsters and destroyed buildings are announced to all ten players.
  if (e.kind === 'kill' || e.kind === 'monster' || e.kind === 'building') return 'announced';
  // Own team's wards show on the own map. Enemy wards, purchases and levels may or may not be noticed.
  if (e.kind === 'ward' && e.actor !== null && teamOf(e.actor) === myTeam) return 'announced';
  return 'not_known';
}

export const teamOf = (participant: number): 100 | 200 => (participant <= 5 ? 100 : 200);
export const clock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`;
