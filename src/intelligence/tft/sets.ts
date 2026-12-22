import type { ItemData, SetData, TraitData, UnitData } from './types.ts';

/** Loads a set on demand. A set that is not in the app is an error, never another set. */
const LOADERS: Record<number, () => Promise<{ default: unknown }>> = {
  17: () => import('./data/set17.json'),
  19: () => import('./data/set19.json'),
};
export const SETS = Object.keys(LOADERS).map(Number).sort((a, b) => b - a);
/** The newest set whose stats and abilities are public, so its fights can be calculated. */
export const COMBAT_SET = 17;

export class TftSet {
  readonly data: SetData;
  private readonly units: Map<string, UnitData>;
  private readonly traits: Map<string, TraitData>;
  private readonly items: Map<string, ItemData>;
  constructor(data: SetData) {
    this.data = data;
    this.units = new Map(data.units.map((u) => [u.id, u]));
    this.traits = new Map(data.traits.map((t) => [t.id, t]));
    this.items = new Map(data.items.map((i) => [i.id, i]));
  }
  get set(): number { return this.data.set; }
  unit(id: string): UnitData | null { return this.units.get(id) ?? null; }
  trait(id: string): TraitData | null { return this.traits.get(id) ?? null; }
  item(id: string): ItemData | null { return this.items.get(id) ?? null; }
}
const cache = new Map<number, Promise<TftSet>>();
export function loadSet(set: number): Promise<TftSet> {
  const load = LOADERS[set];
  if (!load) return Promise.reject(new Error(`set ${set} is not in this version of the app`));
  let p = cache.get(set);
  if (!p) {
    p = load().then((m) => new TftSet(m.default as SetData));
    p.catch(() => cache.delete(set));
    cache.set(set, p);
  }
  return p;
}

export interface ActiveTrait { id: string; count: number; level: number; min: number; next: number | null }
/** Traits of a team. The same champion twice counts once; an emblem adds its trait to the holder. */
export function activeTraits(set: TftSet, team: { unitId: string; items: string[] }[]): ActiveTrait[] {
  const who = new Map<string, Set<string>>();
  for (const u of team) {
    const own = [...(set.unit(u.unitId)?.traits ?? []), ...u.items.flatMap((i) => (set.item(i)?.kind === 'emblem' ? set.item(i)!.traits : []))];
    for (const t of own) who.set(t, (who.get(t) ?? new Set()).add(u.unitId));
  }
  const out: ActiveTrait[] = [];
  for (const [id, units] of who) {
    const levels = set.trait(id)?.levels ?? [];
    if (!levels.length) continue;
    const level = levels.filter((l) => units.size >= l.min).length;
    out.push({ id, count: units.size, level, min: level ? levels[level - 1]!.min : 0, next: levels[level]?.min ?? null });
  }
  return out.sort((a, b) => b.level - a.level || b.count - a.count || a.id.localeCompare(b.id));
}
