import { good, type VisionReport } from './schema.ts';

/** Where a moment of the match is in the recording. Null when the module did not read a clock or round close enough. */
export function seekOf(r: VisionReport, m: { tMs: number | null; round: string | null }): { from: number; at: number; to: number } | null {
  const [first, last] = r.range, inside = (t: number) => Math.min(last, Math.max(first, t));
  if (m.tMs !== null) {
    const want = m.tMs / 1000;
    const near = good(r, 'clock').flatMap((x) => (typeof x.value === 'number' ? [{ t: x.t, gap: want - x.value }] : [])).sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap))[0];
    // The match clock runs with the video, but a cut in the recording would break a longer jump.
    if (!near || Math.abs(near.gap) > 60) return null;
    const at = near.t + near.gap;
    return at < first || at > last ? null : { from: inside(at - 15), at, to: inside(at + 10) };
  }
  const round = good(r, 'stage').filter((x) => x.value === m.round);
  return m.round === null || !round.length ? null : { from: round[0]!.t, at: round[0]!.t, to: inside(round[round.length - 1]!.t + 5) };
}
