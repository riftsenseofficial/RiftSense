/** Kept apart from schema.ts, so the overlay does not load the whole validator. */
export const comparePatch = (a: string, b: string): number => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x![0]! - y![0]! || x![1]! - y![1]!;
};
