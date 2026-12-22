import * as z from 'zod';
import { GameId } from '../core/index.ts';

/**
 * What the local vision module (/vision) answers. Unknown values are null. Objects drop fields they do
 * not know: the module may say more, and it also says the file path, which the app does not keep.
 */
const share = z.number().min(0).max(1);
export const Region = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
export type Region = z.infer<typeof Region>;

export const Reading = z.object({
  raw: z.string().nullable(), value: z.unknown(), confidence: share, t: z.number().min(0),
  region: Region.nullable(), method: z.string(), status: z.enum(['ok', 'empty', 'rejected', 'inconsistent']),
});
export type Reading = z.infer<typeof Reading>;

export const Unit = z.object({
  side: z.enum(['own', 'opponent']), row: z.number().int().nullable(), col: z.number().int().nullable(),
  champion: z.string().nullable(), stars: z.number().int().nullable(), items: z.array(z.string().nullable()),
  health_share: z.number().nullable(), position_confidence: share, region: Region,
});
export type Unit = z.infer<typeof Unit>;

export const BoardState = z.object({
  timestamp_seconds: z.number(), phase: z.enum(['planning', 'combat', 'unknown']),
  stage: z.string().nullable(), gold: z.number().nullable(), health: z.number().nullable(), level: z.number().nullable(),
  units: z.array(Unit), opponent_units: z.array(Unit), bench: z.array(Unit), issues: z.array(z.string()), confidence: share,
});
export type BoardState = z.infer<typeof BoardState>;

export const VisionEvent = z.object({
  kind: z.string(), t: z.number().min(0), t_end: z.number().nullable(), game_clock: z.number().nullable(), stage: z.string().nullable(),
  before: z.unknown(), after: z.unknown(), confidence: share, evidence: z.array(z.string()),
});
export type VisionEvent = z.infer<typeof VisionEvent>;

export const VideoInfo = z.object({ container: z.string(), codec: z.string().nullable(), width: z.number(), height: z.number(), fps: z.number().nullable(), duration: z.number().nullable(), recorded_at: z.string().nullable() });
export type VideoInfo = z.infer<typeof VideoInfo>;

export const Calibration = z.looseObject({ status: z.enum(['ok', 'partial', 'failed', 'manual']), confidence: share, anchors_found: z.array(z.string()) });
export const VisionReport = z.object({
  schema_version: z.literal(1), source: z.literal('completed_recording'), game: GameId, module_version: z.string(), video: VideoInfo, calibration: Calibration,
  game_index: z.number().int().min(0), games_found: z.number().int().min(1), range: z.tuple([z.number(), z.number()]), samples: z.number(),
  series: z.record(z.string(), z.array(Reading)), boards: z.array(BoardState), events: z.array(VisionEvent),
  fields: z.record(z.string(), z.looseObject({})), warnings: z.array(z.string()),
});
export type VisionReport = z.infer<typeof VisionReport>;

export type Coverage = 'real' | 'synthetic' | 'experimental' | 'not_implemented';
/** What a detector was tested on. Anything the module does not mention counts as not checked. */
export const coverage = (r: VisionReport, detector: string): Coverage => {
  const c = r.fields._coverage?.[detector];
  return c === 'real' || c === 'synthetic' || c === 'experimental' ? c : 'not_implemented';
};
export const championOf = (r: VisionReport): string | null => {
  const c = r.fields._lol?.champion;
  return typeof c === 'string' ? c : null;
};

/** The checked readings of a field, oldest first. */
export const good = (r: VisionReport, field: string): Reading[] => (r.series[field] ?? []).filter((x) => x.status === 'ok' && x.value !== null && x.value !== undefined);
/** The newest checked reading at a moment, not older than `within` seconds. */
export function at(r: VisionReport, field: string, t: number, within = 8): Reading | null {
  let best: Reading | null = null;
  for (const x of good(r, field)) { if (x.t > t) break; best = x; }
  // Equal readings are kept as first and last, so a value inside such a stretch still holds.
  const next = good(r, field).find((x) => x.t > t);
  if (!best) return null;
  return t - best.t <= within || (next !== undefined && JSON.stringify(next.value) === JSON.stringify(best.value)) ? best : null;
}
