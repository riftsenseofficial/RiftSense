import { z } from 'zod';
import type { DocStorage } from '../data/store.ts';
import { Board } from './board.ts';
import { Composition } from './comps.ts';
import type { StrategyKind } from './economy.ts';
import { RoundLog } from './review.ts';

/** Boards, compositions, favorites, round logs and own strategy timings of the user, in the local database. */
const round = z.string().regex(/^[1-9]-[1-7]$/);
export const PlanEntry = z.strictObject({
  set: z.number().int(), patch: z.string().max(20),
  strategy: z.strictObject({
    kind: z.enum(['standard', 'fast8', 'fast9', 'slow_roll', 'reroll', 'economy', 'tempo']), floor: z.number().int().min(0).max(100),
    levels: z.array(z.strictObject({ level: z.number().int().min(2).max(12), at: round })).max(11), rolls: z.array(z.strictObject({ from: round, to: round.nullable(), keep: z.number().int().min(0).max(100) })).max(6),
  }),
});
export type PlanEntry = z.infer<typeof PlanEntry>;
const File = z.strictObject({ v: z.literal(1), boards: z.array(Board).max(60), comps: z.array(Composition).max(60), favorites: z.array(z.string().max(60)).max(200), logs: z.array(RoundLog).max(100), plans: z.array(PlanEntry).max(60) });
export type TftFile = z.infer<typeof File>;
const empty = (): TftFile => ({ v: 1, boards: [], comps: [], favorites: [], logs: [], plans: [] });

export class TftStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly storage: DocStorage;
  constructor(storage: DocStorage) { this.storage = storage; }
  /** A file that cannot be read is an error: starting over would delete the user's boards. */
  async read(): Promise<TftFile> {
    const raw = await this.storage.read('tft');
    if (raw === null || raw === undefined) return empty();
    const p = File.safeParse(raw);
    if (!p.success) throw new Error('The saved TFT data cannot be read by this version of the app');
    return p.data;
  }
  private change(f: (x: TftFile) => TftFile): Promise<TftFile> {
    const next = this.queue.then(async () => {
      const p = File.safeParse(f(await this.read()));
      // Also the limits: a full list refuses the new entry instead of dropping an old one.
      if (!p.success) throw new Error(p.error.issues.some((i) => i.code === 'too_big' && i.path.length === 1) ? 'full' : 'invalid');
      await this.storage.write('tft', p.data);
      return p.data;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
  saveBoard(b: Board) { return this.change((x) => ({ ...x, boards: [b, ...x.boards.filter((y) => y.id !== b.id)] })); }
  removeBoard(id: string) { return this.change((x) => ({ ...x, boards: x.boards.filter((y) => y.id !== id) })); }
  saveComp(c: Composition) { return this.change((x) => ({ ...x, comps: [c, ...x.comps.filter((y) => y.id !== c.id)] })); }
  removeComp(id: string) { return this.change((x) => ({ ...x, comps: x.comps.filter((y) => y.id !== id), favorites: x.favorites.filter((y) => y !== id) })); }
  favorite(id: string, on: boolean) { return this.change((x) => ({ ...x, favorites: on ? [...new Set([...x.favorites, id])] : x.favorites.filter((y) => y !== id) })); }
  saveLog(l: RoundLog) { return this.change((x) => ({ ...x, logs: [l, ...x.logs.filter((y) => y.matchId !== l.matchId || y.playerId !== l.playerId)] })); }
  /** One own plan for each set, patch and kind. */
  savePlan(p: PlanEntry) { return this.change((x) => ({ ...x, plans: [p, ...x.plans.filter((y) => !samePlan(y, p.set, p.patch, p.strategy.kind))] })); }
  removePlan(set: number, patch: string, kind: StrategyKind) { return this.change((x) => ({ ...x, plans: x.plans.filter((y) => !samePlan(y, set, patch, kind)) })); }
}
const samePlan = (p: PlanEntry, set: number, patch: string, kind: StrategyKind): boolean => p.set === set && p.patch === patch && p.strategy.kind === kind;
export const planFor = (f: TftFile, set: number, patch: string, kind: StrategyKind): PlanEntry | null => f.plans.find((p) => samePlan(p, set, patch, kind)) ?? null;
