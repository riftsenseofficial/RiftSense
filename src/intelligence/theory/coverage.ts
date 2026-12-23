import { KITS } from './champions.ts';
import { ITEMS } from './items.ts';
import { RUNES } from './runes.ts';
import REVIEWED from './reviewed.ts';
import { text, type Mechanic, type PatchData, type Text, type Trust } from './types.ts';

/**
 * A rule is only used while the game still describes it the way it did when the rule was written.
 * `reviewed.ts` holds the fingerprint (description without numbers + names + formula shape) of every
 * mechanic at that moment. New numbers on a new patch are fine; a new shape switches the mechanic off
 * until somebody reads it again (`node scripts/theory/review.mjs <patch>`).
 */
const cache = new WeakMap<PatchData, Map<string, boolean>>();
/** What a person decided about a published release: accepted fingerprints, and mechanics switched off. */
export interface Review { approved: Record<string, string>; disabled: string[] }
const reviews = new WeakMap<PatchData, Review>();
export function setReview(p: PatchData, r: Review): PatchData { reviews.set(p, { approved: r.approved, disabled: r.disabled }); cache.delete(p); return p; }
/** Current fingerprint of a mechanic, or null when the patch does not have it. */
export function fingerprint(p: PatchData, id: string): string | null {
  const [kind, a, b] = id.split(':');
  if (kind === 'item') return p.items[a]?.sig ?? null;
  if (kind === 'rune') return p.runes[a]?.sig ?? null;
  const mech = KITS[a]?.mechanics.find((m) => m.part === b);
  const sigs = mech?.spells.map((s) => p.kits[a]?.spells[s]?.sig);
  return sigs && sigs.every(Boolean) ? sigs.join('+') : null;
}
export function mechanicOk(p: PatchData, id: string): boolean {
  let m = cache.get(p);
  if (!m) cache.set(p, (m = new Map()));
  let ok = m.get(id);
  if (ok === undefined) {
    const now = fingerprint(p, id), r = reviews.get(p);
    m.set(id, (ok = now !== null && !r?.disabled.includes(id) && (REVIEWED[id] === now || r?.approved[id] === now)));
  }
  return ok;
}
export const allMechanicIds = () => [
  ...Object.entries(KITS).flatMap(([c, k]) => k.mechanics.map((m) => `champion:${c}:${m.part}`)),
  ...Object.keys(ITEMS).map((i) => `item:${i}`), ...Object.keys(RUNES).map((r) => `rune:${r}`),
];

const CHANGED = text('The description of this mechanic changed on this patch. It is switched off until it is reviewed.', 'Opis ove mehanike je promijenjen na ovom patchu. Isključena je dok se ne pregleda.');
const UNKNOWN_ITEM = text('Only the stats of this item are counted.', 'Računaju se samo statovi ovog itema.');
const nothing = (t: Text | undefined) => (t && t.en ? t : undefined);

export function itemMechanic(p: PatchData, itemId: number): Mechanic {
  const id = `item:${itemId}`;
  const it = p.items[itemId];
  const def = ITEMS[itemId];
  if (!def) return it && !it.text ? { id, trust: 'verified' } : { id, trust: 'unsupported', note: UNKNOWN_ITEM };
  if (def.trust !== 'unsupported' && !mechanicOk(p, id)) return { id, trust: 'unsupported', note: CHANGED };
  return { id, trust: def.trust, note: nothing(def.note) };
}
export function runeMechanic(p: PatchData, runeId: number): Mechanic {
  const id = `rune:${runeId}`;
  const def = RUNES[runeId];
  if (!def) return { id, trust: 'unsupported' };
  if (def.trust !== 'unsupported' && !mechanicOk(p, id)) return { id, trust: 'unsupported', note: CHANGED };
  return { id, trust: def.trust, note: nothing(def.note) };
}
export function championMechanics(p: PatchData, champion: string): Mechanic[] {
  return (KITS[champion]?.mechanics ?? []).map((m) => {
    const id = `champion:${champion}:${m.part}`;
    return m.trust !== 'unsupported' && !mechanicOk(p, id) ? { id, trust: 'unsupported', note: CHANGED } : { id, trust: m.trust, note: m.note };
  });
}
/** The abilities of this champion are simulated. The data can hold the abilities of champions that are not. */
export const hasKit = (champion: string) => champion in KITS;

export interface CoverageCount { verified: number; assumed: number; unsupported: number }
export interface Coverage { patch: string; champions: Record<string, Mechanic[]>; items: Mechanic[]; runes: Mechanic[]; count: { champions: CoverageCount; items: CoverageCount; runes: CoverageCount } }
const count = (l: Mechanic[]): CoverageCount => { const c = { verified: 0, assumed: 0, unsupported: 0 }; for (const m of l) c[m.trust as Trust]++; return c; };
/** Finished items a player can put in a build: components are left out. */
export const isFinished = (p: PatchData, id: number) => { const i = p.items[id]; return !!i && !i.needs && !i.into.some((x) => p.items[x] && !p.items[x].needs) && i.total >= 900; };
export function coverage(p: PatchData): Coverage {
  const champions = Object.fromEntries(Object.keys(KITS).filter((c) => p.kits[c]).map((c) => [c, championMechanics(p, c)]));
  const items = Object.keys(p.items).map(Number).filter((i) => isFinished(p, i)).map((i) => itemMechanic(p, i));
  const runes = Object.keys(p.runes).map(Number).map((r) => runeMechanic(p, r));
  return { patch: p.patch, champions, items, runes, count: { champions: count(Object.values(champions).flat()), items: count(items), runes: count(runes) } };
}
