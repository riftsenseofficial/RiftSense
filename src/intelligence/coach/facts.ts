import type { MatchSummary } from '../core/index.ts';
import { excludedBecause } from '../memory/metrics.ts';
import { analyzeLol, type LolMatchValues, type LolRecord, type MatchReport } from '../lol/index.ts';
import { inScope, isTft, scopes, type RoundLog, type Scope, type SetRules, type TftMatch, type TftSet } from '../tft/index.ts';
import type { StoredRecording } from '../vision/index.ts';
import { DEFAULT_SETTINGS, type CoachRecord } from './store.ts';

/**
 * Everything one calculation of the coach may see: one player, one game, one role or one TFT queue.
 * Built once from the local stores; the functions of this module only read it.
 */
interface Base { playerId: string; now: number; record: CoachRecord; recordings: StoredRecording[] }
/** Finished items of the patch a match was played on; null = that patch is not known. */
export type CompletedOf = (patch: string | null) => ReadonlySet<number> | null;
export interface LolFacts extends Base {
  game: 'lol';
  role: LolMatchValues['role'];
  /** Analysed matches in `role`, newest first. */
  values: LolMatchValues[];
  /** All roles, newest first. */
  all: LolMatchValues[];
  /** Newest matches stored in full, newest first: only these have moments to show. */
  full: { record: LolRecord; report: MatchReport }[];
  /** Final results of all saved matches on Summoner's Rift, for builds. ARAM and Arena have other items and rules. */
  summaries: MatchSummary[];
  /** Items that count as finished; null when the item list is not loaded. */
  completed: CompletedOf | null;
}
export interface TftFacts extends Base {
  game: 'tft';
  scope: Scope;
  matches: TftMatch[];
  logs: RoundLog[];
  rules: SetRules | null;
  set: TftSet | null;
}
export type Facts = LolFacts | TftFacts;

const newest = (a: { playedAt: number | null }, b: { playedAt: number | null }) => (b.playedAt ?? 0) - (a.playedAt ?? 0);
export const emptyRecord = (): CoachRecord => ({ profileId: 'none', settings: DEFAULT_SETTINGS, preferences: [], conversations: [], objectives: [], drills: [] });

/** The role of most of the last 50 matches with a known role. */
export function mainRole(all: LolMatchValues[]): LolMatchValues['role'] {
  const n = new Map<NonNullable<LolMatchValues['role']>, number>();
  for (const v of [...all].sort(newest).slice(0, 50)) if (v.role) n.set(v.role, (n.get(v.role) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export function lolFacts(i: { playerId: string; now: number; values: LolMatchValues[]; records?: LolRecord[]; summaries?: MatchSummary[]; role?: LolMatchValues['role']; record?: CoachRecord; recordings?: StoredRecording[]; completed?: CompletedOf | null }): LolFacts {
  const all = i.values.filter((v) => v.playerId === i.playerId).sort(newest);
  const role = i.role ?? mainRole(all);
  return {
    game: 'lol', playerId: i.playerId, now: i.now, role, all, values: all.filter((v) => v.role === role), record: i.record ?? emptyRecord(), recordings: i.recordings ?? [], completed: i.completed ?? null,
    summaries: (i.summaries ?? []).filter((m) => m.playerId === i.playerId && m.stats.game === 'lol' && !excludedBecause(m)).sort(newest),
    full: (i.records ?? []).map((record) => ({ record, report: analyzeLol({ record, playerId: i.playerId, history: all, now: i.now, role: all.find((v) => v.matchId === record.identity.matchId)?.role ?? undefined, completedItems: i.completed?.(record.patch.patch) ?? null }) })).sort((a, b) => newest(a.record, b.record)),
  };
}

export function tftFacts(i: { now: number; matches: MatchSummary[]; scope?: Scope; logs?: RoundLog[]; rules?: SetRules | null; set?: TftSet | null; record?: CoachRecord; recordings?: StoredRecording[] }): TftFacts | null {
  const scope = i.scope ?? scopes(i.matches)[0];
  if (!scope) return null;
  return { game: 'tft', playerId: scope.playerId, now: i.now, scope, matches: inScope(i.matches.filter(isTft), scope), logs: (i.logs ?? []).filter((l) => l.playerId === scope.playerId), rules: i.rules ?? null, set: i.set ?? null, record: i.record ?? emptyRecord(), recordings: i.recordings ?? [] };
}

export interface ClipRef { recordingId: string; gameIndex: number }
/** The recording of a match, when the player added and linked one. */
export function clipOf(f: Facts, matchId: string): ClipRef | null {
  for (const r of f.recordings) for (const g of r.games) if (g.link?.matchId === matchId && g.link.playerId === f.playerId) return { recordingId: r.recording.id, gameIndex: g.index };
  return null;
}
