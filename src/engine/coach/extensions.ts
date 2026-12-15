import type { EnemyIn, MeIn, Need, NeedReport } from './itemCoach.ts';
import type { Survival } from './survival.ts';

/**
 * Phase 3 extension point (NOT implemented in v2.9.0, nothing is registered).
 *
 * Planned later:
 *  - learning from the player's past matches (e.g. "you die to AP burst in 70 % of your games"),
 *    as a small, bounded score adjustment on top of the measured parts;
 *  - Gemini rewording of a line the rules already decided (never deciding the item itself).
 *
 * The contract keeps the coach honest: an extension can only nudge candidates that the rules
 * already produced (plan items or answers to a real need), by at most MAX_EXTENSION_PP, and must
 * say why in plain words (shown in the item's `math`). Rewording may change words, never the item,
 * the numbers or the names; when it fails or is slow, the rule text is used.
 */

export const MAX_EXTENSION_PP = 1.5;

export interface ExtensionContext {
  me: MeIn;
  enemies: EnemyIn[];
  needs: Record<Need, NeedReport>;
  survival: Survival | null;
  /** Item ids the rules produced: the only ones an extension may adjust. */
  candidates: number[];
}

export interface ScoreAdjustment {
  itemId: number;
  /** Win-rate percentage points, clamped to +-MAX_EXTENSION_PP. */
  pp: number;
  /** Shown to the player, e.g. "your last 20 games: +2 pp with it". */
  why: string;
}

export interface CoachExtension {
  id: string;
  adjust?(ctx: ExtensionContext): ScoreAdjustment[];
  /** Rewording of a finished line; must keep item names and numbers. null = keep the rule text. */
  rephrase?(line: string, lang: 'en' | 'sr'): Promise<string | null>;
}

const registry: CoachExtension[] = [];

/** For Phase 3. Nothing calls this in v2.9.0. */
export function registerCoachExtension(ext: CoachExtension): void {
  if (!registry.some((e) => e.id === ext.id)) registry.push(ext);
}

export const coachExtensions = (): CoachExtension[] => [...registry];

/** Sums the adjustments per item, only for rule candidates, clamped; a throwing extension is ignored. */
export function applyExtensions(exts: CoachExtension[], ctx: ExtensionContext): Map<number, { pp: number; why: string }> {
  const out = new Map<number, { pp: number; why: string }>();
  const allowed = new Set(ctx.candidates);
  for (const e of exts) {
    let adj: ScoreAdjustment[] = [];
    try {
      adj = e.adjust?.(ctx) ?? [];
    } catch {
      continue;
    }
    for (const a of adj) {
      if (!allowed.has(a.itemId) || !Number.isFinite(a.pp) || !a.why) continue;
      const prev = out.get(a.itemId);
      const pp = Math.max(-MAX_EXTENSION_PP, Math.min(MAX_EXTENSION_PP, (prev?.pp ?? 0) + a.pp));
      out.set(a.itemId, { pp: Math.round(pp * 100) / 100, why: prev ? `${prev.why}; ${a.why}` : a.why });
    }
  }
  return out;
}
