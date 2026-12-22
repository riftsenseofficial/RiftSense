import type { DocStorage } from '../data/store.ts';
import { evaluate, type Evaluation } from './evaluate.ts';
import { buildProblems, runeProblems, type Problem } from './legality.ts';
import type { PatchData, Scenario } from './types.ts';

/** The numbers kept with a saved simulation, so a later patch can be compared even without the old data. */
export interface SavedNumbers { dps: number; burst: number; hps: number; ttk: number | null; ehpPhysical: number; ehpMagic: number; cost: number; hpLeft: number }
export interface SavedSimulation { id: string; name: string; savedAt: string; patch: string; engine: number; scenario: Scenario; numbers: SavedNumbers }
/** Raised when the rules of the engine change, so an old number is not mistaken for a patch change. */
export const ENGINE_VERSION = 1;
export const MAX_SAVED = 60;
interface File { v: 1; items: SavedSimulation[] }

export const numbersOf = (e: Evaluation): SavedNumbers => ({ dps: e.dps, burst: e.burst, hps: e.hps, ttk: e.ttk.expected, ehpPhysical: e.survival.ehpPhysical, ehpMagic: e.survival.ehpMagic, cost: e.cost, hpLeft: e.survival.hpLeft });

/** Simulations saved by the user, newest first. A failed read is an error, never an empty list. */
export class SimulationStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly storage: DocStorage;
  constructor(storage: DocStorage) { this.storage = storage; }
  async list(): Promise<SavedSimulation[]> {
    const raw = (await this.storage.read('simulations')) as File | null;
    if (raw === null) return [];
    if (raw.v !== 1 || !Array.isArray(raw.items)) throw new Error('Saved simulations come from a newer version of the app');
    return raw.items;
  }
  private change(fn: (l: SavedSimulation[]) => SavedSimulation[]): Promise<SavedSimulation[]> {
    const next = this.queue.then(async () => { const items = fn(await this.list()); await this.storage.write('simulations', { v: 1, items } satisfies File); return items; });
    this.queue = next.catch(() => undefined);
    return next;
  }
  /** Throws when the list is full: nothing is dropped silently. */
  save(x: SavedSimulation) {
    return this.change((l) => {
      const rest = l.filter((y) => y.id !== x.id);
      if (rest.length >= MAX_SAVED) throw new Error('full');
      return [x, ...rest];
    });
  }
  remove(id: string) { return this.change((l) => l.filter((x) => x.id !== id)); }
}
export const makeSaved = (name: string, patch: PatchData, scenario: Scenario, e: Evaluation, now = new Date(), id = `sim-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`): SavedSimulation =>
  ({ id, name, savedAt: now.toISOString(), patch: patch.patch, engine: ENGINE_VERSION, scenario: structuredClone(scenario), numbers: numbersOf(e) });

export interface PatchComparison { problems: Problem[]; now: SavedNumbers | null; engineChanged: boolean }
/** Runs a saved simulation on another patch. A build that is no longer legal there gives the reason, not a number. */
export function rerun(patch: PatchData, x: SavedSimulation): PatchComparison {
  const { attacker, enemy } = x.scenario;
  const problems = [...buildProblems(patch, attacker.items, attacker.champion), ...buildProblems(patch, enemy.items, enemy.champion), ...(attacker.runes ? runeProblems(patch, attacker.runes) : []), ...(enemy.runes ? runeProblems(patch, enemy.runes) : [])];
  const known = patch.champions[attacker.champion] && patch.champions[enemy.champion];
  return { problems, now: problems.length || !known ? null : numbersOf(evaluate(patch, x.scenario)), engineChanged: x.engine !== ENGINE_VERSION };
}
