import { currentRelease, liveSet, loadRelease, releasedSets, releaseFor } from '../gamedata/registry.ts';
import { CURRENT_SET, rulesOf } from './rules.ts';
import type { ItemData, SetData, TraitData, UnitData } from './types.ts';

/** Sets shipped with the app. A set that is not known is an error, never another set. */
const LOADERS: Record<number, () => Promise<{ default: unknown }>> = {
  17: () => import('./data/set17.json'),
  19: () => import('./data/set19.json'),
};
/** Patch of the shipped files: the patch whose game files or Data Dragon they were built from. */
export const BUNDLED_PATCH: Record<number, string> = { 17: '16.24', 19: '16.24' };
export const SETS = Object.keys(LOADERS).map(Number).sort((a, b) => b - a);
/** Shipped and published sets whose economy rules are known, newest first. */
export const sets = (): number[] => [...new Set([...SETS, ...releasedSets()])].filter((n) => rulesOf(n) !== null).sort((a, b) => b - a);
/** The set that is played now; the newest one with rules while a new set is still being reviewed. */
export const currentSet = (): number => {
  const live = liveSet() ?? CURRENT_SET;
  return sets().includes(live) ? live : sets()[0]!;
};
/** The newest set whose stats and abilities are public, so its fights can be calculated. */
export const COMBAT_SET = 17;

export class TftSet {
  readonly data: SetData;
  /** What a person decided about a published release: accepted fingerprints, and mechanics switched off. */
  readonly review: { approved: Record<string, string>; disabled: string[] } | null;
  private readonly units: Map<string, UnitData>;
  private readonly traits: Map<string, TraitData>;
  private readonly items: Map<string, ItemData>;
  constructor(data: SetData, review: TftSet['review'] = null) {
    this.data = data;
    this.review = review;
    this.units = new Map(data.units.map((u) => [u.id, u]));
    this.traits = new Map(data.traits.map((t) => [t.id, t]));
    this.items = new Map(data.items.map((i) => [i.id, i]));
  }
  get set(): number { return this.data.set; }
  unit(id: string): UnitData | null { return this.units.get(id) ?? null; }
  trait(id: string): TraitData | null { return this.traits.get(id) ?? null; }
  item(id: string): ItemData | null { return this.items.get(id) ?? null; }
}
const cache = new Map<string, Promise<TftSet>>();
/** `patch`: the data of exactly this patch when it is known. `exactPatch` tells whether it is. */
export function loadSet(set: number, patch?: string | null): Promise<TftSet> {
  const line = `tft-${set}`, r = (patch ? releaseFor(line, patch) : null) ?? (patch && BUNDLED_PATCH[set] === patch ? null : currentRelease(line)), bundled = LOADERS[set];
  if (!r && !bundled) return Promise.reject(new Error(`set ${set} is not available`));
  const key = r ? `${r.sha256}|${JSON.stringify([r.approved, r.disabled])}` : String(set);
  let p = cache.get(key);
  if (!p) {
    p = r
      ? loadRelease(r).then((pack) => {
          if (pack.kind !== 'tft' || pack.set.set !== set) throw new Error('Not a release of this set');
          return new TftSet(pack.set, r);
        })
      : bundled!().then((m) => new TftSet(m.default as SetData));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}
/** Whether the app has the definitions of exactly this patch of the set. */
export const exactPatch = (set: number, patch: string | null): boolean => !!patch && (BUNDLED_PATCH[set] === patch || releaseFor(`tft-${set}`, patch) !== null);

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
