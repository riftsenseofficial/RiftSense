import type { SourceRef } from '../core/index.ts';
import type { DataStore } from '../data/store.ts';
import { DataError, errorText } from '../data/errors.ts';
import { excludedBecause } from '../memory/metrics.ts';
import { LOL_ANALYSIS_VERSION, SUPPORTED_QUEUES, analyzeLol, type MatchReport } from './analyze.ts';
import type { LolMatchValues } from './metric.ts';
import type { LolRecord, Participant } from './model.ts';
import { normalizeMatch } from './normalize.ts';
import type { LolStore } from './store.ts';

/** Raw answers of the two sources; null timeline = the source has none. */
export interface RawMatch { match: unknown; timeline: unknown }
export interface LolSource {
  /** Riot Match-V5 through the RiftSense server. `id` = "EUW1_123". */
  riot(id: string): Promise<RawMatch>;
  /** The running League client; null when there is none. */
  client: ((gameId: string) => Promise<RawMatch>) | null;
  /** Item ids that counted as finished on the patch of the match; null when that patch's list is not known. */
  completedItems(patch: string | null): Promise<ReadonlySet<number> | null>;
  now(): number;
}
export interface MatchRef {
  gameId: string;
  platform: string | null;
  participantId: number;
  championId: number | null;
}

const refOf = (kind: SourceRef['kind'], adapter: string, now: number): SourceRef => ({ kind, adapter, fetchedAt: now });

/**
 * One finished match in full. `useRiot` false = only the client (background work must not use up
 * the shared Riot limit). A copy without timeline is only taken when no source has a better one.
 */
export async function loadRecord(src: LolSource, m: MatchRef, useRiot: boolean): Promise<LolRecord> {
  const who = { participantId: m.participantId, championId: m.championId, platform: m.platform };
  let second: LolRecord | null = null;
  const errors: unknown[] = [];
  const attempts: (() => Promise<LolRecord>)[] = [];
  if (useRiot && m.platform) {
    attempts.push(async () => {
      const raw = await src.riot(`${m.platform!.toUpperCase()}_${m.gameId}`);
      return normalizeMatch(raw.match, raw.timeline, who, refOf('riot_api', 'match-v5-full', src.now()));
    });
  }
  if (src.client) {
    attempts.push(async () => {
      const raw = await src.client!(m.gameId);
      return normalizeMatch(raw.match, raw.timeline, who, refOf('league_client', 'lcu-game', src.now()));
    });
  }
  for (const attempt of attempts) {
    try {
      const r = await attempt();
      if (r.timeline) return r;
      second ??= r;
    } catch (e) {
      errors.push(e);
    }
  }
  if (second) return second;
  const e = errors[0];
  throw e instanceof DataError ? e : new DataError('unavailable', e === undefined ? 'no source for this match' : errorText(e));
}

export interface OpenedMatch { record: LolRecord; playerId: string }

/** How long a better copy may take when a stored one could be shown at once. */
const UPGRADE_MS = 6000;

/**
 * The stored copy when there is one (works offline), else the sources. A copy of the League client is
 * replaced by Riot's when that answers in time: Riot's has more numbers.
 */
export async function openMatch(store: LolStore, src: LolSource, playerId: string | null, m: MatchRef): Promise<OpenedMatch> {
  const stored = (await store.records(playerId ?? undefined)).find((r) => r.record.identity.sourceId === m.gameId && r.record.me === m.participantId && r.record.timeline);
  if (stored) {
    if (stored.record.source.kind === 'riot_api') return { record: stored.record, playerId: stored.playerId };
    const better = await Promise.race([
      loadRecord({ ...src, client: null }, m, true).catch(() => null),
      new Promise<null>((r) => setTimeout(r, UPGRADE_MS, null)),
    ]);
    return { record: better?.timeline ? better : stored.record, playerId: stored.playerId };
  }
  return { record: await loadRecord(src, m, true), playerId: playerId ?? 'unknown' };
}

export async function analyzeAndSave(store: LolStore, o: { record: LolRecord; playerId: string; now: number; role?: Participant['role']; completedItems?: ReadonlySet<number> | null }): Promise<{ report: MatchReport; history: LolMatchValues[] }> {
  const history = await store.history(o.playerId);
  // A role the user chose earlier for this match stays.
  const before = history.find((h) => h.matchId === o.record.identity.matchId);
  const report = analyzeLol({ ...o, history, role: o.role ?? (before?.role || undefined) });
  await store.save(report, o.record);
  return { report, history };
}

const PER_RUN = 20;

/**
 * Builds the history the coach compares with: the player's own matches that have no current
 * analysis, newest first, from the League client only. One request after another.
 */
export async function analyzeHistory(data: DataStore, store: LolStore, src: LolSource, playerId: string, mayRun: () => boolean): Promise<number> {
  if (!src.client) return 0;
  const done = new Set((await store.history(playerId)).filter((v) => v.analysisVersion === LOL_ANALYSIS_VERSION).map((v) => v.matchId));
  const open = (await data.matches(playerId, 'lol'))
    .filter((m) => !excludedBecause(m) && m.game.queueId !== null && SUPPORTED_QUEUES.includes(m.game.queueId) && !done.has(m.identity.matchId))
    .slice(0, PER_RUN);
  let n = 0;
  for (const m of open) {
    if (!mayRun()) break;
    try {
      const record = await findMe(src, m.identity.sourceId, m.identity.platform, m.stats);
      if (!record) continue;
      await analyzeAndSave(store, { record, playerId, now: src.now(), completedItems: await src.completedItems(record.patch.patch) });
      n++;
    } catch (e) {
      // One match the client no longer has must not stop the others; a full disk must.
      if (e instanceof DataError && e.code === 'storage') throw e;
    }
  }
  return n;
}

/** RS Data does not keep the participant number: found again through champion and score. */
async function findMe(src: LolSource, gameId: string, platform: string | null, stats: { game: string } & Record<string, unknown>): Promise<LolRecord | null> {
  const raw = await src.client!(gameId);
  const people = ((raw.match as { participants?: unknown })?.participants ?? []) as { participantId?: number; championId?: number; stats?: Record<string, unknown> }[];
  const hits = people.filter((p) => p.championId === stats.championId && ['kills', 'deaths', 'assists'].every((k) => stats[k] === null || p.stats?.[k] === stats[k]));
  if (hits.length !== 1 || !hits[0]!.participantId) return null;
  return normalizeMatch(raw.match, raw.timeline, { participantId: hits[0]!.participantId, championId: hits[0]!.championId ?? null, platform }, refOf('league_client', 'lcu-game', src.now()));
}
