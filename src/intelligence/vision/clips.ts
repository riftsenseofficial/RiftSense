import * as z from 'zod';
import type { VisionEvent, VisionReport } from './schema.ts';

/** Seconds shown around an event. The same defaults as the module (vision/riftsense_vision/clips.py; a test compares them). */
export const Window = z.strictObject({ before: z.number().min(0).max(120), after: z.number().min(0).max(120) });
export type Window = z.infer<typeof Window>;
export const WINDOWS: Record<string, Window> = {
  death: { before: 15, after: 10 },
  kill: { before: 10, after: 5 },
  objective: { before: 20, after: 10 },
  fight: { before: 10, after: 8 },
  health_drop: { before: 8, after: 5 },
  combat: { before: 3, after: 3 },
  health_loss: { before: 20, after: 3 },
  augments_offered: { before: 2, after: 25 },
  elimination: { before: 30, after: 5 },
};
export const CLIP_KINDS = {
  lol: ['death', 'kill', 'fight', 'health_drop'],
  tft: ['combat', 'health_loss', 'augments_offered', 'elimination'],
} as const;

export interface Clip { id: string; kind: string; start: number; end: number; events: VisionEvent[]; confidence: number }

/** Windows around events. Those of one kind that overlap become one clip, but whole TFT fights stay apart. */
export function planClips(r: VisionReport, own: Record<string, Window> = {}): Clip[] {
  const out: Clip[] = [], end = r.video.duration ?? Infinity;
  for (const e of [...r.events].sort((a, b) => a.t - b.t)) {
    const w = own[e.kind] ?? WINDOWS[e.kind];
    if (!w) continue;
    const a = Math.max(0, e.t - w.before), b = Math.min(end, (e.t_end ?? e.t) + w.after);
    if (b <= a) continue;
    const same = e.kind === 'combat' ? undefined : out.filter((c) => c.kind === e.kind && a <= c.end && b - c.start <= 60).pop();
    if (same) { same.end = Math.max(same.end, b); same.events.push(e); same.confidence = Math.min(same.confidence, e.confidence); }
    else out.push({ id: `${e.kind}-${e.t}`, kind: e.kind, start: a, end: b, events: [e], confidence: e.confidence });
  }
  return out.sort((a, b) => a.start - b.start);
}
