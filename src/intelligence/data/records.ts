import * as z from 'zod';
import { GameId } from '../core/index.ts';

const id = z.string().min(1).max(200);
const epochMs = z.number().int().positive().max(8_640_000_000_000_000);

/** A recording of a FINISHED game the user chose to add. Only facts about the file: the video stays where it is. */
export const Recording = z.strictObject({
  id,
  game: GameId,
  playerId: id.nullable(),
  matchId: id.nullable(),
  fileName: z.string().trim().min(1).max(260),
  sizeBytes: z.number().int().positive(),
  durationSec: z.number().positive().nullable(),
  addedAt: epochMs,
  /** The user confirmed the game was over; live capture is not accepted. */
  completedGame: z.literal(true),
});
export type Recording = z.infer<typeof Recording>;

/** Training data typed in by a person. Riot data does not belong here without Riot's written consent. */
export const TrainingExample = z.strictObject({
  id,
  game: GameId,
  situation: z.string().trim().min(10).max(4000),
  answer: z.string().trim().min(10).max(4000),
  origin: z.enum(['written_by_user', 'reviewed_by_user']),
  patch: z.string().regex(/^\d+\.\d+$/).nullable(),
  containsRiotApiData: z.literal(false),
  createdAt: epochMs,
});
export type TrainingExample = z.infer<typeof TrainingExample>;
