/** Milliseconds from the moment the player finished asking (key released, or Enter). null = that step did not happen. */
export interface TurnTimes {
  /** Recognition of the recording, including the upload. */
  stt: number | null;
  /** Finding the facts for the answer: its own length, not counted from the start. */
  context: number | null;
  firstText: number | null; firstAudio: number | null;
  /** The whole answer is on the screen. */
  total: number | null;
}
export const noTimes = (): TurnTimes => ({ stt: null, context: null, firstText: null, firstAudio: null, total: null });
export const KEEP_TURNS = 50;
export interface Spread { count: number; median: number; p90: number }
const at = (s: number[], q: number): number => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
/** Median and the value 9 of 10 turns stay under. null when nothing was measured. */
export function spread(turns: TurnTimes[], key: keyof TurnTimes): Spread | null {
  const s = turns.map((t) => t[key]).filter((x): x is number => x !== null).sort((a, b) => a - b);
  return s.length ? { count: s.length, median: at(s, 0.5), p90: at(s, 0.9) } : null;
}
