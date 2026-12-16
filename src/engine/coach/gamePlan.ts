import { correctedEdges, type CorrectedEdge, type ItemEdge } from '../itemScore.ts';
import { ANSWERS, isBoots, needsOf, type Catalog, type EnemyIn, type MeIn, type Need, NEED_LABEL } from './itemCoach.ts';

/**
 * v2.9.0 Game plan, decided ONCE before the match (champion select build + the 10 champions of the
 * loading screen), then followed by the live coach:
 *  - core items in buy order (the build chosen in Live Draft: meta core, re-scored vs this draft);
 *  - bias-corrected win-rate edges of this champion's items;
 *  - the contingencies: which item comes in if a need of THIS draft grows during the match
 *    (e.g. "if Soraka / Aatrox heal -> Mortal Reminder"), straight from the same curated answers the
 *    live coach uses, so the voice never says something the plan did not contain.
 * Rune page and skill order come from the same build / champion guide and are only echoed here.
 */

export interface Contingency {
  need: Need;
  itemId: number;
  name: string;
  /** Enemies of this draft that can create the need. */
  who: string[];
  /** Draft-only weight (0..1): how likely it matters with these 5 champions. */
  w: number;
}

export interface GamePlan {
  key: string;
  core: number[];
  edges: Record<number, CorrectedEdge>;
  /** Shared "finished an item" win-rate lift that was removed (pp / 100). */
  lift: number;
  contingencies: Contingency[];
  skillOrder: string | null;
  keystone: string | null;
  /** v2.9.1: 'draft' = your Live Draft build, 'meta' = the champion's meta build, 'none' = no core. */
  source: 'draft' | 'meta' | 'none';
}

export interface PlanInput {
  key: string;
  core: number[];
  edges: Record<number, ItemEdge>;
  me: Pick<MeIn, 'cls' | 'marksman' | 'bruiser' | 'style'>;
  /** Enemy champions with profiles (no items yet: loading screen). */
  enemies: Pick<EnemyIn, 'champion' | 'profile'>[];
  catalog: Catalog;
  skillOrder?: string | null;
  keystone?: string | null;
  source?: GamePlan['source'];
}

export function isLegendary(c: Catalog, id: number): boolean {
  const it = c.item(id);
  return Boolean(it) && !isBoots(c, id) && (it?.gold ?? 0) >= 2000;
}

export function buildGamePlan(p: PlanInput): GamePlan {
  const c = p.catalog;
  const { edges, lift } = correctedEdges(p.edges, (id) => isLegendary(c, id));
  // Draft-only needs: every enemy counts the same (no gold / KDA yet), no items bought.
  const enemies: EnemyIn[] = p.enemies.map((e) => ({ ...e, items: [], kills: 0, deaths: 0, assists: 0 }));
  const share = enemies.length ? 100 / enemies.length : 0;
  const threats = enemies.map((e) => ({ championName: e.champion, threat: share, goldShare: share, gold: 0, kda: '0/0/0' }));
  const needs = needsOf({ me: { ...p.me, gold: 0, items: [] }, enemies, catalog: c }, threats);
  const contingencies: Contingency[] = [];
  for (const n of ['antiHeal', 'armorPen', 'magicPen', 'antiShield', 'mr', 'armor'] as Need[]) {
    const r = needs[n];
    if (r.w <= 0 || !r.who.length) continue;
    const name = (ANSWERS[n][p.me.cls] ?? []).find((x) => {
      const id = c.idByName(x);
      return id !== null && !p.core.includes(id);
    });
    const id = name ? c.idByName(name) : null;
    if (id === null || !name) continue;
    contingencies.push({ need: n, itemId: id, name: c.item(id)?.name ?? name, who: r.who.slice(0, 2), w: r.w });
  }
  contingencies.sort((a, b) => b.w - a.w || a.itemId - b.itemId);
  return { key: p.key, core: p.core.filter((id) => c.item(id)), edges, lift, contingencies: contingencies.slice(0, 3), skillOrder: p.skillOrder ?? null, keystone: p.keystone ?? null, source: p.source ?? (p.core.length ? 'draft' : 'none') };
}

/** One short spoken line with the plan (said once, after the match clock starts). */
export function planPhrase(plan: GamePlan, c: Catalog, lang: 'en' | 'sr'): string | null {
  const items = plan.core.filter((id) => !isBoots(c, id)).slice(0, 3).map((id) => c.item(id)?.name ?? '').filter(Boolean);
  if (!items.length) return null;
  const k = plan.contingencies[0];
  if (lang === 'sr') {
    const head = `Plan: ${items.join(', pa ')}.`;
    const ifs = k ? ` Ako ${k.who.join(' i ')} ${SR_IF[k.need]}, ${k.name}.` : '';
    return head + ifs;
  }
  const head = `Plan: ${items.join(', then ')}.`;
  const ifs = k ? ` If ${k.who.join(' and ')} ${EN_IF[k.need]}, ${k.name}.` : '';
  return head + ifs;
}

const SR_IF: Record<Need, string> = {
  antiHeal: 'počnu mnogo da se leče',
  armorPen: 'skupe oklop',
  magicPen: 'skupe magijski otpor',
  armor: 'nose fizičku štetu',
  mr: 'nose magijsku štetu',
  antiShield: 'dižu jake štitove',
  antiCrit: 'grade kritične udarce',
  tenacity: 'imaju mnogo kontrole',
};
const EN_IF: Record<Need, string> = {
  antiHeal: 'start healing a lot',
  armorPen: 'stack armor',
  magicPen: 'stack magic resist',
  armor: 'carry with physical damage',
  mr: 'carry with magic damage',
  antiShield: 'shield a lot',
  antiCrit: 'build crit',
  tenacity: 'have a lot of crowd control',
};

export const contingencyLabel = (k: Contingency) => `${NEED_LABEL[k.need]}: ${k.name} (${k.who.join(', ')})`;
