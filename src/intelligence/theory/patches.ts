import type { PatchData } from './types.ts';

/** Patches shipped with the app, newest first. Each file is loaded only when it is used. */
const LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  '16.24': () => import('./patches/16.24.json'),
  '16.23': () => import('./patches/16.23.json'),
};
export const PATCHES = Object.keys(LOADERS);
export const LATEST_PATCH = PATCHES[0]!;
const loaded = new Map<string, Promise<PatchData>>();
export function loadPatch(patch: string = LATEST_PATCH): Promise<PatchData> {
  const load = LOADERS[patch];
  if (!load) return Promise.reject(new Error(`Patch ${patch} is not in this version of the app`));
  let p = loaded.get(patch);
  if (!p) { p = load().then((m) => m.default as PatchData); p.catch(() => loaded.delete(patch)); loaded.set(patch, p); }
  return p;
}
/** "16.24.812.1" or "16.24.1" -> "16.24". */
export const shortPatch = (version: string | null | undefined) => /^(\d+\.\d+)/.exec(version ?? '')?.[1] ?? null;
