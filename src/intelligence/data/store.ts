import * as z from 'zod';
import {
  MatchSummary, MatchTimeline, PlayerIdentity, SCHEMA_VERSION, stableId,
  type GameId, type PlayerAlias, type SourceRef,
} from '../core/index.ts';
import type { MatchDraft, PlayerDraft, TimelineDraft } from './adapters.ts';
import { DataError, errorText } from './errors.ts';
import { Recording, TrainingExample } from './records.ts';

export type DocName = 'matches' | 'timelines' | 'memory' | 'library' | 'lol_values' | 'lol_records' | 'simulations' | 'tft' | 'vision' | 'coach';

/** Where documents live. Both calls must reject on failure: a silent failure would lose data. */
export interface DocStorage {
  read(doc: DocName): Promise<unknown>;
  write(doc: DocName, value: unknown): Promise<void>;
}

export function memoryStorage(initial: Partial<Record<DocName, unknown>> = {}): DocStorage {
  const docs = new Map<DocName, string>(Object.entries(initial).map(([k, v]) => [k as DocName, JSON.stringify(v)]));
  return {
    read: async (d) => (docs.has(d) ? JSON.parse(docs.get(d)!) : null),
    write: async (d, v) => void docs.set(d, JSON.stringify(v)),
  };
}

/** Kept per collection file (the local database refuses more than 2 MB). */
export const LIMITS = { matchesPerPlayer: 300, matchesTotal: 900, timelinesPerPlayer: 20, timelinesTotal: 30, quarantine: 20, library: 500 };

/**
 * One JSON document: read once, change in order, written before the change counts. A document from a
 * newer app version is never overwritten.
 */
export class Doc<T extends object> {
  private value: T | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly storage: DocStorage;
  private readonly name: DocName;
  private readonly parse: (raw: Record<string, unknown> | null) => T;

  constructor(storage: DocStorage, name: DocName, parse: (raw: Record<string, unknown> | null) => T) {
    this.storage = storage;
    this.name = name;
    this.parse = parse;
  }

  read(): Promise<T> {
    return this.enqueue(async () => structuredClone(await this.load()));
  }

  /** `change` edits a copy; nothing changes in memory when the write fails. */
  update<R>(change: (doc: T) => R): Promise<R> {
    return this.enqueue(async () => {
      const next = structuredClone(await this.load());
      const result = change(next);
      try {
        await this.storage.write(this.name, { schemaVersion: SCHEMA_VERSION, ...next });
      } catch (e) {
        throw new DataError('storage', `could not save ${this.name}: ${errorText(e)}`);
      }
      this.value = next;
      return result;
    });
  }

  private enqueue<R>(run: () => Promise<R>): Promise<R> {
    const p = this.tail.then(run);
    this.tail = p.catch(() => undefined);
    return p;
  }

  private async load(): Promise<T> {
    if (this.value) return this.value;
    let raw: unknown;
    try {
      raw = await this.storage.read(this.name);
    } catch (e) {
      throw new DataError('storage', `could not read ${this.name}: ${errorText(e)}`);
    }
    if (raw === null || raw === undefined) return (this.value = this.parse(null));
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new DataError('storage', `${this.name} has an unknown format`);
    const { schemaVersion, ...rest } = raw as Record<string, unknown>;
    if (typeof schemaVersion !== 'number') throw new DataError('storage', `${this.name} has no schema version`);
    if (schemaVersion > SCHEMA_VERSION) throw new DataError('newer_schema', `${this.name} was written by a newer version of the app`);
    return (this.value = this.parse(rest));
  }
}

interface Quarantined {
  reason: string;
  record: unknown;
}

/** Valid records, and the others set aside: one broken record must not cost the user the rest. */
export function sift<T>(schema: z.ZodType<T>, raw: unknown, quarantine: Quarantined[]): T[] {
  const good: T[] = [];
  for (const record of Array.isArray(raw) ? raw : []) {
    const r = schema.safeParse(record);
    if (r.success) good.push(r.data);
    else quarantine.push({ reason: z.prettifyError(r.error).slice(0, 300), record });
  }
  return good;
}

interface MatchesDoc {
  players: PlayerIdentity[];
  matches: MatchSummary[];
  /** "<playerId>|<matchId>" of matches the user deleted: a sync must not bring them back. */
  deleted: string[];
  /** Player -> time: automatic sources may not add older matches ("forget everything until now"). */
  forgetBefore: Record<string, number>;
  quarantine: Quarantined[];
}

/** Which source wins when two disagree. */
const PRIORITY: Record<SourceRef['kind'], number> = {
  riot_api: 6, league_client: 5, json_import: 4, local_record: 3, manual: 2, user: 2, recording: 1, derived: 0,
};
const rank = (m: { sources: SourceRef[] }): number => Math.max(...m.sources.map((s) => PRIORITY[s.kind]));

/** Names of all fields nobody could fill. */
export function missingFields(m: Omit<MatchSummary, 'missing' | 'playerId'>): string[] {
  const out: string[] = [];
  if (m.identity.platform === null) out.push('platform');
  if (m.game.queueId === null) out.push('queueId');
  if (m.patch.patch === null) out.push('patch');
  if (m.game.game === 'tft' && m.patch.tftSet === null) out.push('tftSet');
  if (m.playedAt === null) out.push('playedAt');
  if (m.durationSec === null) out.push('durationSec');
  if (m.game.game === 'lol' && m.result === null) out.push('result');
  for (const [k, v] of Object.entries(m.stats)) if (v === null) out.push(k);
  return out;
}

/** `high` where it knows, `low` for the rest. */
const fill = <T extends object>(high: T, low: T): T =>
  Object.fromEntries(Object.entries(high).map(([k, v]) => [k, v ?? (low as Record<string, unknown>)[k] ?? null])) as T;

export function mergeMatches(old: MatchSummary, fresh: MatchSummary): MatchSummary {
  // The same source again replaces its older answer; a weaker source only fills holes.
  const [high, low] = rank(fresh) >= rank(old) ? [fresh, old] : [old, fresh];
  const known = high.identity.platform ? high : low;
  const sources = [...old.sources];
  for (const s of fresh.sources) {
    const at = sources.findIndex((x) => x.kind === s.kind && x.adapter === s.adapter);
    if (at < 0) sources.push(s);
    else sources[at] = s;
  }
  const merged = {
    ...high,
    identity: known.identity,
    game: fill(high.game, low.game),
    patch: { ...(high.patch.patch ? high.patch : low.patch), tftSet: high.patch.tftSet ?? low.patch.tftSet },
    playedAt: high.playedAt ?? low.playedAt,
    durationSec: high.durationSec ?? low.durationSec,
    result: high.result ?? low.result,
    stats: fill(high.stats, low.stats),
    sources: sources.slice(-10),
  };
  return { ...merged, missing: missingFields(merged) };
}

/** Same match: same id, or the same number when one source did not say on which server. */
const sameMatch = (a: MatchSummary['identity'], b: MatchSummary['identity']): boolean =>
  a.game === b.game && a.sourceId === b.sourceId && (a.platform === b.platform || a.platform === null || b.platform === null);

const withoutSources = (m: MatchSummary): string => JSON.stringify({ ...m, sources: m.sources.map((s) => s.kind + s.adapter) });

const newestFirst = (a: MatchSummary, b: MatchSummary): number => (b.playedAt ?? 0) - (a.playedAt ?? 0);

export interface IngestReport {
  playerId: string;
  added: string[];
  updated: string[];
  unchanged: number;
  /** Left out because the user deleted them. */
  skippedDeleted: number;
  rejected: { matchId: string; reason: string }[];
}

const sameAlias = (a: PlayerAlias, b: PlayerAlias): boolean => a.kind === b.kind && a.value.toLowerCase() === b.value.toLowerCase();

/** Data another module derives from a player's matches. It is deleted and exported together with them. */
export interface DerivedData {
  name: string;
  /** `matchId` null = everything of this player. */
  remove(playerId: string, matchId: string | null): Promise<void>;
  export(playerId: string): Promise<unknown>;
}

/** RS Data's records: players, matches, timelines and the library. Knows nothing about analysis. */
export class DataStore {
  private readonly matchesDoc: Doc<MatchesDoc>;
  private readonly timelinesDoc: Doc<{ timelines: MatchTimeline[] }>;
  private readonly libraryDoc: Doc<{ recordings: Recording[]; training: TrainingExample[] }>;

  private readonly derived: DerivedData[] = [];

  constructor(storage: DocStorage) {
    this.matchesDoc = new Doc(storage, 'matches', (raw) => {
      const quarantine = (Array.isArray(raw?.quarantine) ? raw.quarantine : []) as Quarantined[];
      const doc: MatchesDoc = {
        players: sift(PlayerIdentity, raw?.players, quarantine),
        matches: sift(MatchSummary, raw?.matches, quarantine),
        deleted: z.array(z.string()).catch([]).parse(raw?.deleted ?? []),
        forgetBefore: z.record(z.string(), z.number()).catch({}).parse(raw?.forgetBefore ?? {}),
        quarantine,
      };
      doc.quarantine = quarantine.slice(-LIMITS.quarantine);
      return doc;
    });
    // Timelines can be fetched again, so broken ones are simply dropped.
    this.timelinesDoc = new Doc(storage, 'timelines', (raw) => ({ timelines: sift(MatchTimeline, raw?.timelines, []) }));
    this.libraryDoc = new Doc(storage, 'library', (raw) => ({
      recordings: sift(Recording, raw?.recordings, []),
      training: sift(TrainingExample, raw?.training, []),
    }));
  }

  attach(d: DerivedData): void {
    this.derived.push(d);
  }

  async exportDerived(playerId: string): Promise<Record<string, unknown>> {
    return Object.fromEntries(await Promise.all(this.derived.map(async (d) => [d.name, await d.export(playerId)] as const)));
  }

  /** Adds or completes matches of one player. `automatic` = a background sync, which respects deletions. */
  ingest(player: PlayerDraft, drafts: MatchDraft[], o: { automatic: boolean }): Promise<IngestReport> {
    return this.matchesDoc.update((doc) => {
      const playerId = resolvePlayer(doc, player);
      const report: IngestReport = { playerId, added: [], updated: [], unchanged: 0, skippedDeleted: 0, rejected: [] };
      for (const draft of drafts) {
        const parsed = MatchSummary.safeParse({ ...draft, playerId, missing: missingFields(draft) });
        if (!parsed.success) {
          report.rejected.push({ matchId: draft.identity.matchId, reason: z.prettifyError(parsed.error).slice(0, 300) });
          continue;
        }
        const m = parsed.data;
        const tombstone = doc.deleted.findIndex((d) => {
          const [p, id] = d.split('|');
          return p === playerId && (id === m.identity.matchId || id!.endsWith(`_${m.identity.sourceId}`) && id!.startsWith(`${m.identity.game}:`));
        });
        if (o.automatic && (tombstone >= 0 || (m.playedAt ?? 0) < (doc.forgetBefore[playerId] ?? 0))) {
          report.skippedDeleted++;
          continue;
        }
        // Adding a deleted match by hand is the user changing their mind.
        if (tombstone >= 0) doc.deleted.splice(tombstone, 1);
        const at = doc.matches.findIndex((x) => x.playerId === playerId && sameMatch(x.identity, m.identity));
        if (at < 0) {
          doc.matches.push(m);
          report.added.push(m.identity.matchId);
          continue;
        }
        const merged = mergeMatches(doc.matches[at]!, m);
        if (withoutSources(merged) === withoutSources(doc.matches[at]!)) report.unchanged++;
        else report.updated.push(merged.identity.matchId);
        doc.matches[at] = merged;
      }
      doc.matches = cap(doc.matches.sort(newestFirst), (m) => m.playerId, LIMITS.matchesPerPlayer, LIMITS.matchesTotal);
      return report;
    });
  }

  /** Keeps a timeline for a match that is already stored; false when it is not (or was deleted). */
  async ingestTimeline(playerId: string, draft: TimelineDraft): Promise<boolean> {
    const sourceId = draft.matchId.split('_').slice(1).join('_');
    const match = (await this.matches(playerId)).find((m) => m.identity.game === 'lol' && m.identity.sourceId === sourceId);
    if (!match) return false;
    const parsed = MatchTimeline.safeParse({ ...draft, matchId: match.identity.matchId, playerId });
    if (!parsed.success) throw new DataError('invalid', `timeline: ${z.prettifyError(parsed.error).slice(0, 300)}`);
    const order = new Map((await this.matches()).map((m, i) => [`${m.playerId}|${m.identity.matchId}`, i]));
    const position = (t: MatchTimeline): number => order.get(`${t.playerId}|${t.matchId}`) ?? Infinity;
    await this.timelinesDoc.update((doc) => {
      const rest = doc.timelines.filter((t) => !(t.playerId === playerId && t.matchId === match.identity.matchId));
      doc.timelines = cap([...rest, parsed.data].sort((a, b) => position(a) - position(b)), (t) => t.playerId, LIMITS.timelinesPerPlayer, LIMITS.timelinesTotal);
    });
    return true;
  }

  async players(): Promise<PlayerIdentity[]> {
    return (await this.matchesDoc.read()).players;
  }

  /** Newest first. */
  async matches(playerId?: string, game?: GameId): Promise<MatchSummary[]> {
    return (await this.matchesDoc.read()).matches.filter((m) => (!playerId || m.playerId === playerId) && (!game || m.game.game === game));
  }

  async timelines(playerId: string): Promise<MatchTimeline[]> {
    return (await this.timelinesDoc.read()).timelines.filter((t) => t.playerId === playerId);
  }

  async quarantined(): Promise<Quarantined[]> {
    return (await this.matchesDoc.read()).quarantine;
  }

  /** Deletes one match for good: later syncs leave it out. */
  async deleteMatch(playerId: string, matchId: string): Promise<boolean> {
    const found = await this.matchesDoc.update((doc) => {
      const before = doc.matches.length;
      doc.matches = doc.matches.filter((m) => !(m.playerId === playerId && m.identity.matchId === matchId));
      if (doc.matches.length === before) return false;
      doc.deleted = [...doc.deleted, `${playerId}|${matchId}`].slice(-2000);
      return true;
    });
    if (found) for (const d of this.derived) await d.remove(playerId, matchId);
    if (found) await this.timelinesDoc.update((doc) => void (doc.timelines = doc.timelines.filter((t) => !(t.playerId === playerId && t.matchId === matchId))));
    return found;
  }

  /** Deletes everything about a player. Background syncs may only add matches played after `now`. */
  async forgetPlayer(playerId: string, now: number): Promise<void> {
    for (const d of this.derived) await d.remove(playerId, null);
    await this.timelinesDoc.update((doc) => void (doc.timelines = doc.timelines.filter((t) => t.playerId !== playerId)));
    await this.libraryDoc.update((doc) => void (doc.recordings = doc.recordings.filter((r) => r.playerId !== playerId)));
    await this.matchesDoc.update((doc) => {
      doc.matches = doc.matches.filter((m) => m.playerId !== playerId);
      doc.deleted = doc.deleted.filter((d) => !d.startsWith(`${playerId}|`));
      doc.quarantine = [];
      // The identity stays, otherwise the next sync would not know that this player was forgotten.
      doc.forgetBefore[playerId] = now;
    });
  }

  addRecording(r: Recording): Promise<void> {
    const parsed = check(Recording, r);
    return this.libraryDoc.update((doc) => void (doc.recordings = [...doc.recordings.filter((x) => x.id !== parsed.id), parsed].slice(-LIMITS.library)));
  }

  addTrainingExample(t: TrainingExample): Promise<void> {
    const parsed = check(TrainingExample, t);
    return this.libraryDoc.update((doc) => void (doc.training = [...doc.training.filter((x) => x.id !== parsed.id), parsed].slice(-LIMITS.library)));
  }

  library(): Promise<{ recordings: Recording[]; training: TrainingExample[] }> {
    return this.libraryDoc.read();
  }
}

export function check<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new DataError('invalid', z.prettifyError(r.error).slice(0, 500));
  return r.data;
}

/** Keeps the first `perKey` of every key and `all` together (the input is sorted by importance). */
function cap<T>(items: T[], key: (t: T) => string, perKey: number, all: number): T[] {
  const n = new Map<string, number>();
  return items
    .filter((t) => {
      const k = key(t);
      n.set(k, (n.get(k) ?? 0) + 1);
      return n.get(k)! <= perKey;
    })
    .slice(0, all);
}

/** The known player with one of these aliases, or a new one. A PUUID outranks a (reusable) Riot ID. */
function resolvePlayer(doc: MatchesDoc, draft: PlayerDraft): string {
  if (!draft.aliases.length) throw new DataError('invalid', 'a player needs at least one id');
  const ordered = [...draft.aliases].sort((a, b) => Number(a.kind === 'riot_id') - Number(b.kind === 'riot_id'));
  let known: PlayerIdentity | undefined;
  for (const a of ordered) {
    known = doc.players.find((p) => p.aliases.some((x) => sameAlias(x, a)) && !contradicts(p, draft.aliases));
    if (known) break;
  }
  if (!known) {
    known = { playerId: stableId('player', ordered[0]!.kind, ordered[0]!.value.toLowerCase()), riotId: draft.riotId, aliases: [] };
    doc.players.push(known);
  }
  known.riotId = draft.riotId ?? known.riotId;
  for (const a of draft.aliases) if (!known.aliases.some((x) => sameAlias(x, a))) known.aliases.push(a);
  known.aliases = known.aliases.slice(-40);
  check(PlayerIdentity, known);
  return known.playerId;
}

/** Same kind of PUUID with another value = another account, even when a Riot ID was taken over. */
const contradicts = (p: PlayerIdentity, aliases: PlayerAlias[]): boolean =>
  aliases.some((a) => a.kind.endsWith('puuid') && p.aliases.some((x) => x.kind === a.kind) && !p.aliases.some((x) => sameAlias(x, a)));
