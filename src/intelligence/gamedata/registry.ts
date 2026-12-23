import type { SetRules } from '../tft/types.ts';
import type { Pack, Release } from './schema.ts';
import { comparePatch } from './version.ts';

/**
 * The releases the app knows besides the data it was built with. Everything that asks for a patch or a
 * set goes through here, so a published update reaches every screen without a new version of the app.
 * Nothing here talks to the network (updater.ts does).
 */
export type Loader = (r: Release) => Promise<Pack>;

let releases: Release[] = [];
let load: Loader = () => Promise.reject(new Error('No data updates are loaded'));
let rules = new Map<number, SetRules | null>();
let version = 0;
const listeners = new Set<() => void>();

/** Replaces the list as a whole. `ruleSets`: economy rules of the downloaded sets, needed without waiting. */
export function install(list: Release[], loader: Loader, ruleSets: Map<number, SetRules | null> = new Map()): void {
  releases = [...list].sort((a, b) => comparePatch(b.patch, a.patch) || b.revision - a.revision);
  load = loader;
  rules = ruleSets;
  version++;
  listeners.forEach((l) => l());
}
export const reset = (): void => install([], () => Promise.reject(new Error('No data updates are loaded')));
export const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => void listeners.delete(l); };
export const dataVersion = (): number => version;

/** Every release of a line, newest patch first. */
export const releasesOf = (line: string): Release[] => releases.filter((r) => r.line === line);
export const currentRelease = (line: string): Release | null => releasesOf(line)[0] ?? null;
/** The release of exactly this patch, never a near one. */
export const releaseFor = (line: string, patch: string): Release | null => releasesOf(line).find((r) => r.patch === patch) ?? null;
export const releasedSets = (): number[] => [...new Set(releases.flatMap((r) => (r.tftSet === null ? [] : [r.tftSet])))];
/** The set that is played now, when an update says so. */
export const liveSet = (): number | null => releases.filter((r) => r.tftSet !== null && r.live && currentRelease(r.line) === r).reduce<number | null>((m, r) => Math.max(m ?? 0, r.tftSet!), null);
/** undefined = no update for this set, null = the update says that nobody has written the rules down yet. */
export const releasedRules = (set: number): SetRules | null | undefined => rules.get(set);
export const loadRelease = (r: Release): Promise<Pack> => load(r);
