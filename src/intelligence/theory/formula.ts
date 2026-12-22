import type { Calc, Part, StatName } from './types.ts';

/** A formula or value the data does not explain. Callers switch the mechanic off; nothing is guessed. */
export class Unsupported extends Error {}

/** Share of the per-level growth a champion has at a level: 0 at level 1, 17 at level 18. */
export const growth = (level: number) => (level - 1) * (0.7025 + 0.0175 * (level - 1));
export const atLevel = (base: number, perLevel: number, level: number) => base + perLevel * growth(level);

/** Damage multiplier of a resistance (after penetration). */
export const mitigation = (resist: number) => (resist >= 0 ? 100 / (100 + resist) : 2 - 100 / (100 - resist));

export interface Penetration { flatReduction?: number; percentReduction?: number; percentPen?: number; flatPen?: number }
/** Order of the game: flat reduction, percent reduction, percent penetration, flat penetration (lethality). */
export function effectiveResist(resist: number, p: Penetration): number {
  let r = resist - (p.flatReduction ?? 0);
  if (r <= 0) return r;
  r *= 1 - (p.percentReduction ?? 0);
  r *= 1 - (p.percentPen ?? 0);
  return Math.max(0, r - (p.flatPen ?? 0));
}
/** Several percentages of the same kind: 35% and 30% leave 0.65 x 0.7. */
export const stackPercent = (list: number[]) => 1 - list.reduce((left, p) => left * (1 - p), 1);

export const AS_CAP = 3.003;
export const AS_MIN = 0.2;
/** `bonus` and `slows` are fractions (0.4 = 40%). */
export function attackSpeed(base: number, ratio: number, bonus: number, slow = 0, cap = AS_CAP): number {
  return Math.min(cap, Math.max(AS_MIN, (base + ratio * bonus) * (1 - slow)));
}
export const withHaste = (cooldown: number, haste: number) => (cooldown * 100) / (100 + Math.max(0, haste));
/** Average damage multiplier of attacks that can critically strike. */
export const critAverage = (chance: number, critDamage: number) => 1 + Math.min(1, Math.max(0, chance)) * (critDamage - 1);
export const effectiveHealth = (hp: number, resist: number) => hp / mitigation(resist);

export interface FormulaContext {
  level: number;
  ranged: boolean;
  value: (name: string) => number;
  stat: (s: StatName, f: 'total' | 'base' | 'bonus') => number;
  calc: (name: string) => Calc | undefined;
}
const MAX_LEVEL = 18;
export const perLevel = (a: number, b: number, level: number) => a + ((b - a) * (Math.min(level, MAX_LEVEL) - 1)) / (MAX_LEVEL - 1);

function evalPart(p: Part, c: FormulaContext, depth: number): number {
  switch (p.k) {
    case 'n': return p.v;
    case 'v': return c.value(p.v);
    case 's': return c.stat(p.s, p.f) * evalPart(p.c, c, depth);
    case 'lvl': return p.curve ? p.a + ((p.b - p.a) * growth(Math.min(c.level, MAX_LEVEL))) / growth(MAX_LEVEL) : perLevel(p.a, p.b, c.level);
    case 'lvlv': return perLevel(c.value(p.a), c.value(p.b), c.level);
    case 'bp': {
      let v = p.a;
      let per = p.per;
      for (let l = 2; l <= c.level; l++) {
        for (const [at, next, once] of p.at) if (at === l) { per = next; v += once; }
        v += per;
      }
      return v;
    }
    case '+': return p.p.reduce((s, x) => s + evalPart(x, c, depth), 0);
    case '*': return p.p.reduce((s, x) => s * evalPart(x, c, depth), 1);
    case 'ref': return evalNamed(p.v, c, depth + 1);
    case 'unknown': throw new Unsupported(`formula part ${p.type}`);
  }
}
export function evalNamed(name: string, c: FormulaContext, depth = 0): number {
  const calc = c.calc(name);
  if (!calc) throw new Unsupported(`no formula ${name}`);
  if (depth > 6) throw new Unsupported(`formula ${name} refers to itself`);
  let v = calc.parts.reduce((s, p) => s + evalPart(p, c, depth), 0);
  if (calc.mult) v *= evalPart(calc.mult, c, depth);
  if (calc.ranged && c.ranged) v *= evalPart(calc.ranged, c, depth);
  return v;
}
