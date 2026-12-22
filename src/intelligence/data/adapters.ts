import {
  LANES, SCHEMA_VERSION, parsePatch,
  type GameId, type LolStats, type MatchSummary, type MatchTimeline, type PlayerAlias, type SourceRef, type TftStats,
} from '../core/index.ts';
import type { MatchSummary as AppMatch, MatchTimeline as AppTimeline } from '../../types/match.ts';
import type { Finish } from '../../engine/tftReview.ts';
import { DataError } from './errors.ts';

/**
 * Source formats -> RS Core records. A field that is absent, has a wrong type or cannot be told
 * apart from "not sent" becomes null. Only the chosen player is kept: other players' names, ids and
 * stats are used for team totals at most and never leave this file.
 */

/** A match before the store has decided which local player it belongs to. */
export type MatchDraft = Omit<MatchSummary, 'playerId' | 'missing'>;
export type TimelineDraft = Omit<MatchTimeline, 'playerId'>;
export interface PlayerDraft {
  aliases: PlayerAlias[];
  riotId: string | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Non-negative integer, or null. */
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const pos = (v: unknown): number | null => int(v) || null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const add = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);
/** Sum, or null as soon as one part is unknown. */
const total = (xs: (number | null)[]): number | null => (xs.length ? xs.reduce(add, 0) : null);
const role = (v: unknown): LolStats['role'] => LANES.find((l) => l === v) ?? null;

const source = (kind: SourceRef['kind'], adapter: string, fetchedAt: number): SourceRef => ({ kind, adapter, fetchedAt });

const invalid = (why: string): never => {
  throw new DataError('invalid', why);
};

export function identityOf(game: GameId, platform: string | null, sourceId: string | number): MatchDraft['identity'] {
  const p = platform?.toUpperCase() ?? null;
  return { matchId: `${game}:${p ?? 'UNKNOWN'}_${sourceId}`, game, platform: p, sourceId: String(sourceId) };
}

/** "EUW1_123" -> its parts. */
function splitRiotId(matchId: string): { platform: string; id: string } {
  const m = /^([A-Z0-9]{2,6})_(\d+)$/i.exec(matchId);
  return m ? { platform: m[1]!, id: m[2]! } : invalid(`unexpected match id "${matchId.slice(0, 60)}"`);
}

const outcome = (win: boolean | null, remake: boolean | null): MatchDraft['result'] => (remake ? 'remake' : win === null ? null : win ? 'win' : 'loss');

function findPlayer(info: Obj, puuid: string): Obj {
  return list(info.participants).map(obj).find((p) => p?.puuid === puuid) ?? invalid('this player is not in the match: check the PUUID');
}

// ------------------------------------------------------------------ official formats

/** Raw Match-V5 JSON (Riot API or a file the user has). */
export function fromMatchV5(raw: unknown, puuid: string, kind: 'riot_api' | 'json_import', fetchedAt: number): MatchDraft {
  const root = obj(raw);
  const info = obj(root?.info) ?? invalid('not a Match-V5 document');
  const at = splitRiotId(str(obj(root?.metadata)?.matchId) ?? invalid('Match-V5 document without a match id'));
  const me = findPlayer(info, puuid);
  const team = list(info.participants).map(obj).filter((p): p is Obj => p !== null && p.teamId === me.teamId);
  const rawDuration = pos(info.gameDuration);
  // Riot: without gameEndTimestamp (before patch 11.20) the duration is in milliseconds.
  const durationSec = rawDuration === null ? null : pos(info.gameEndTimestamp) ? rawDuration : Math.round(rawDuration / 1000) || null;
  const items = [0, 1, 2, 3, 4, 5, 6].map((n) => int(me[`item${n}`]));
  return {
    schemaVersion: SCHEMA_VERSION,
    identity: identityOf('lol', at.platform, at.id),
    game: { game: 'lol', queueId: int(info.queueId), mode: str(info.gameMode) },
    patch: parsePatch(str(info.gameVersion)),
    playedAt: pos(info.gameStartTimestamp) ?? pos(info.gameCreation),
    durationSec,
    result: outcome(bool(me.win), bool(me.gameEndedInEarlySurrender)),
    stats: {
      game: 'lol',
      championId: pos(me.championId),
      role: role(me.teamPosition),
      level: pos(me.champLevel),
      kills: int(me.kills),
      deaths: int(me.deaths),
      assists: int(me.assists),
      cs: add(int(me.totalMinionsKilled), int(me.neutralMinionsKilled)),
      gold: int(me.goldEarned),
      damage: int(me.totalDamageDealtToChampions),
      visionScore: int(me.visionScore),
      items: items.includes(null) ? null : items.filter((i): i is number => !!i),
      teamKills: total(team.map((p) => int(p.kills))),
      teamDamage: total(team.map((p) => int(p.totalDamageDealtToChampions))),
    },
    sources: [source(kind, 'match-v5@1', fetchedAt)],
  };
}

/** Raw TFT Match-V1 JSON. */
export function fromTftMatchV1(raw: unknown, puuid: string, kind: 'riot_api' | 'json_import', fetchedAt: number): MatchDraft {
  const root = obj(raw);
  const info = obj(root?.info) ?? invalid('not a TFT Match-V1 document');
  const at = splitRiotId(str(obj(root?.metadata)?.match_id) ?? invalid('TFT document without a match id'));
  const me = findPlayer(info, puuid);
  const placement = pos(me.placement);
  const seconds = typeof info.game_length === 'number' && info.game_length > 0 ? Math.round(info.game_length) || null : null;
  const units: NonNullable<TftStats['units']> = [];
  for (const u of list(me.units).map(obj)) {
    const unitId = str(u?.character_id);
    if (unitId) units.push({ unitId, stars: pos(u!.tier), items: list(u!.itemNames).filter((x): x is string => str(x) !== null) });
  }
  const traits: NonNullable<TftStats['traits']> = [];
  for (const t of list(me.traits).map(obj)) {
    const traitId = str(t?.name);
    if (traitId) traits.push({ traitId, units: int(t!.num_units), tier: int(t!.tier_current) });
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    identity: identityOf('tft', at.platform, at.id),
    game: { game: 'tft', queueId: int(info.queue_id) ?? int(info.queueId), mode: str(info.tft_game_type) },
    patch: parsePatch(str(info.game_version), pos(info.tft_set_number)),
    playedAt: pos(info.game_datetime),
    durationSec: seconds,
    // TFT has places, not wins: "win" would mean something else to every reader.
    result: null,
    stats: {
      game: 'tft',
      placement,
      level: pos(me.level),
      goldLeft: int(me.gold_left),
      lastRound: int(me.last_round),
      playersEliminated: int(me.players_eliminated),
      damageToPlayers: int(me.total_damage_to_players),
      augments: Array.isArray(me.augments) ? list(me.augments).filter((x): x is string => str(x) !== null) : null,
      units: Array.isArray(me.units) ? units : null,
      traits: Array.isArray(me.traits) ? traits : null,
    },
    sources: [source(kind, 'tft-match-v1@1', fetchedAt)],
  };
}

const EVENT_KIND = { kill: 'kill', monster: 'monster', building: 'building', ward: 'ward', wardKill: 'ward_kill' } as const;

/** The compact timeline the app already builds (src-tauri/src/lcu/history.rs, also for riot_match_timeline). */
export function fromAppTimeline(tl: AppTimeline, m: Pick<AppMatch, 'gameId' | 'platformId' | 'participantId' | 'teamId'>, kind: 'riot_api' | 'league_client' | 'json_import', fetchedAt: number): TimelineDraft {
  if (m.participantId < 1 || (m.teamId !== 100 && m.teamId !== 200)) invalid('timeline without a known player');
  const blue = m.teamId === 100;
  const events: TimelineDraft['events'] = [];
  for (const e of tl.events) {
    const involvement = e.actor === m.participantId ? 'actor' : e.victim === m.participantId ? 'victim' : e.assists.includes(m.participantId) ? 'assist' : 'none';
    // Other players' wards say nothing about this player and are most of the events.
    if ((e.kind === 'ward' || e.kind === 'wardKill') && involvement === 'none') continue;
    events.push({ tMs: e.tMs, kind: EVENT_KIND[e.kind], involvement, side: e.teamId === m.teamId ? 'own' : e.teamId ? 'enemy' : null, detail: e.detail || null });
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    matchId: identityOf('lol', m.platformId || null, m.gameId).matchId,
    frames: tl.frames.map((f) => ({ tMs: f.tMs, teamGoldDiff: (f.goldBlue - f.goldRed) * (blue ? 1 : -1), playerGold: f.myGold, playerCs: f.myCs })),
    events: events.sort((a, b) => a.tMs - b.tMs),
    source: source(kind, 'app-timeline@1', fetchedAt),
  };
}

/** Raw Match-V5 timeline JSON, through the same shape as the app's own parser. */
export function fromTimelineV5(raw: unknown, puuid: string, kind: 'riot_api' | 'json_import', fetchedAt: number): TimelineDraft {
  const root = obj(raw);
  const info = obj(root?.info) ?? invalid('not a Match-V5 timeline');
  const meta = obj(root?.metadata);
  const at = splitRiotId(str(meta?.matchId) ?? invalid('timeline without a match id'));
  const listed = list(info.participants).map(obj).find((p) => p?.puuid === puuid);
  const me = pos(listed?.participantId) ?? list(meta?.participants).indexOf(puuid) + 1;
  if (me < 1) invalid('this player is not in the timeline: check the PUUID');
  const teamOf = (n: number): number => (n < 1 ? 0 : n <= 5 ? 100 : 200);
  const out: AppTimeline = { frames: [], events: [] };
  for (const f of list(info.frames).map(obj)) {
    const tMs = int(f?.timestamp);
    if (!f || tMs === null) continue;
    const players = Object.values(obj(f.participantFrames) ?? {}).map(obj);
    const gold = players.map((p) => ({ id: pos(p?.participantId), gold: int(p?.totalGold) }));
    const mine = players.find((p) => p?.participantId === me);
    const myGold = int(mine?.totalGold);
    const myCs = add(int(mine?.minionsKilled), int(mine?.jungleMinionsKilled));
    // A frame with a hole would look like a sudden gold swing, so only complete frames are kept.
    if (gold.length === 10 && gold.every((g) => g.id !== null && g.gold !== null) && myGold !== null && myCs !== null) {
      const side = (team: number) => gold.reduce((s, g) => s + (teamOf(g.id!) === team ? g.gold! : 0), 0);
      out.frames.push({ tMs, goldBlue: side(100), goldRed: side(200), myGold, myCs });
    }
    for (const e of list(f.events).map(obj)) {
      const t = int(e?.timestamp);
      if (!e || t === null) continue;
      const killer = int(e.killerId) ?? 0;
      const base = { tMs: t, actor: killer, victim: 0, assists: [] as number[], teamId: teamOf(killer), detail: '' };
      if (e.type === 'CHAMPION_KILL') out.events.push({ ...base, kind: 'kill', victim: int(e.victimId) ?? 0, assists: list(e.assistingParticipantIds).filter((x): x is number => int(x) !== null) });
      else if (e.type === 'ELITE_MONSTER_KILL') out.events.push({ ...base, kind: 'monster', teamId: pos(e.killerTeamId) ?? base.teamId, detail: str(e.monsterType) ?? '' });
      else if (e.type === 'BUILDING_KILL') out.events.push({ ...base, kind: 'building', teamId: e.teamId === 100 ? 200 : e.teamId === 200 ? 100 : 0, detail: str(e.buildingType) ?? '' });
      else if (e.type === 'WARD_PLACED') out.events.push({ ...base, kind: 'ward', actor: int(e.creatorId) ?? 0, teamId: 0 });
      else if (e.type === 'WARD_KILL') out.events.push({ ...base, kind: 'wardKill', teamId: 0 });
    }
  }
  const draft = fromAppTimeline(out, { gameId: Number(at.id), platformId: at.platform, participantId: me, teamId: teamOf(me) }, kind, fetchedAt);
  return { ...draft, source: source(kind, 'timeline-v5@1', fetchedAt) };
}

// ------------------------------------------------------------------ what the app already has

/**
 * The app's own MatchSummary (League client, or Riot data parsed by Rust / the server). Those
 * parsers write 0, "" and false for a field that was not sent, so a value that is impossible or
 * very unlikely as a real one is read as "unknown" here. 0 kills, deaths or assists stay real.
 */
export function fromAppMatch(m: AppMatch, kind: 'league_client' | 'riot_api', fetchedAt: number): MatchDraft {
  const id = pos(m.gameId) ?? invalid('match without an id');
  // A real player always has a level and some gold: without both, the stats block was missing.
  const hasStats = m.level > 0 && m.gold > 0;
  const stat = (v: number): number | null => (hasStats ? int(v) : null);
  const team = m.roster.filter((r) => r.teamId === m.teamId);
  const full = m.roster.length >= 10 && team.some((r) => r.isMe);
  return {
    schemaVersion: SCHEMA_VERSION,
    identity: identityOf('lol', str(m.platformId), id),
    game: { game: 'lol', queueId: pos(m.queueId), mode: str(m.gameMode) },
    patch: parsePatch(m.gameVersion),
    playedAt: pos(m.createdAt),
    durationSec: pos(m.durationSec),
    result: hasStats ? outcome(m.win, m.remake ?? false) : null,
    stats: {
      game: 'lol',
      championId: pos(m.championId),
      role: role(m.lane),
      level: pos(m.level),
      kills: stat(m.kills),
      deaths: stat(m.deaths),
      assists: stat(m.assists),
      cs: stat(m.cs),
      gold: pos(m.gold),
      damage: stat(m.damage),
      visionScore: pos(m.visionScore),
      items: hasStats ? m.items.filter((i) => i > 0) : null,
      teamKills: full ? total(team.map((r) => int(r.kills))) : null,
      teamDamage: full ? pos(total(team.map((r) => int(r.damage)))) : null,
    },
    sources: [source(kind, 'app-match@1', fetchedAt)],
  };
}

/** One row of the ranked TFT journal (src/engine/tftReview.ts). It stores no patch and no set. */
export function fromTftJournal(row: Finish, fetchedAt: number): MatchDraft {
  const m = /^([A-Z0-9]{2,6})_(\d+)$/i.exec(row.id);
  return {
    schemaVersion: SCHEMA_VERSION,
    identity: m ? identityOf('tft', m[1]!, m[2]!) : identityOf('tft', null, row.id),
    game: { game: 'tft', queueId: 1100, mode: null },
    patch: parsePatch(null),
    playedAt: row.time,
    durationSec: null,
    result: null,
    stats: { game: 'tft', placement: row.place, level: row.level, goldLeft: row.gold, lastRound: null, playersEliminated: null, damageToPlayers: null, augments: null, units: null, traits: null },
    sources: [source('local_record', 'tft-journal@1', fetchedAt)],
  };
}

export interface ManualMatch {
  /** Unique per entry; the caller keeps it to edit the entry later. */
  entryId: string;
  queueId: number | null;
  playedAt: number | null;
  durationSec?: number | null;
  patch?: string | null;
  tftSet?: number | null;
  result?: MatchDraft['result'];
  stats: ({ game: 'lol' } & Partial<Omit<LolStats, 'game'>>) | ({ game: 'tft' } & Partial<Omit<TftStats, 'game'>>);
}

const EMPTY_LOL: LolStats = {
  game: 'lol', championId: null, role: null, level: null, kills: null, deaths: null, assists: null, cs: null, gold: null,
  damage: null, visionScore: null, items: null, teamKills: null, teamDamage: null,
};
const EMPTY_TFT: TftStats = { game: 'tft', placement: null, level: null, goldLeft: null, lastRound: null, playersEliminated: null, damageToPlayers: null, augments: null, units: null, traits: null };

/** A game typed in by the user: whatever they did not fill in stays unknown. */
export function fromManual(m: ManualMatch, fetchedAt: number): MatchDraft {
  const { game } = m.stats;
  return {
    schemaVersion: SCHEMA_VERSION,
    identity: identityOf(game, null, `manual-${m.entryId}`),
    game: { game, queueId: m.queueId, mode: null },
    patch: parsePatch(m.patch, m.tftSet ?? null),
    playedAt: m.playedAt,
    durationSec: m.durationSec ?? null,
    result: game === 'tft' ? null : (m.result ?? null),
    stats: m.stats.game === 'lol' ? { ...EMPTY_LOL, ...m.stats } : { ...EMPTY_TFT, ...m.stats },
    sources: [source('manual', 'manual@1', fetchedAt)],
  };
}

// ------------------------------------------------------------------ files

export interface ImportResult {
  matches: MatchDraft[];
  timelines: TimelineDraft[];
  rejected: { index: number; reason: string }[];
}

/** Match-V5, TFT Match-V1 and Match-V5 timeline documents, one or an array of any mix. */
export function fromJsonFile(json: unknown, puuid: string, fetchedAt: number): ImportResult {
  const out: ImportResult = { matches: [], timelines: [], rejected: [] };
  if (!puuid.trim()) invalid('a PUUID is needed to find the player in the file');
  (Array.isArray(json) ? json : [json]).forEach((doc: unknown, index) => {
    try {
      const info = obj(obj(doc)?.info);
      if (info && Array.isArray(info.frames)) out.timelines.push(fromTimelineV5(doc, puuid, 'json_import', fetchedAt));
      else if (str(obj(obj(doc)?.metadata)?.match_id)) out.matches.push(fromTftMatchV1(doc, puuid, 'json_import', fetchedAt));
      else out.matches.push(fromMatchV5(doc, puuid, 'json_import', fetchedAt));
    } catch (e) {
      out.rejected.push({ index, reason: e instanceof Error ? e.message : String(e) });
    }
  });
  return out;
}
