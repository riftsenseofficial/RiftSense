import { COMPS } from '../data/tftComps';
import { ITEM_BY_ID, type Component } from '../data/tftItems';
import type { ComponentFit, EconomyAdvice, Playstyle, PivotSuggestion, Tier, TftComp } from './tftTypes';

export const TIER_RANK: Record<Tier, number> = { S: 0, A: 1, B: 2 };

/** All completed items a comp wants (every unit's BiS list, duplicates kept). */
export const compBisItems = (c: TftComp): string[] => c.units.flatMap((u) => u.items);

// ---------------------------------------------------------------- component -> item matching

/**
 * Largest set of wanted items you can craft from the given components.
 * Each item uses two components; every component is used at most once. Tiny search
 * (<= ~12 wanted items, <= 10 components), so brute force is instant.
 */
export function maxCraftable(wanted: string[], components: Component[]): string[] {
  const pool = new Map<Component, number>();
  components.forEach((c) => pool.set(c, (pool.get(c) ?? 0) + 1));

  let best: string[] = [];
  const go = (i: number, picked: string[]) => {
    if (picked.length > best.length) best = [...picked];
    if (i >= wanted.length || best.length === wanted.length) return;
    // Upper bound: can't beat best even by taking everything left.
    if (picked.length + (wanted.length - i) <= best.length) return;

    const item = ITEM_BY_ID[wanted[i]];
    if (item) {
      const [a, b] = item.components;
      const need = new Map<Component, number>();
      need.set(a, (need.get(a) ?? 0) + 1);
      need.set(b, (need.get(b) ?? 0) + 1);
      if ([...need].every(([c, n]) => (pool.get(c) ?? 0) >= n)) {
        need.forEach((n, c) => pool.set(c, (pool.get(c) ?? 0) - n));
        go(i + 1, [...picked, wanted[i]]);
        need.forEach((n, c) => pool.set(c, (pool.get(c) ?? 0) + n));
      }
    }
    go(i + 1, picked); // skip this item
  };
  go(0, []);
  return best;
}

const itemName = (id: string) => ITEM_BY_ID[id]?.name ?? id;

/**
 * "What can I build?": rank comps by how many of their BiS items you can craft right now.
 * With nothing selected the list is just the default meta order (tier, then average placement).
 */
export function filterCompsByComponents(selected: Component[], comps: TftComp[] = COMPS): ComponentFit[] {
  return comps
    .map((comp) => {
      const bis = compBisItems(comp);
      const made = selected.length >= 2 ? maxCraftable(bis, selected) : [];
      return {
        comp,
        craftable: made.map(itemName),
        totalBis: bis.length,
        score: bis.length ? Math.round((made.length / bis.length) * 100) : 0,
      };
    })
    .sort((a, b) => b.score - a.score || TIER_RANK[a.comp.tier] - TIER_RANK[b.comp.tier] || a.comp.avgPlace - b.comp.avgPlace);
}

// ---------------------------------------------------------------- auto-pivot

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const TIER_BONUS: Record<Tier, number> = { S: 3, A: 1.5, B: 0 };

export interface PivotOptions {
  comps?: TftComp[];
  limit?: number;
}

/**
 * Compare your board + bench and item components to every meta comp and return the top natural
 * pivots with a "% Fit". Units count by cost (+ a bonus for the carry); items count only when
 * you hold at least 2 components. Heuristic, not a win-rate prediction.
 */
export function suggestPivot(ownedUnitIds: string[], ownedComponents: Component[], opts: PivotOptions = {}): PivotSuggestion[] {
  const { comps = COMPS, limit = 3 } = opts;
  const owned = new Set(ownedUnitIds.map(norm));

  return comps
    .map((comp) => {
      const w = (u: TftComp['units'][number]) => u.cost + (u.carry ? 3 : 0);
      const total = comp.units.reduce((s, u) => s + w(u), 0);
      const have = comp.units.filter((u) => owned.has(norm(u.id)));
      const unitFit = total ? have.reduce((s, u) => s + w(u), 0) / total : 0;

      const bis = compBisItems(comp);
      const made = ownedComponents.length >= 2 ? maxCraftable(bis, ownedComponents) : [];
      const itemFit = bis.length ? made.length / bis.length : 0;

      const base = ownedComponents.length >= 2 ? 0.7 * unitFit + 0.3 * itemFit : unitFit;
      const fit = Math.round(Math.min(99, base * 100 + TIER_BONUS[comp.tier]));

      const missing = comp.units.filter((u) => !owned.has(norm(u.id))).sort((a, b) => w(b) - w(a));
      const carry = comp.units.find((u) => u.carry);
      const parts: string[] = [`${have.length}/${comp.units.length} units`];
      if (carry && !owned.has(norm(carry.id))) parts.push(`missing carry ${carry.name}`);
      else if (carry) parts.push(`${carry.name} ready`);
      if (made.length) parts.push(`can craft ${made.slice(0, 2).map(itemName).join(' + ')}`);

      return {
        comp,
        fit,
        haveUnits: have.map((u) => u.name),
        missingUnits: missing.map((u) => u.name),
        craftable: made.map(itemName),
        reason: parts.join(' · '),
      };
    })
    .sort((a, b) => b.fit - a.fit || a.comp.avgPlace - b.comp.avgPlace)
    .slice(0, limit);
}

// ---------------------------------------------------------------- economy

interface LevelStep { at: number; level: number } // at = stage*10 + round

const SCHEDULES: Record<Playstyle, LevelStep[]> = {
  'Fast 8': [{ at: 21, level: 4 }, { at: 25, level: 5 }, { at: 32, level: 6 }, { at: 41, level: 7 }, { at: 42, level: 8 }, { at: 52, level: 9 }],
  'Fast 9': [{ at: 21, level: 4 }, { at: 25, level: 5 }, { at: 32, level: 6 }, { at: 41, level: 7 }, { at: 45, level: 8 }, { at: 51, level: 9 }],
  Standard: [{ at: 21, level: 4 }, { at: 25, level: 5 }, { at: 32, level: 6 }, { at: 41, level: 7 }, { at: 45, level: 8 }, { at: 52, level: 9 }],
  'Slow Roll Lvl 6': [{ at: 21, level: 4 }, { at: 25, level: 5 }, { at: 32, level: 6 }, { at: 52, level: 7 }],
  'Slow Roll Lvl 5': [{ at: 21, level: 4 }, { at: 25, level: 5 }, { at: 52, level: 6 }],
  'Hyper Roll': [{ at: 21, level: 4 }, { at: 31, level: 5 }, { at: 52, level: 6 }],
};

export const targetLevelAt = (playstyle: Playstyle, stage: number, round: number): number => {
  const now = stage * 10 + round;
  return SCHEDULES[playstyle].reduce((lvl, s) => (s.at <= now ? s.level : lvl), 3);
};

const interest = (gold: number) => Math.min(50, Math.floor(Math.max(0, gold) / 10) * 10);

export interface EconomyOptions {
  playstyle?: Playstyle;
  level?: number;
}

/**
 * Contextual leveling / rolling advice for the current moment of the game.
 * `playstyle` (from the tracked comp) shapes the leveling timings; `level` is the player's actual level
 * (optional: when known, "level up" is only suggested if you are below the target).
 */
export function getEconomyAdvice(stage: number, round: number, gold: number, hp: number, opts: EconomyOptions = {}): EconomyAdvice {
  const playstyle = opts.playstyle ?? 'Standard';
  const target = targetLevelAt(playstyle, stage, round);
  const where = `Stage ${stage}-${round}`;
  const mk = (severity: EconomyAdvice['severity'], text: string, detail: string, keepGold: number | null): EconomyAdvice => ({
    severity, headline: `${where} • ${text}`, detail, targetLevel: target, keepGold,
  });

  if (stage <= 1) return mk('info', 'Collect and hold', 'Pick the strongest early units and components; no need to spend yet.', null);

  // Danger first: board strength beats interest when you're about to die.
  if (hp <= 25) {
    return {
      severity: 'critical',
      headline: 'Critical HP • Roll down to 10g to stabilize',
      detail: gold > 10 ? `Spend ${gold - 10}g on rolls and xp. Another loss can put you out of top 4.` : 'Already low on gold: sell weak units and play the strongest board you can.',
      targetLevel: target,
      keepGold: 10,
    };
  }
  if (hp <= 40 && stage >= 3) {
    return mk('warn', 'Low HP • Stop saving, roll to 20g', 'Stabilize now; you can rebuild econ on a win streak.', 20);
  }

  const levelNow = SCHEDULES[playstyle].find((s) => s.at === stage * 10 + round);
  const belowTarget = opts.level !== undefined && opts.level < target;
  if (levelNow || belowTarget) {
    const keep = Math.max(0, interest(gold - 8));
    return mk('good', `Level ${target} now & keep ${keep}g`, 'Buy xp first, then check the shop. Gold shown is a rough interest target; exact xp cost depends on your current xp.', keep);
  }

  const rolls = playstyle.startsWith('Slow Roll') && target >= (playstyle === 'Slow Roll Lvl 5' ? 5 : 6) && stage * 10 + round >= 32;
  if (rolls) {
    return gold > 50
      ? mk('good', `Slow roll • Roll down to 50g`, `Spend ${gold - 50}g above 50g on rolls to find copies of your carry.`, 50)
      : mk('info', 'Slow roll • Hold at 50g', 'Bank interest and only roll gold above 50g.', 50);
  }
  if (playstyle === 'Hyper Roll' && stage * 10 + round >= 31) {
    return mk('good', 'Hyper roll • Roll down on any hit', 'Go to ~30g to find your 1-cost carry, stop when it is 3-star.', 30);
  }

  if (gold >= 50) return mk('good', 'Max interest • Spend gold above 50g', `You are at the interest cap, so extra gold is free to spend (${gold - 50}g spare).`, 50);
  const next = Math.min(50, (Math.floor(gold / 10) + 1) * 10);
  return mk('info', `Econ • Build to ${next}g`, `Each 10g earns +1 interest (max at 50g). ${next - gold}g to the next breakpoint.`, interest(gold));
}
