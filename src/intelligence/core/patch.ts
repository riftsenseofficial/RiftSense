import type { GamePatch } from './schema.ts';

/**
 * "16.24.1", "16.24.735.1234" and "Version 16.24.735.1234 (Dec 9 2026/...)" -> "16.24".
 * Data Dragon and match versions use the same major.minor, so they compare directly.
 */
export function parsePatch(raw: string | null | undefined, tftSet: number | null = null): GamePatch {
  const text = raw?.trim() || null;
  // TFT version strings carry the patch in <Releases/16.24> on some patches.
  const m = text ? (/Releases\/(\d+)\.(\d+)/.exec(text) ?? /(\d+)\.(\d+)/.exec(text)) : null;
  return { patch: m ? `${Number(m[1])}.${Number(m[2])}` : null, raw: text?.slice(0, 120) ?? null, tftSet };
}

/** Current and previous patch from Data Dragon's versions.json (newest first). */
export function patchesFromVersions(versions: string[]): { current: string | null; previous: string | null } {
  const seen: string[] = [];
  for (const v of versions) {
    if (!/^\d+\.\d+\.\d+$/.test(v)) continue;
    const p = parsePatch(v).patch!;
    if (!seen.includes(p)) seen.push(p);
    if (seen.length === 2) break;
  }
  return { current: seen[0] ?? null, previous: seen[1] ?? null };
}
