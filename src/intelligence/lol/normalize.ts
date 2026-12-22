import * as z from 'zod';
import { LANES, SCHEMA_VERSION, parsePatch, type SourceRef } from '../core/index.ts';
import { identityOf } from '../data/adapters.ts';
import { DataError } from '../data/errors.ts';
import { LolRecord, teamOf, type LolEvent, type LolTimeline, type Participant } from './model.ts';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);
const pid = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 10 ? v : null);
const side = (v: unknown): 100 | 200 | null => (v === 100 || v === 200 ? v : null);
const first = (o: Obj, ...keys: string[]): number | null => keys.map((k) => int(o[k])).find((v) => v !== null) ?? null;
const sum = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);
const pos = (v: unknown): [number, number] | null => {
  const x = obj(v).x;
  const y = obj(v).y;
  return typeof x === 'number' && typeof y === 'number' ? [Math.round(x), Math.round(y)] : null;
};
const bad = (why: string): never => {
  throw new DataError('invalid', why);
};

/** Match-V5 `teamPosition`, or the older lane + role pair of the League client. */
function roleOf(p: Obj): Participant['role'] {
  const direct = LANES.find((l) => l === p.teamPosition);
  if (direct) return direct;
  const old = obj(p.timeline);
  const lane = old.lane;
  if (lane === 'JUNGLE' || lane === 'TOP' || lane === 'MIDDLE') return lane;
  if (lane === 'MID') return 'MIDDLE';
  if (lane === 'BOTTOM' || lane === 'BOT') return old.role === 'DUO_SUPPORT' || old.role === 'SUPPORT' ? 'UTILITY' : old.role === 'DUO_CARRY' || old.role === 'CARRY' ? 'BOTTOM' : null;
  return null;
}

function runesOf(p: Obj, stats: Obj): Participant['runes'] {
  const styles = list(obj(p.perks).styles);
  if (styles.length) {
    const perks = styles.flatMap((s) => list(s.selections).map((x) => int(x.perk))).filter((x): x is number => !!x);
    return { primaryStyle: int(styles[0]?.style), subStyle: int(styles[1]?.style), perks };
  }
  const perks = [0, 1, 2, 3, 4, 5].map((i) => int(stats[`perk${i}`])).filter((x): x is number => !!x);
  return perks.length ? { primaryStyle: int(stats.perkPrimaryStyle), subStyle: int(stats.perkSubStyle), perks } : null;
}

/** Accepts Match-V5 (flat participants) and the League client's format (numbers under `stats`). */
function participantOf(p: Obj): Participant {
  const s = p.stats ? obj(p.stats) : p;
  const id = pid(p.participantId) ?? bad('a player without a number');
  const items = [0, 1, 2, 3, 4, 5, 6].map((i) => int(s[`item${i}`]));
  const spells = [
    { id: first(p, 'summoner1Id', 'spell1Id'), casts: int(p.summoner1Casts) },
    { id: first(p, 'summoner2Id', 'spell2Id'), casts: int(p.summoner2Casts) },
  ];
  const jungleCs = int(s.neutralMinionsKilled);
  return {
    id,
    teamId: side(p.teamId) ?? bad('a player without a team'),
    role: roleOf(p),
    championId: int(p.championId) || null,
    spells: spells.every((x) => x.id) ? spells.map((x) => ({ id: x.id!, casts: x.casts })) : null,
    runes: runesOf(p, s),
    items: items.includes(null) ? null : items.filter((i): i is number => !!i),
    level: int(s.champLevel) || null,
    gold: int(s.goldEarned),
    xp: int(s.champExperience),
    kills: int(s.kills),
    deaths: int(s.deaths),
    assists: int(s.assists),
    cs: sum(int(s.totalMinionsKilled), jungleCs),
    jungleCs,
    enemyJungleCs: first(s, 'totalEnemyJungleMinionsKilled', 'neutralMinionsKilledEnemyJungle'),
    damage: int(s.totalDamageDealtToChampions),
    damageTaken: int(s.totalDamageTaken),
    damageToObjectives: int(s.damageDealtToObjectives),
    visionScore: int(s.visionScore),
    wardsPlaced: int(s.wardsPlaced),
    wardsKilled: int(s.wardsKilled),
    controlWards: int(s.visionWardsBoughtInGame),
    objectivesStolen: int(s.objectivesStolen),
    timeDeadSec: int(s.totalTimeSpentDead),
  };
}

const EVENTS: Record<string, LolEvent['kind']> = {
  CHAMPION_KILL: 'kill', ELITE_MONSTER_KILL: 'monster', BUILDING_KILL: 'building', TURRET_PLATE_DESTROYED: 'plate', WARD_PLACED: 'ward', WARD_KILL: 'ward_kill',
  ITEM_PURCHASED: 'buy', ITEM_SOLD: 'sell', ITEM_UNDO: 'undo', LEVEL_UP: 'level',
};

function eventOf(e: Obj): LolEvent | null {
  const kind = EVENTS[String(e.type)];
  const tMs = int(e.timestamp);
  if (!kind || tMs === null) return null;
  const actor = pid(kind === 'ward' ? e.creatorId : kind === 'buy' || kind === 'sell' || kind === 'undo' || kind === 'level' ? e.participantId : e.killerId);
  const lost = side(e.teamId);
  const other = lost === null ? null : lost === 100 ? 200 : 100;
  const victim = kind === 'kill' ? pid(e.victimId) : null;
  return {
    tMs, kind, actor, victim,
    assists: (Array.isArray(e.assistingParticipantIds) ? e.assistingParticipantIds : []).map(pid).filter((x): x is number => x !== null),
    // Buildings and plates name the team that lost them. A death to a turret or minions still helps the other side.
    team: kind === 'building' || kind === 'plate' ? other : kind === 'monster' ? (side(e.killerTeamId) ?? (actor ? teamOf(actor) : null)) : kind === 'kill' ? (victim ? (teamOf(victim) === 100 ? 200 : 100) : null) : actor ? teamOf(actor) : null,
    type: str(kind === 'monster' ? e.monsterType : kind === 'building' ? e.buildingType : kind === 'ward' || kind === 'ward_kill' ? e.wardType : null),
    subType: str(kind === 'monster' ? e.monsterSubType : kind === 'building' ? e.towerType : null),
    lane: str(e.laneType),
    // Undoing a purchase: `beforeId` is the item that was given back.
    value: kind === 'undo' ? int(e.beforeId) : kind === 'level' ? int(e.level) : int(e.itemId),
    pos: pos(e.position),
  };
}

export function normalizeTimeline(raw: unknown): LolTimeline | null {
  const root = obj(raw).info ? obj(obj(raw).info) : obj(raw);
  const frames: LolTimeline['frames'] = [];
  const events: LolEvent[] = [];
  for (const f of list(root.frames)) {
    const tMs = int(f.timestamp);
    const by = new Map<number, Obj>();
    for (const [k, v] of Object.entries(obj(f.participantFrames))) {
      const p = obj(v);
      const id = pid(p.participantId) ?? pid(Number(k));
      if (id) by.set(id, p);
    }
    if (tMs !== null && by.size) {
      frames.push({
        tMs,
        players: Array.from({ length: 10 }, (_, i) => {
          const p = by.get(i + 1) ?? {};
          const jungleCs = int(p.jungleMinionsKilled);
          return { id: i + 1, gold: int(p.totalGold), currentGold: int(p.currentGold), xp: int(p.xp), level: int(p.level) || null, cs: sum(int(p.minionsKilled), jungleCs), jungleCs, pos: pos(p.position) };
        }),
      });
    }
    for (const e of list(f.events)) {
      const ev = eventOf(e);
      if (ev) events.push(ev);
    }
  }
  if (!frames.length && !events.length) return null;
  frames.sort((a, b) => a.tMs - b.tMs);
  events.sort((a, b) => a.tMs - b.tMs);
  return { frames, events };
}

/**
 * Raw match + raw timeline -> LolRecord. `who.championId` guards the participant number: when the
 * champion there is another one, the numbering differs and nothing may be concluded.
 */
export function normalizeMatch(rawMatch: unknown, rawTimeline: unknown, who: { participantId: number; championId: number | null; platform: string | null }, source: SourceRef): LolRecord {
  const root = obj(rawMatch);
  const info = root.info ? obj(root.info) : root;
  const id = int(info.gameId) || bad('match without an id');
  const participants = list(info.participants);
  if (participants.length !== 10) bad(`needs 10 players, got ${participants.length}`);
  const all = participants.map(participantOf).sort((a, b) => a.id - b.id);
  const me = all.find((p) => p.id === who.participantId) ?? bad('this player is not in the match');
  if (who.championId && me.championId !== who.championId) bad('the player number does not match the champion');

  const duration = int(info.gameDuration);
  // Match-V5 before patch 11.20 has no end time and gives milliseconds; the League client always gives seconds.
  const inMs = Boolean(root.info) && int(info.gameEndTimestamp) === null;
  const mine = participants.find((p) => p.participantId === me.id)!;
  const early = mine.stats ? obj(mine.stats).gameEndedInEarlySurrender : mine.gameEndedInEarlySurrender;
  const wins = list(info.teams);
  const parsed = LolRecord.safeParse({
    schemaVersion: SCHEMA_VERSION,
    identity: identityOf('lol', str(info.platformId) ?? who.platform, id),
    patch: parsePatch(typeof info.gameVersion === 'string' ? info.gameVersion : null),
    queueId: int(info.queueId),
    playedAt: int(info.gameStartTimestamp) || int(info.gameCreation) || null,
    durationSec: duration ? (inMs ? Math.round(duration / 1000) || null : duration) : null,
    remake: typeof early === 'boolean' ? early : null,
    me: me.id,
    participants: all,
    teams: wins.filter((t) => side(t.teamId)).map((t) => {
      const o = obj(t.objectives);
      const kills = (v5: string, old: string) => int(obj(o[v5]).kills) ?? int(t[old]);
      return {
        id: side(t.teamId)!,
        win: typeof t.win === 'boolean' ? t.win : t.win === 'Win' ? true : t.win === 'Fail' ? false : null,
        towers: kills('tower', 'towerKills'), inhibitors: kills('inhibitor', 'inhibitorKills'), dragons: kills('dragon', 'dragonKills'),
        barons: kills('baron', 'baronKills'), heralds: kills('riftHerald', 'riftHeraldKills'),
      };
    }),
    timeline: rawTimeline ? normalizeTimeline(rawTimeline) : null,
    source,
  });
  if (!parsed.success) throw new DataError('invalid', z.prettifyError(parsed.error).slice(0, 300));
  return parsed.data;
}
