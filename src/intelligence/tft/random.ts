/** Seeded random numbers (mulberry32): the same seed gives the same simulation. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Interval { low: number; high: number }
const Z = 1.959964;
/** 95% Wilson interval of a share: honest for small samples too. */
export function wilson(hits: number, n: number): Interval {
  if (!n) return { low: 0, high: 1 };
  const p = hits / n, z2 = Z * Z, mid = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}
/** Mean with its 95% interval. */
export function meanOf(xs: number[]): { mean: number } & Interval {
  const n = xs.length;
  if (!n) return { mean: 0, low: 0, high: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : 0;
  const half = (Z * sd) / Math.sqrt(n);
  return { mean, low: mean - half, high: mean + half };
}
