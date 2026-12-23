import { loadRelease, releaseFor, releasesOf } from '../gamedata/registry.ts';
import { comparePatch } from '../gamedata/version.ts';
import { setReview } from './coverage.ts';
import type { PatchData } from './types.ts';

/** Patches shipped with the app, newest first. Each file is loaded only when it is used. */
const LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  '16.24': () => import('./patches/16.24.json'),
  '16.23': () => import('./patches/16.23.json'),
};
export const PATCHES = Object.keys(LOADERS);
export const LATEST_PATCH = PATCHES[0]!;
/** Shipped patches and the published updates, newest first. */
export const patches = (): string[] => [...new Set([...releasesOf('lol').map((r) => r.patch), ...PATCHES])].sort((a, b) => comparePatch(b, a));
export const latestPatch = (): string => patches()[0]!;
/** Which exact data a patch means right now: a published release, or the file in the app. */
export const releaseOfPatch = (patch: string): string | null => releaseFor('lol', patch)?.sha256 ?? (PATCHES.includes(patch) ? 'app' : null);

/** What was corrected in the data of this patch after it was first published. */
export const correctionsOf = (patch: string): string[] => releaseFor('lol', patch)?.corrected ?? [];

const loaded = new Map<string, Promise<PatchData>>();
export function loadPatch(patch: string = latestPatch()): Promise<PatchData> {
  const r = releaseFor('lol', patch), bundled = LOADERS[patch];
  if (!r && !bundled) return Promise.reject(new Error(`Patch ${patch} is not available`));
  // The review of a release can change without its data, so it is part of the key.
  const key = r ? `${r.sha256}|${JSON.stringify([r.approved, r.disabled])}` : patch;
  let p = loaded.get(key);
  if (!p) {
    p = r
      ? loadRelease(r).then((pack) => {
          if (pack.kind !== 'lol') throw new Error('Not a League of Legends release');
          return setReview({ ...pack.theory }, r);
        })
      : bundled!().then((m) => m.default as PatchData);
    p.catch(() => loaded.delete(key));
    loaded.set(key, p);
  }
  return p;
}
/** "16.24.812.1" or "16.24.1" -> "16.24". */
export const shortPatch = (version: string | null | undefined) => /^(\d+\.\d+)/.exec(version ?? '')?.[1] ?? null;
