import * as z from 'zod';
import type { DataStore, DocStorage } from '../data/store.ts';
import { Doc, check, sift } from '../data/store.ts';
import { LolMatchValues } from './metric.ts';
import { LolRecord } from './model.ts';
import type { MatchReport } from './analyze.ts';

const StoredRecord = z.strictObject({ playerId: z.string().min(1).max(200), championId: z.number().int().positive().nullable(), record: LolRecord });
export type StoredRecord = z.infer<typeof StoredRecord>;

export const LOL_LIMITS = {
  valuesPerPlayer: 300,
  values: 900,
  records: 12,
  /** The local database refuses more than 2 MB per collection; a full match has about 0.2 to 0.3 MB. */
  recordBytes: 1_800_000,
};

/** Analysed matches of the player: small numbers for all of them, the full match only for the newest. */
export class LolStore {
  private readonly values: Doc<{ values: LolMatchValues[] }>;
  private readonly full: Doc<{ records: StoredRecord[] }>;
  private readonly data: DataStore;

  constructor(storage: DocStorage, data: DataStore) {
    this.data = data;
    // Both can be worked out again from the match, so broken entries are dropped.
    this.values = new Doc(storage, 'lol_values', (raw) => ({ values: sift(LolMatchValues, raw?.values, []) }));
    this.full = new Doc(storage, 'lol_records', (raw) => ({ records: sift(StoredRecord, raw?.records, []) }));
    data.attach({
      name: 'lol',
      remove: async (playerId, matchId) => {
        const gone = (p: string, m: string) => p === playerId && (matchId === null || m === matchId);
        await this.values.update((d) => void (d.values = d.values.filter((v) => !gone(v.playerId, v.matchId))));
        await this.full.update((d) => void (d.records = d.records.filter((r) => !gone(r.playerId, r.record.identity.matchId))));
      },
      export: (playerId) => this.history(playerId),
    });
  }

  /** Newest first. */
  async history(playerId: string): Promise<LolMatchValues[]> {
    return (await this.values.read()).values.filter((v) => v.playerId === playerId);
  }

  /** Newest first. */
  async records(playerId?: string): Promise<StoredRecord[]> {
    return (await this.full.read()).records.filter((r) => !playerId || r.playerId === playerId);
  }

  /**
   * Keeps an analysed match. Only matches RS Data has count, so a match the user deleted does not
   * come back, and nobody else's match gets into the player's history.
   */
  async save(report: MatchReport, record: LolRecord): Promise<boolean> {
    if (report.status === 'remake' || report.status === 'unsupported_queue') return false;
    const known = await this.data.matches(report.playerId, 'lol');
    if (!known.some((m) => m.identity.matchId === report.matchId)) return false;
    const v = check(LolMatchValues, report.values);
    await this.values.update((d) => {
      const rest = d.values.filter((x) => !(x.playerId === v.playerId && x.matchId === v.matchId));
      const sorted = [...rest, v].sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0));
      const n = new Map<string, number>();
      d.values = sorted.filter((x) => {
        n.set(x.playerId, (n.get(x.playerId) ?? 0) + 1);
        return n.get(x.playerId)! <= LOL_LIMITS.valuesPerPlayer;
      }).slice(0, LOL_LIMITS.values);
    });
    await this.full.update((d) => {
      const rest = d.records.filter((x) => !(x.playerId === v.playerId && x.record.identity.matchId === v.matchId));
      const sorted = [...rest, check(StoredRecord, { playerId: v.playerId, championId: v.championId, record })].sort((a, b) => (b.record.playedAt ?? 0) - (a.record.playedAt ?? 0)).slice(0, LOL_LIMITS.records);
      let bytes = 0;
      d.records = sorted.filter((x) => (bytes += JSON.stringify(x).length) <= LOL_LIMITS.recordBytes);
    });
    return true;
  }
}
