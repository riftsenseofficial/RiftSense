/** What the player's package includes, as the server says it (GET /api/v1/entitlements, backend app/entitlements.py). */
type Tier = 'free' | 'basic' | 'standard' | 'premium';

export interface FeatureRight { allowed: boolean; required: Tier | null; limit: number | null; used: number | null }
export interface Entitlements { tier: Tier; source: 'subscription' | 'flag' | 'founder' | 'none'; expired: boolean; features: Record<string, FeatureRight>; resets_at: string }
/** Features that run on this computer, so only the app can ask about them. The rest is refused by the server itself. */
export type AppFeature = 'video_analysis' | 'replay_review' | 'training_plans';

export type Right = { state: 'yes' } | { state: 'no'; required: Tier | null };

/** Only a clear "no" from the server locks something: without an answer (server asleep, older server) the player keeps what is on this computer. */
export function rightTo(feature: AppFeature, answer: Entitlements | null, isAdmin = false): Right {
  const f = answer?.features?.[feature];
  return isAdmin || !f || f.allowed ? { state: 'yes' } : { state: 'no', required: f.required };
}

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
/** The answer if it has the expected shape, else null. */
export function readEntitlements(v: unknown): Entitlements | null {
  if (!object(v) || typeof v.tier !== 'string' || !object(v.features)) return null;
  return Object.values(v.features).every((f) => object(f) && typeof f.allowed === 'boolean') ? (v as unknown as Entitlements) : null;
}
