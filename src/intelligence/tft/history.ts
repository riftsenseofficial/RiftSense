import type { MatchSummary, TftStats } from '../core/index.ts';
import { wilson, type Interval } from './random.ts';
import { text, type Text } from './types.ts';

/**
 * Statistics of one player's finished TFT matches. A sample is always one player, one set and one queue:
 * mixing any of them would give a number that describes nobody.
 */
export type TftMatch = MatchSummary & { stats: TftStats };
export const isTft = (m: MatchSummary): m is TftMatch => m.stats.game === 'tft';

const QUEUES: Record<number, Text> = {
  1090: text('Normal', 'Normal'), 1100: text('Ranked', 'Ranked'), 1130: text('Hyper Roll', 'Hyper Roll'), 1160: text('Double Up', 'Double Up'),
};
export const queueName = (id: number | null): Text => (id === null ? text('Unknown queue', 'Nepoznat queue') : (QUEUES[id] ?? text(`Queue ${id}`, `Queue ${id}`)));

export interface Scope { playerId: string; set: number | null; queueId: number | null; patch: string | null }
export interface ScopeOption extends Scope { matches: number }

const same = (m: TftMatch, s: Scope): boolean =>
  m.playerId === s.playerId && m.patch.tftSet === s.set && m.game.queueId === s.queueId && (s.patch === null || m.patch.patch === s.patch);

/** Every player + set + queue there is, newest set first. `patch: null` = all patches of that set. */
export function scopes(matches: MatchSummary[]): ScopeOption[] {
  const out = new Map<string, ScopeOption>();
  for (const m of matches.filter(isTft)) {
    const k = `${m.playerId}|${m.patch.tftSet}|${m.game.queueId}`;
    const o = out.get(k) ?? { playerId: m.playerId, set: m.patch.tftSet, queueId: m.game.queueId, patch: null, matches: 0 };
    o.matches++;
    out.set(k, o);
  }
  return [...out.values()].sort((a, b) => (b.set ?? 0) - (a.set ?? 0) || b.matches - a.matches);
}
const patchOrder = (p: string): number => { const [a, b] = p.split('.').map(Number); return a! * 1000 + b!; };
export const patchesOf = (matches: MatchSummary[], s: Scope): string[] =>
  [...new Set(matches.filter(isTft).filter((m) => same(m, { ...s, patch: null })).map((m) => m.patch.patch).filter((p): p is string => p !== null))].sort((a, b) => patchOrder(b) - patchOrder(a));

export const inScope = (matches: MatchSummary[], s: Scope): TftMatch[] => matches.filter(isTft).filter((m) => same(m, s)).sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0));

export interface Average { value: number; from: number }
export interface Usage { id: string; games: number; placement: number }
export interface TftReport {
  matches: number;
  /** Matches whose placement is known; the rates are about these. */
  placed: number;
  placement: number | null;
  distribution: number[];
  top4: (Interval & { value: number }) | null;
  first: (Interval & { value: number }) | null;
  level: Average | null;
  goldLeft: Average | null;
  eliminations: Average | null;
  damage: Average | null;
  units: Usage[];
  traits: Usage[];
  items: Usage[];
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
function average(ms: TftMatch[], f: (s: TftStats) => number | null): Average | null {
  const xs = ms.map((m) => f(m.stats)).filter((x): x is number => x !== null);
  return xs.length ? { value: mean(xs), from: xs.length } : null;
}
/** How often the player ended with each thing and their own average place with it. Not a win rate of the thing. */
function usage(ms: TftMatch[], f: (s: TftStats) => string[] | null): Usage[] {
  const seen = new Map<string, number[]>();
  for (const m of ms) for (const id of new Set(f(m.stats) ?? [])) seen.set(id, [...(seen.get(id) ?? []), m.stats.placement!]);
  return [...seen].map(([id, p]) => ({ id, games: p.length, placement: mean(p) })).sort((a, b) => b.games - a.games || a.placement - b.placement || a.id.localeCompare(b.id));
}

export function report(sample: TftMatch[]): TftReport {
  const mixed = new Set(sample.map((m) => `${m.playerId}|${m.patch.tftSet}|${m.game.queueId}`));
  if (mixed.size > 1) throw new Error('a TFT sample must be one player, one set and one queue');
  const placed = sample.filter((m) => m.stats.placement !== null);
  const places = placed.map((m) => m.stats.placement!);
  const rate = (hit: (p: number) => boolean) => (places.length ? { value: places.filter(hit).length / places.length, ...wilson(places.filter(hit).length, places.length) } : null);
  return {
    matches: sample.length, placed: placed.length,
    placement: places.length ? mean(places) : null,
    distribution: Array.from({ length: 8 }, (_, i) => places.filter((p) => p === i + 1).length),
    top4: rate((p) => p <= 4), first: rate((p) => p === 1),
    level: average(sample, (s) => s.level), goldLeft: average(sample, (s) => s.goldLeft),
    eliminations: average(sample, (s) => s.playersEliminated), damage: average(sample, (s) => s.damageToPlayers),
    units: usage(placed, (s) => s.units?.map((u) => u.unitId) ?? null),
    traits: usage(placed, (s) => s.traits?.filter((t) => (t.tier ?? 0) > 0).map((t) => t.traitId) ?? null),
    items: usage(placed, (s) => s.units?.flatMap((u) => u.items) ?? null),
  };
}

/** `lastRound` of Riot's data as the game shows it ("4-2"): stage 1 has four rounds, the others seven. */
export function roundLabel(n: number | null): string | null {
  if (n === null || n < 1) return null;
  return n <= 4 ? `1-${n}` : `${Math.floor((n - 5) / 7) + 2}-${((n - 5) % 7) + 1}`;
}
