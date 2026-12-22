import * as z from 'zod';
import { AnalysisConfidence, CoachingInsight, GameId, PlayerProfile, TrainingObjective } from '../core/index.ts';

const id = z.string().min(1).max(200);
const epochMs = z.number().int().positive();

export const LAST_N = [5, 10, 20, 50, 100] as const;
export const WINDOW_KINDS = ['last_5', 'last_10', 'last_20', 'last_50', 'last_100', 'current_patch', 'previous_patch', 'current_tft_set', 'current_season'] as const;
export type WindowKind = (typeof WINDOW_KINDS)[number];

/** What the user says about a conclusion. It wins over the analysis until the user takes it back. */
export const Correction = z.strictObject({
  topic: id,
  game: GameId,
  action: z.enum(['reject', 'confirm', 'override']),
  /** The user's own version; required for "override". */
  text: z.string().trim().min(1).max(500).nullable(),
  at: epochMs,
}).refine((c) => c.action !== 'override' || c.text !== null, 'an override needs text');
export type Correction = z.infer<typeof Correction>;

export const Feedback = z.strictObject({
  id, resultId: id, topic: id.nullable(), rating: z.enum(['helpful', 'not_helpful']), note: z.string().trim().max(500).nullable(), at: epochMs,
});
export type Feedback = z.infer<typeof Feedback>;

export const Recommendation = z.strictObject({
  id, game: GameId, topic: id.nullable(), text: z.string().trim().min(1).max(1000), confidence: AnalysisConfidence, givenAt: epochMs,
});
export type Recommendation = z.infer<typeof Recommendation>;

/** Averages kept over time, so improvement stays visible after old matches are dropped. */
export const ProgressSnapshot = z.strictObject({
  game: GameId, playerId: id, at: epochMs, matches: z.number().int().positive(), metrics: z.record(z.string(), z.number()),
});
export type ProgressSnapshot = z.infer<typeof ProgressSnapshot>;

export const MemoryRecord = z.strictObject({
  profile: PlayerProfile,
  corrections: z.array(Correction).max(200),
  feedback: z.array(Feedback).max(300),
  recommendations: z.array(Recommendation).max(200),
  objectives: z.array(TrainingObjective).max(100),
  snapshots: z.array(ProgressSnapshot).max(200),
});
export type MemoryRecord = z.infer<typeof MemoryRecord>;

/** A counted fact: "in these N matches the average was X". No judgement. */
export interface Observation {
  metric: string;
  value: number;
  sampleSize: number;
}

/** An inferred statement. Always recomputed from the matches that exist now, never stored. */
export interface Conclusion {
  insight: z.infer<typeof CoachingInsight>;
  /** "supported" from 30 matches with a sound reference; everything else is tentative. */
  status: 'tentative' | 'supported';
  userAction: 'confirm' | 'override' | null;
  /** The user's own version, shown instead of the explanation. */
  userText: string | null;
}
