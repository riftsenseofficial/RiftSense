import { baseline } from '../../engine/postMatchEngine.ts';
import type { BenchmarkProvider } from '../memory/analysis.ts';

const FIELD = { cs_per_min: 'csPerMin', gold_per_min: 'goldPerMin', vision_per_min: 'visionPerMin' } as const;

/** Any other text ("Unranked", "") would silently get a default rank from `baseline`. */
const TIERS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger'];

/**
 * The app's existing rank averages (src/engine/postMatchEngine.ts). They are community-style
 * estimates, so they are marked approximate. Without a known rank there is no comparison.
 */
export const rankBenchmark = (tier: string | null): BenchmarkProvider => (metricId, game, role) => {
  const field = FIELD[metricId as keyof typeof FIELD];
  if (!tier || !TIERS.includes(tier.toLowerCase()) || game !== 'lol' || !role || !field) return null;
  return { value: baseline(tier, role)[field], origin: `approximate ${tier} average for ${role}`, approximate: true };
};
