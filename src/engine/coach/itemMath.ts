/**
 * v2.9.1 item math: the numbers behind an item call, from this patch's Data Dragon stats.
 *
 * League damage formula: damage taken = raw x 100 / (100 + resist). From that:
 *  - penetration item vs one target: extra damage = (100 + R) / (100 + R') - 1, where
 *    R' = R x (1 - %pen) - flat pen (never below 0);
 *  - defensive item for you: damage taken from that type drops by 1 - (100 + R) / (100 + R + added).
 *
 * Resist estimate of a champion = base + per-level growth (Riot's level curve) + the flat armor /
 * magic resist of the items they bought. Runes, shards and abilities are not in the Live Client
 * API, so this is a lower bound and every line that uses it says "about".
 */

export interface BaseResists {
  armor: number;
  armorPerLevel: number;
  mr: number;
  mrPerLevel: number;
}

export interface ResistItem {
  armor?: number;
  mr?: number;
}

/** Riot's stat growth: base + growth x (level - 1) x (0.7025 + 0.0175 x (level - 1)). */
export function statAtLevel(base: number, perLevel: number, level: number): number {
  const n = Math.max(0, Math.min(18, Math.round(level)) - 1);
  return base + perLevel * n * (0.7025 + 0.0175 * n);
}

export function resistsOf(base: BaseResists | null | undefined, level: number, items: ResistItem[]): { armor: number; mr: number } | null {
  if (!base) return null;
  const armor = statAtLevel(base.armor, base.armorPerLevel, level) + items.reduce((s, i) => s + (i.armor ?? 0), 0);
  const mr = statAtLevel(base.mr, base.mrPerLevel, level) + items.reduce((s, i) => s + (i.mr ?? 0), 0);
  return { armor: Math.round(armor), mr: Math.round(mr) };
}

/** Extra damage (0.31 = +31 %) a penetration item gives against `resist`. */
export function penGain(resist: number, pct: number, flat = 0): number {
  if (resist <= 0 || (pct <= 0 && flat <= 0)) return 0;
  const after = Math.max(0, resist * (1 - Math.min(1, Math.max(0, pct))) - Math.max(0, flat));
  return (100 + resist) / (100 + after) - 1;
}

/** Share (0..1) of that damage type you stop taking with `added` armor / magic resist. */
export function defenseGain(resist: number, added: number): number {
  if (added <= 0) return 0;
  const r = Math.max(0, resist);
  return 1 - (100 + r) / (100 + r + added);
}

export const pct = (x: number) => Math.round(x * 100);

/**
 * Armor / magic penetration of an item, read from its Data Dragon stat block for this patch
 * (e.g. "<attention>35%</attention> Armor Penetration", "<attention>18</attention> Lethality").
 * Nothing found = 0, never a guessed number.
 */
export function penetrationOf(description: string): { armorPenPct: number; magicPenPct: number; lethality: number; magicPenFlat: number } {
  const text = description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const pct = (label: string) => {
    const m = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*%\\s*${label}`, 'i').exec(text);
    return m ? Math.min(1, Number(m[1]) / 100) : 0;
  };
  const flat = (label: string) => {
    const m = new RegExp(`(\\d+(?:\\.\\d+)?)\\s+${label}`, 'i').exec(text);
    return m ? Number(m[1]) : 0;
  };
  return { armorPenPct: pct('Armor Penetration'), magicPenPct: pct('Magic Penetration'), lethality: flat('Lethality'), magicPenFlat: flat('Magic Penetration') };
}
