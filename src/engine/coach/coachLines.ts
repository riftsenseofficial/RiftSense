/**
 * v2.11.0 coach lines (pure, tested in scripts/tests/coachLines.test.ts):
 *  - splitForVoice: item and champion names are English, and the Serbian voice reads them as if they
 *    were Serbian ("Mortal Reminder" -> "Mortal Reminder" with Serbian letters). The line is cut into
 *    parts and every name is spoken by the English voice, the rest by the Serbian one. Each part is
 *    cached on its own, so names and phrases are reused across lines (also faster).
 *  - sellFor: when all 6 item slots are full, which item to sell for the new one (the cheapest one
 *    that is not boots and not part of your plan), with the gold it gives back.
 *  - dangerLine: low HP while your lane opponent is ahead (levels or items). Facts from the TAB
 *    scoreboard only: no enemy position, no enemy HP, no cooldowns (the Live Client API has none,
 *    and Riot forbids tracking cooldowns), and never an order.
 *  - winConditionLine: what the two drafts are like (early vs late), said once with the plan.
 */

export type Lang = 'en' | 'sr';
export interface VoicePart {
  text: string;
  lang: Lang;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Compiled name matcher (longest names first, so "Infinity Edge" wins over "Edge"). */
export function nameMatcher(names: Iterable<string>): RegExp | null {
  const list = [...new Set([...names].map((n) => n.trim()).filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length);
  if (!list.length) return null;
  return new RegExp(`(?<![\\p{L}\\d])(${list.map(escape).join('|')})(?![\\p{L}\\d])`, 'gu');
}

/** Pure: Serbian line -> parts; names in English. English lines stay one part. */
export function splitForVoice(text: string, lang: Lang, matcher: RegExp | null): VoicePart[] {
  if (lang !== 'sr' || !matcher) return [{ text, lang }];
  const out: VoicePart[] = [];
  let at = 0;
  matcher.lastIndex = 0;
  for (let m = matcher.exec(text); m; m = matcher.exec(text)) {
    const before = text.slice(at, m.index).trim();
    if (before && /\p{L}/u.test(before)) out.push({ text: before, lang: 'sr' });
    out.push({ text: m[0], lang: 'en' });
    at = m.index + m[0].length;
  }
  const rest = text.slice(at).trim();
  if (rest && /\p{L}|\d/u.test(rest)) out.push({ text: rest, lang: 'sr' });
  return out.length ? out : [{ text, lang }];
}

// ------------------------------------------------------------------ selling

export interface OwnedItem {
  id: number;
  name: string;
  /** Total cost (Data Dragon gold.total). */
  gold: number;
  slot: number;
  boots: boolean;
}

/** Sell value in League: 70 % of the total cost (most items). */
export const SELL_RATE = 0.7;

/** Pure: the item to sell for a new one, or null while a slot is free. */
export function sellFor(items: OwnedItem[], keep: Set<number>): { id: number; name: string; refund: number } | null {
  const bag = items.filter((i) => i.slot >= 0 && i.slot <= 5);
  if (new Set(bag.map((i) => i.slot)).size < 6) return null;
  const pick = bag
    .filter((i) => !i.boots && !keep.has(i.id) && i.gold > 0)
    .sort((a, b) => a.gold - b.gold || a.id - b.id)[0];
  return pick ? { id: pick.id, name: pick.name, refund: Math.floor(pick.gold * SELL_RATE) } : null;
}

export const sellPhrase = (lang: Lang, sell: string, buy: string) =>
  lang === 'sr' ? `Slotovi su puni: prodaj ${sell} za ${buy}.` : `Your slots are full: sell ${sell} for ${buy}.`;

// ------------------------------------------------------------------ danger

export interface DangerSnapshot {
  meAlive: boolean;
  /** 0..1 */
  meHpPct: number | null;
  /** HP went down in the last seconds. */
  losingHp: boolean;
  myLevel: number;
  myItemGold: number;
  /** Your lane opponent (same position), null when unknown. */
  opponent: { champion: string; level: number; itemGold: number; dead: boolean } | null;
}

export const DANGER_HP = 0.3;
export const DANGER_GOLD_GAP = 800;

/** Pure: the low-HP fact when your lane opponent is ahead, or null. */
export function dangerLine(lang: Lang, s: DangerSnapshot): string | null {
  const o = s.opponent;
  if (!s.meAlive || s.meHpPct === null || s.meHpPct >= DANGER_HP || !s.losingHp || !o || o.dead) return null;
  const lv = o.level - s.myLevel;
  const gold = o.itemGold - s.myItemGold;
  if (lv < 1 && gold < DANGER_GOLD_GAP) return null;
  const hp = Math.round(s.meHpPct * 100);
  if (lang === 'sr') {
    const why = lv >= 1 ? `${lv} ${lv === 1 ? 'nivo' : 'nivoa'} iznad tebe` : 'ima jače iteme';
    return `${hp} posto HP-a. ${o.champion} je ${why}.`;
  }
  const why = lv >= 1 ? `is ${lv} level${lv === 1 ? '' : 's'} above you` : 'has better items';
  return `${hp} percent HP. ${o.champion} ${why}.`;
}

// ------------------------------------------------------------------ win condition

/**
 * Pure: one line about the two drafts from their scaling (1-5 team averages, engine/draftEngine).
 * Said once with the plan; a fact about the picks, not about the game state.
 */
export function winConditionLine(lang: Lang, ours: number, theirs: number): string | null {
  const d = Math.round((ours - theirs) * 10) / 10;
  if (Math.abs(d) < 0.4) return null;
  const f = (x: number) => (lang === 'sr' ? x.toFixed(1).replace('.', ',') : x.toFixed(1));
  if (lang === 'sr') {
    return d > 0
      ? `Vaš sastav jača kasnije: skaliranje ${f(ours)} prema ${f(theirs)}. Njihov tim je jači rano.`
      : `Njihov sastav jača kasnije: skaliranje ${f(theirs)} prema ${f(ours)}. Vaš tim je jači rano.`;
  }
  return d > 0
    ? `Your team scales better: ${f(ours)} to ${f(theirs)}. They are stronger early.`
    : `Their team scales better: ${f(theirs)} to ${f(ours)}. You are stronger early.`;
}
