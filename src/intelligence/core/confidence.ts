import type { AnalysisConfidence } from './schema.ts';

/** Below this many matches nothing is concluded, only observed. */
export const MIN_CONCLUSION_MATCHES = 10;
const HIGH_FROM = 30;
const LEVELS = ['insufficient', 'low', 'medium', 'high'] as const;

/**
 * Confidence from sample size, lowered by an optional cap (e.g. a reference that is only an
 * approximation can never give "high"). Levels, not a probability: we have nothing to calibrate one.
 */
export function confidenceFor(sampleSize: number, cap?: { level: 'low' | 'medium'; reason: string }): AnalysisConfidence {
  const base: AnalysisConfidence['level'] =
    sampleSize < 5 ? 'insufficient' : sampleSize < MIN_CONCLUSION_MATCHES ? 'low' : sampleSize < HIGH_FROM ? 'medium' : 'high';
  const reasons = [`${sampleSize} ${sampleSize === 1 ? 'match' : 'matches'}`];
  if (!cap) return { level: base, sampleSize, reasons };
  reasons.push(cap.reason);
  return { level: LEVELS[Math.min(LEVELS.indexOf(base), LEVELS.indexOf(cap.level))]!, sampleSize, reasons };
}

export const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

const variance = (xs: number[]): number => {
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
};

/** Standard error of the mean (0 for fewer than two values: callers check the sample size first). */
export const standardError = (xs: number[]): number => (xs.length < 2 ? 0 : Math.sqrt(variance(xs) / xs.length));

/** Difference of two means (b - a), and whether it is larger than two standard errors. */
export function compareMeans(a: number[], b: number[]): { diff: number; clear: boolean } {
  const diff = mean(b) - mean(a);
  const se = Math.hypot(standardError(a), standardError(b));
  return { diff, clear: diff !== 0 && Math.abs(diff) > 2 * se };
}
