import type { CorrectedEdge } from '../itemScore.ts';
import type { Survival } from './survival.ts';
import { applyExtensions, type CoachExtension } from './extensions.ts';
import { defenseGain, penGain, resistsOf, type BaseResists } from './itemMath.ts';

/**
 * v2.9.0 Live Item Coach: what to buy next, re-scored on every Live Client sample.
 *
 * Every candidate gets one score in "win-rate percentage points" (pp), from four parts that are all
 * measured, never invented, and all shown to the player in `math`:
 *
 *   score = plan + winRate + need + survival   (+ Phase 3 extensions, off for now)
 *
 *  - plan:     the item is the next item of YOUR plan (decided before the match from the meta build
 *              and the enemy draft): +PLAN_PP, the very next one +NEXT_PP more. The plan is the
 *              default; a situational item only replaces it when a real need outweighs that.
 *  - winRate:  Bayesian, bias-corrected item win-rate delta of this champion (itemScore.ts), capped
 *              at +-WR_CAP_PP. Items without a sample get 0 (no made-up number).
 *  - need:     what the 5 enemies really are and really bought, weighted by each enemy's share of
 *              the enemy team's power (60 % item gold + 40 % KDA): healing, armor / magic resist
 *              stacking, AD / AP damage, shields, crit, crowd control. Each need is 0..1; an item that
 *              answers it gets need x fit x NEED_PP (best need fully, a second one half).
 *  - survival: YOUR HP drops and deaths (survival.ts): up to SURVIVE_PP for the defensive item that
 *              matches the damage type that is killing you.
 *
 * Only two kinds of items can ever be suggested: items of the plan, and the curated answers to a
 * need that is > 0 in this game. Deterministic: same input, same output (ties break by item id).
 */

export type MyClass = 'ad' | 'ap' | 'tank';
export type RuneStyle = 'burst' | 'sustained' | 'poke' | 'tank' | 'neutral';
export type Need = 'antiHeal' | 'armorPen' | 'magicPen' | 'armor' | 'mr' | 'antiShield' | 'antiCrit' | 'tenacity';
export const NEEDS: Need[] = ['antiHeal', 'armorPen', 'magicPen', 'armor', 'mr', 'antiShield', 'antiCrit', 'tenacity'];
export type PickKind = 'armorPen' | 'magicPen' | 'vsAp' | 'vsAd' | 'antiHeal' | 'antiShield' | 'antiCrit' | 'boots' | 'core' | 'survive';

export const PLAN_PP = 1.5;
export const NEXT_PP = 0.5;
export const WR_CAP_PP = 3;
export const NEED_PP = 4;
export const SURVIVE_PP = 5;
/** Curated order of answers to one need: the first fits best. */
export const FIT_BY_RANK = [1, 0.85, 0.7, 0.6, 0.5];

// ------------------------------------------------------------------ inputs

export interface CoachItem {
  id: number;
  name: string;
  gold: number;
  /** Recipe components (Data Dragon `from`). */
  from: number[];
  /** Data Dragon tags (Armor, SpellBlock, LifeSteal, CriticalStrike, Boots...). */
  tags: string[];
  /** v2.9.1 stats of this patch (optional: no number = no math, never a guess). */
  armor?: number;
  mr?: number;
  armorPenPct?: number;
  magicPenPct?: number;
  lethality?: number;
  magicPenFlat?: number;
}

export interface Catalog {
  item(id: number): CoachItem | undefined;
  idByName(name: string): number | null;
}

export interface EnemyProfile {
  /** Magic share of the champion's damage, 0..1. */
  ap: number;
  heal: boolean;
  tank: boolean;
  burst: boolean;
  shielder: boolean;
  cc: boolean;
}

export interface EnemyIn {
  champion: string;
  profile: EnemyProfile | null;
  items: { id: number; count: number }[];
  kills: number;
  deaths: number;
  assists: number;
  /** v2.9.1: champion level and base resists, for the armor / MR estimate (optional). */
  level?: number;
  base?: BaseResists | null;
}

export interface MeIn {
  cls: MyClass;
  marksman: boolean;
  bruiser: boolean;
  style: RuneStyle;
  gold: number;
  /** Owned item ids (with repeats). */
  items: number[];
  /** v2.9.1: your level and base resists (optional, for the defensive math). */
  level?: number;
  base?: BaseResists | null;
}

export interface PlanIn {
  /** Core items in buy order (boots included where the plan has them). */
  core: number[];
  /** Bias-corrected win-rate edges of this champion's items. */
  edges: Record<number, CorrectedEdge>;
}

export interface CoachInput {
  me: MeIn;
  enemies: EnemyIn[];
  plan: PlanIn;
  survival: Survival | null;
  catalog: Catalog;
  extensions?: CoachExtension[];
}

// ------------------------------------------------------------------ outputs

export interface LiveThreat {
  championName: string;
  /** 0-100, share of the enemy team's power (60 % gold share + 40 % KDA share) */
  threat: number;
  /** 0-100, share of the enemy team's item gold */
  goldShare: number;
  gold: number;
  kda: string;
}

export interface NeedReport {
  w: number;
  /** Enemies behind it, biggest contribution first. */
  who: string[];
  /** Plain facts behind it ("Soraka: healing kit", "Aatrox: 2 lifesteal items"). */
  facts: string[];
}

/** v2.9.1: the number behind a pick, from this patch's stats. */
export type ItemCalc =
  | { type: 'pen'; dmg: 'physical' | 'magic'; target: string; resist: number; gain: number }
  | { type: 'def'; dmg: 'physical' | 'magic'; resist: number; added: number; gain: number };

export interface CoachPick {
  itemId: number;
  name: string;
  kind: PickKind;
  /** 0-100: the strength of the real cause (need weight / survival pressure); 10 for a plan item. */
  priority: number;
  /** 0-100 overall fit (25 per pp of score, capped). */
  fit: number;
  score: number;
  parts: { plan: number; winRate: number; need: number; survival: number; extension: number };
  reason: string;
  math: string;
  who: string[];
  alts: { itemId: number; name: string }[];
  /** Gold still missing for the whole item (owned components credited). */
  cost: number;
  /** When you can't afford the item yet: the best component you can buy right now. */
  buyNow: { itemId: number; name: string; gold: number } | null;
  /** v2.9.1: damage gained / damage stopped, when the stats are known. */
  calc: ItemCalc | null;
}

export interface CoachResult {
  threats: LiveThreat[];
  needs: Record<Need, NeedReport>;
  picks: CoachPick[];
}

// ------------------------------------------------------------------ curated answers

/** Per need, per class: real items in order of fit (looked up by name in the patch's Data Dragon). */
export const ANSWERS: Record<Need, Partial<Record<MyClass, string[]>>> = {
  antiHeal: { ad: ['Mortal Reminder', "Executioner's Calling", 'Chempunk Chainsword'], ap: ['Morellonomicon', 'Oblivion Orb'], tank: ['Thornmail', 'Bramble Vest', 'Oblivion Orb'] },
  armorPen: { ad: ['Black Cleaver', "Serylda's Grudge", "Lord Dominik's Regards", 'Terminus', 'Mortal Reminder'], tank: ['Black Cleaver', 'Terminus'] },
  magicPen: { ap: ['Void Staff', 'Cryptbloom', 'Terminus'], tank: ['Terminus'] },
  armor: { ad: ["Death's Dance", 'Guardian Angel', 'Plated Steelcaps'], ap: ["Zhonya's Hourglass", "Seeker's Armguard", 'Plated Steelcaps'], tank: ['Frozen Heart', "Randuin's Omen", 'Thornmail', 'Plated Steelcaps'] },
  mr: { ad: ['Maw of Malmortius', 'Kaenic Rookern', "Wit's End", "Mercury's Treads"], ap: ["Banshee's Veil", "Mercury's Treads", 'Verdant Barrier'], tank: ['Kaenic Rookern', 'Force of Nature', 'Spirit Visage', "Mercury's Treads"] },
  antiShield: { ad: ["Serpent's Fang", 'Black Cleaver', "Serylda's Grudge"], ap: ['Shadowflame', 'Void Staff', 'Cryptbloom'], tank: ["Serpent's Fang", 'Black Cleaver'] },
  antiCrit: { ad: ["Randuin's Omen", "Death's Dance", 'Plated Steelcaps'], ap: ["Randuin's Omen", "Zhonya's Hourglass", 'Plated Steelcaps'], tank: ["Randuin's Omen", 'Frozen Heart', 'Thornmail', 'Plated Steelcaps'] },
  tenacity: { ad: ["Mercury's Treads"], ap: ["Mercury's Treads"], tank: ["Mercury's Treads"] },
};

/** Survival vs burst: stasis / revive / spell shield first. */
const BURST_ANSWERS: Record<'armor' | 'mr', Partial<Record<MyClass, string[]>>> = {
  armor: { ad: ['Guardian Angel', "Death's Dance", 'Plated Steelcaps'], ap: ["Zhonya's Hourglass", "Seeker's Armguard", 'Plated Steelcaps'], tank: ['Frozen Heart', "Randuin's Omen", 'Plated Steelcaps'] },
  mr: { ad: ['Maw of Malmortius', "Mercury's Treads", 'Kaenic Rookern'], ap: ["Banshee's Veil", "Zhonya's Hourglass", "Mercury's Treads"], tank: ['Kaenic Rookern', 'Force of Nature', "Mercury's Treads"] },
};

/** Healing / shield items without a LifeSteal / SpellVamp tag. */
export const HEAL_ITEMS = ['Spirit Visage', "Warmog's Armor", 'Redemption', 'Moonstone Renewer', 'Echoes of Helia', 'Sundered Sky', 'Ravenous Hydra', 'Riftmaker', 'Blade of The Ruined King', 'Bloodthirster'];
export const SHIELD_ITEMS = ['Immortal Shieldbow', "Sterak's Gage", 'Eclipse', "Seraph's Embrace", 'Moonstone Renewer', 'Locket of the Iron Solari', 'Hexdrinker', 'Maw of Malmortius'];

const NEED_KIND: Record<Need, PickKind> = { antiHeal: 'antiHeal', armorPen: 'armorPen', magicPen: 'magicPen', armor: 'vsAd', mr: 'vsAp', antiShield: 'antiShield', antiCrit: 'antiCrit', tenacity: 'boots' };
export const NEED_LABEL: Record<Need, string> = { antiHeal: 'anti-heal', armorPen: 'armor pen', magicPen: 'magic pen', armor: 'armor', mr: 'magic resist', antiShield: 'anti-shield', antiCrit: 'anti-crit', tenacity: 'tenacity' };

// ------------------------------------------------------------------ helpers

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r2 = (x: number) => Math.round(x * 100) / 100;
const join = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, 2).join(', ')} +${xs.length - 2}`);

export const isBoots = (c: Catalog, id: number) => (c.item(id)?.tags ?? []).includes('Boots');
const isBig = (c: Catalog, id: number) => (c.item(id)?.gold ?? 0) >= 1000;
const hasTag = (c: Catalog, id: number, tag: string) => (c.item(id)?.tags ?? []).includes(tag);

export function itemGoldOf(c: Catalog, items: { id: number; count: number }[]): number {
  return items.reduce((s, i) => s + (c.item(i.id)?.gold ?? 0) * Math.max(1, i.count), 0);
}

/** Gold still missing for `id`, owned components (two recipe levels) credited and used up once. */
export function remainingCost(c: Catalog, id: number, owned: Map<number, number>): number {
  const it = c.item(id);
  if (!it) return 0;
  if ((owned.get(id) ?? 0) > 0) {
    owned.set(id, (owned.get(id) ?? 0) - 1);
    return 0;
  }
  if (!it.from.length) return it.gold;
  const parts = it.from.reduce((s, f) => s + (c.item(f)?.gold ?? 0), 0);
  const combine = Math.max(0, it.gold - parts);
  return combine + it.from.reduce((s, f) => s + remainingCost(c, f, owned), 0);
}

/** The most expensive not-owned component (any recipe level) you can pay for right now. */
export function bestComponent(c: Catalog, id: number, owned: Map<number, number>, gold: number): { itemId: number; name: string; gold: number } | null {
  const seen: CoachItem[] = [];
  const left = new Map(owned);
  const walk = (x: number) => {
    const it = c.item(x);
    if (!it) return;
    for (const f of it.from) {
      if ((left.get(f) ?? 0) > 0) {
        left.set(f, (left.get(f) ?? 0) - 1);
        continue;
      }
      const sub = c.item(f);
      if (sub) seen.push(sub);
      walk(f);
    }
  };
  walk(id);
  const fits = seen.filter((s) => remainingCost(c, s.id, new Map(owned)) <= gold && s.gold >= 300).sort((a, b) => b.gold - a.gold || a.id - b.id);
  const best = fits[0];
  return best ? { itemId: best.id, name: best.name, gold: remainingCost(c, best.id, new Map(owned)) } : null;
}

// ------------------------------------------------------------------ enemy power

/** Every enemy's share of the enemy team's power: 60 % item-gold share + 40 % KDA share. */
export function liveThreatsOf(c: Catalog, enemies: EnemyIn[]): LiveThreat[] {
  if (!enemies.length) return [];
  const gold = enemies.map((e) => itemGoldOf(c, e.items));
  const goldTotal = gold.reduce((a, b) => a + b, 0);
  const kda = enemies.map((p) => (p.kills + 0.5 * p.assists + 1) / (p.deaths + 1));
  const kdaTotal = kda.reduce((a, b) => a + b, 0) || 1;
  return enemies
    .map((p, i) => {
      const gs = goldTotal > 0 ? gold[i] / goldTotal : 1 / enemies.length;
      return {
        championName: p.champion,
        threat: Math.round(1000 * (0.6 * gs + 0.4 * (kda[i] / kdaTotal))) / 10,
        goldShare: Math.round(1000 * gs) / 10,
        gold: gold[i],
        kda: `${p.kills}/${p.deaths}/${p.assists}`,
      };
    })
    .sort((a, b) => b.threat - a.threat || a.championName.localeCompare(b.championName));
}

// ------------------------------------------------------------------ needs

interface Contribution {
  who: string;
  v: number;
  fact: string;
}

/**
 * Every need 0..1 from what the enemies are and bought, weighted by their power share.
 * Half of the enemy power behind one need = full weight. Owned answers lower it (anti-heal
 * does not stack: one answer = done; armor / magic resist: x0.6 per big item you already have).
 */
export function needsOf(input: Pick<CoachInput, 'me' | 'enemies' | 'catalog'>, threats: LiveThreat[]): Record<Need, NeedReport> {
  const { me, enemies, catalog: c } = input;
  const share = new Map(threats.map((t) => [t.championName, t.threat / 100]));
  const healIds = new Set(HEAL_ITEMS.map((n) => c.idByName(n)).filter((x): x is number => x !== null));
  const shieldIds = new Set(SHIELD_ITEMS.map((n) => c.idByName(n)).filter((x): x is number => x !== null));
  const contrib: Record<Need, Contribution[]> = { antiHeal: [], armorPen: [], magicPen: [], armor: [], mr: [], antiShield: [], antiCrit: [], tenacity: [] };
  let adPow = 0;
  let apPow = 0;
  let ccCount = 0;
  const ccWho: string[] = [];
  for (const e of enemies) {
    const s = share.get(e.champion) ?? 0;
    const p = e.profile;
    const big = e.items.filter((i) => isBig(c, i.id));
    const healItems = e.items.filter((i) => healIds.has(i.id) || hasTag(c, i.id, 'LifeSteal') || hasTag(c, i.id, 'SpellVamp')).length;
    const shieldItems = e.items.filter((i) => shieldIds.has(i.id)).length;
    const armorItems = big.filter((i) => hasTag(c, i.id, 'Armor')).length;
    const mrItems = big.filter((i) => hasTag(c, i.id, 'SpellBlock')).length;
    const critItems = big.filter((i) => hasTag(c, i.id, 'CriticalStrike')).length;
    const facts = (kit: boolean, kitWord: string, n: number, itemWord: string) =>
      [kit ? kitWord : '', n ? `${n} ${itemWord}${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' + ');

    const heal = clamp01((p?.heal ? 0.6 : 0) + 0.3 * healItems);
    if (heal > 0) contrib.antiHeal.push({ who: e.champion, v: s * heal, fact: `${e.champion}: ${facts(Boolean(p?.heal), 'healing kit', healItems, 'healing item')}` });
    const armorStack = clamp01(0.5 * armorItems + (p?.tank ? 0.5 : 0));
    if (armorStack > 0) contrib.armorPen.push({ who: e.champion, v: s * armorStack, fact: `${e.champion}: ${facts(Boolean(p?.tank), 'tank', armorItems, 'armor item')}` });
    const mrStack = clamp01(0.5 * mrItems + (p?.tank ? 0.5 : 0));
    if (mrStack > 0) contrib.magicPen.push({ who: e.champion, v: s * mrStack, fact: `${e.champion}: ${facts(Boolean(p?.tank), 'tank', mrItems, 'magic resist item')}` });
    const shield = clamp01((p?.shielder ? 0.6 : 0) + 0.3 * shieldItems);
    if (shield > 0) contrib.antiShield.push({ who: e.champion, v: s * shield, fact: `${e.champion}: ${facts(Boolean(p?.shielder), 'shields in kit', shieldItems, 'shield item')}` });
    const crit = clamp01(0.5 * critItems);
    if (crit > 0) contrib.antiCrit.push({ who: e.champion, v: s * crit, fact: `${e.champion}: ${critItems} crit item${critItems > 1 ? 's' : ''}` });
    const ap = p ? p.ap : 0.5;
    adPow += s * (1 - ap);
    apPow += s * ap;
    if (s * (1 - ap) > 0) contrib.armor.push({ who: e.champion, v: s * (1 - ap), fact: `${e.champion} ${Math.round(s * 100)}% of enemy power` });
    if (s * ap > 0) contrib.mr.push({ who: e.champion, v: s * ap, fact: `${e.champion} ${Math.round(s * 100)}% of enemy power` });
    if (p?.cc) {
      ccCount += 1;
      ccWho.push(e.champion);
    }
  }

  const owned = me.items;
  const ownedBig = (tag: string) => owned.filter((id) => isBig(c, id) && hasTag(c, id, tag)).length;
  const ownsAny = (names: string[] | undefined) => (names ?? []).some((n) => {
    const id = c.idByName(n);
    return id !== null && owned.includes(id);
  });
  const sum = (n: Need) => contrib[n].reduce((s, x) => s + x.v, 0);
  const report = (n: Need, w: number): NeedReport => {
    const sorted = [...contrib[n]].sort((a, b) => b.v - a.v || a.who.localeCompare(b.who));
    return { w: r3(clamp01(w)), who: sorted.map((x) => x.who), facts: sorted.slice(0, 3).map((x) => x.fact) };
  };
  const tier2Boots = owned.some((id) => isBoots(c, id) && (c.item(id)?.gold ?? 0) > 300);

  const out = {} as Record<Need, NeedReport>;
  out.antiHeal = report('antiHeal', ownsAny(ANSWERS.antiHeal[me.cls]) ? 0 : 2 * sum('antiHeal'));
  out.armorPen = report('armorPen', me.cls === 'ap' ? 0 : 2 * sum('armorPen') * (ownsAny(ANSWERS.armorPen[me.cls]?.slice(0, 3)) ? 0.5 : 1));
  out.magicPen = report('magicPen', me.cls === 'ad' ? 0 : 2 * sum('magicPen') * (ownsAny(ANSWERS.magicPen[me.cls]?.slice(0, 2)) ? 0.5 : 1));
  // A 50/50 team is "normal": damage type needs start above 40 % of the enemy power.
  out.armor = report('armor', ((adPow - 0.4) / 0.4) * Math.pow(0.6, ownedBig('Armor')));
  out.mr = report('mr', ((apPow - 0.4) / 0.4) * Math.pow(0.6, ownedBig('SpellBlock')));
  out.antiShield = report('antiShield', ownsAny(ANSWERS.antiShield[me.cls]?.slice(0, 1)) ? 0 : 2 * sum('antiShield'));
  out.antiCrit = report('antiCrit', ownsAny(["Randuin's Omen"]) ? 0 : 2 * sum('antiCrit'));
  out.tenacity = { w: tier2Boots ? 0 : r3(clamp01(ccCount / 4)), who: ccWho, facts: ccWho.length ? [`${ccWho.length} enemies with crowd control`] : [] };
  return out;
}

// ------------------------------------------------------------------ scoring

interface Draft {
  id: number;
  inPlan: boolean;
  next: boolean;
  needs: { need: Need; v: number }[];
  survival: { v: number; type: 'armor' | 'mr' } | null;
  calc: ItemCalc | null;
}

export function coach(input: CoachInput): CoachResult {
  const { me, enemies, plan, survival, catalog: c } = input;
  const threats = liveThreatsOf(c, enemies);
  const needs = needsOf(input, threats);
  const ownedSet = new Set(me.items);
  const ownedCount = new Map<number, number>();
  for (const id of me.items) ownedCount.set(id, (ownedCount.get(id) ?? 0) + 1);
  const tier2Boots = me.items.some((id) => isBoots(c, id) && (c.item(id)?.gold ?? 0) > 300);
  const usable = (id: number) => Boolean(c.item(id)) && !ownedSet.has(id) && !(tier2Boots && isBoots(c, id));

  // Class tweaks the order of the curated lists (marksmen: Mortal Reminder, bruisers: Chempunk).
  const listFor = (n: Need): string[] => {
    if (n === 'antiHeal' && me.cls === 'ad') return me.marksman ? ['Mortal Reminder', "Executioner's Calling"] : me.bruiser ? ['Chempunk Chainsword', "Executioner's Calling", 'Mortal Reminder'] : ANSWERS.antiHeal.ad ?? [];
    if (n === 'armorPen' && me.cls === 'ad' && (me.style === 'burst' || me.style === 'poke')) return ["Serylda's Grudge", "Lord Dominik's Regards", 'Black Cleaver', 'Terminus'];
    if (n === 'magicPen' && me.cls === 'ap' && (me.style === 'sustained' || me.style === 'tank')) return ['Cryptbloom', 'Void Staff', 'Terminus'];
    return ANSWERS[n][me.cls] ?? [];
  };

  const drafts = new Map<number, Draft>();
  const draft = (id: number): Draft => {
    let d = drafts.get(id);
    if (!d) {
      d = { id, inPlan: false, next: false, needs: [], survival: null, calc: null };
      drafts.set(id, d);
    }
    return d;
  };

  // 1. The plan: remaining core items in order.
  const planLeft = plan.core.filter(usable);
  planLeft.forEach((id, i) => {
    const d = draft(id);
    d.inPlan = true;
    d.next = i === 0;
  });

  // v2.9.1 resists: enemies (biggest contributor of a need is the target) and you.
  const itemsOf = (xs: { id: number; count: number }[]) => xs.flatMap((i) => Array(Math.max(1, i.count)).fill(c.item(i.id)).filter(Boolean) as CoachItem[]);
  const enemyRes = new Map(enemies.map((e) => [e.champion, resistsOf(e.base, e.level ?? 1, itemsOf(e.items))]));
  const myRes = resistsOf(me.base, me.level ?? 1, me.items.map((id) => c.item(id)).filter((x): x is CoachItem => Boolean(x)));
  const calcFor = (n: Need, id: number): ItemCalc | null => {
    const it = c.item(id);
    if (!it) return null;
    if (n === 'armorPen' || n === 'magicPen' || n === 'antiShield') {
      const magic = n === 'magicPen' || (n === 'antiShield' && me.cls === 'ap');
      const pctPen = magic ? it.magicPenPct ?? 0 : it.armorPenPct ?? 0;
      const flat = magic ? it.magicPenFlat ?? 0 : it.lethality ?? 0;
      const target = needs[n === 'antiShield' ? (magic ? 'magicPen' : 'armorPen') : n].who[0] ?? needs[n].who[0];
      const r = target ? enemyRes.get(target) : null;
      if (!target || !r || (pctPen <= 0 && flat <= 0)) return null;
      const resist = magic ? r.mr : r.armor;
      const gain = penGain(resist, pctPen, flat);
      return gain > 0 ? { type: 'pen', dmg: magic ? 'magic' : 'physical', target, resist, gain } : null;
    }
    if (n === 'armor' || n === 'mr' || n === 'antiCrit') {
      const magic = n === 'mr';
      const added = magic ? it.mr ?? 0 : it.armor ?? 0;
      if (!myRes || added <= 0) return null;
      const resist = magic ? myRes.mr : myRes.armor;
      return { type: 'def', dmg: magic ? 'magic' : 'physical', resist, added, gain: defenseGain(resist, added) };
    }
    return null;
  };
  /** Curated order stays the base; the real number moves an item up to 25 % either way. */
  const nudged = (rows: { id: number; rank: number; calc: ItemCalc | null }[]) => {
    const best = Math.max(0, ...rows.map((r) => r.calc?.gain ?? 0));
    return rows.map((r) => ({ ...r, fit: (FIT_BY_RANK[r.rank] ?? 0.5) * (best > 0 && r.calc ? 0.75 + 0.5 * (r.calc.gain / best) : 1) }));
  };

  // 2. Curated answers to every need that is > 0 in this game.
  for (const n of NEEDS) {
    if (needs[n].w <= 0) continue;
    const rows = listFor(n)
      .map((name, rank) => ({ id: c.idByName(name), rank }))
      .filter((r): r is { id: number; rank: number } => r.id !== null && usable(r.id))
      .map((r) => ({ ...r, calc: calcFor(n, r.id) }));
    for (const r of nudged(rows)) {
      const d = draft(r.id);
      d.needs.push({ need: n, v: needs[n].w * r.fit });
      if (r.calc && (!d.calc || r.calc.gain > d.calc.gain)) d.calc = r.calc;
    }
  }

  // 3. Survival: the defensive answers to the damage type that is hurting you.
  if (survival && survival.pressure > 0) {
    for (const type of ['armor', 'mr'] as const) {
      const match = type === 'mr' ? survival.apFrac : 1 - survival.apFrac;
      if (match < 0.3) continue;
      const names = (survival.burst ? BURST_ANSWERS[type][me.cls] : undefined) ?? ANSWERS[type][me.cls] ?? [];
      const rows = names
        .map((name, rank) => ({ id: c.idByName(name), rank }))
        .filter((r): r is { id: number; rank: number } => r.id !== null && usable(r.id))
        .map((r) => ({ ...r, calc: calcFor(type, r.id) }));
      for (const r of nudged(rows)) {
        const v = survival.pressure * match * r.fit;
        const d = draft(r.id);
        if (!d.survival || v > d.survival.v) {
          d.survival = { v, type };
          if (r.calc) d.calc = r.calc;
        }
      }
    }
  }

  const name = (id: number) => c.item(id)?.name ?? `Item ${id}`;
  const scored = [...drafts.values()].map((d) => {
    const edge = plan.edges[d.id];
    const wr = edge ? Math.max(-WR_CAP_PP, Math.min(WR_CAP_PP, edge.corrected * 100)) : 0;
    const ns = [...d.needs].sort((a, b) => b.v - a.v || a.need.localeCompare(b.need));
    const needPP = ns.length ? (ns[0].v + (ns[1] ? 0.5 * ns[1].v : 0)) * NEED_PP : 0;
    const survPP = d.survival ? d.survival.v * SURVIVE_PP : 0;
    const planPP = d.inPlan ? PLAN_PP + (d.next ? NEXT_PP : 0) : 0;
    return { d, edge, wr, ns, needPP, survPP, planPP };
  });

  // Phase 3 hook (learning from past games): bounded, explained adjustments. None registered now.
  const ext = applyExtensions(input.extensions ?? [], { me, enemies, needs, survival, candidates: scored.map((s) => s.d.id) });

  const picks: CoachPick[] = scored.map(({ d, edge, wr, ns, needPP, survPP, planPP }) => {
    const extPP = ext.get(d.id)?.pp ?? 0;
    const score = r2(planPP + wr + needPP + survPP + extPP);
    const topNeed = ns[0];
    const causeIsSurvival = survPP > 0 && survPP >= needPP;
    const kind: PickKind = causeIsSurvival ? 'survive' : topNeed ? (isBoots(c, d.id) ? 'boots' : NEED_KIND[topNeed.need]) : isBoots(c, d.id) ? 'boots' : 'core';
    const priority = causeIsSurvival ? Math.round(100 * (survival?.pressure ?? 0)) : topNeed ? Math.round(100 * needs[topNeed.need].w) : 10;
    const who = causeIsSurvival ? (survival?.killers ?? []).slice(0, 2) : topNeed ? needs[topNeed.need].who.slice(0, 2) : [];
    const cost = remainingCost(c, d.id, new Map(ownedCount));
    const buyNow = me.gold >= cost ? null : bestComponent(c, d.id, ownedCount, me.gold);

    const math: string[] = [];
    if (causeIsSurvival && survival) math.push(`survival ${Math.round(survival.pressure * 100)}%`);
    for (const x of ns.slice(0, 2)) math.push(`${NEED_LABEL[x.need]} need ${Math.round(needs[x.need].w * 100)}%`);
    if (!causeIsSurvival && survPP > 0 && survival) math.push(`survival ${Math.round(survival.pressure * 100)}%`);
    if (d.calc) math.push(calcText(d.calc));
    if (edge) math.push(`${edge.corrected >= 0 ? '+' : ''}${(edge.corrected * 100).toFixed(1)} pp WR (bias-corrected, ${edge.games.toLocaleString('en-US')} games)`);
    if (d.inPlan) math.push(d.next ? 'next plan item' : 'plan item');
    if (extPP) math.push(ext.get(d.id)?.why ?? '');

    return {
      itemId: d.id,
      name: name(d.id),
      kind,
      priority,
      fit: Math.round(Math.min(100, Math.max(0, 25 * score))),
      score,
      parts: { plan: planPP, winRate: r2(wr), need: r2(needPP), survival: r2(survPP), extension: extPP },
      reason: '',
      math: math.filter(Boolean).join(' · '),
      who,
      alts: [],
      cost,
      buyNow,
      calc: d.calc,
    };
  });

  picks.sort((a, b) => b.score - a.score || b.priority - a.priority || a.itemId - b.itemId);

  // Reasons + alternatives (needs the order: "then X" names the next plan item).
  const nextPlan = (except: number) => picks.find((p) => p.itemId !== except && drafts.get(p.itemId)?.inPlan);
  for (const p of picks) {
    const d = drafts.get(p.itemId)!;
    const topNeed = [...d.needs].sort((a, b) => b.v - a.v)[0];
    p.reason = reasonOf(p, topNeed?.need ?? null, needs, survival, nextPlan(p.itemId)?.name ?? null);
    const same = picks.filter((q) => q.itemId !== p.itemId && q.kind === p.kind && p.kind !== 'core').slice(0, 2);
    p.alts = same.map((q) => ({ itemId: q.itemId, name: q.name }));
  }
  return { threats, needs, picks };
}

// ------------------------------------------------------------------ explanations

/** "+31% damage vs Malphite (~210 armor)" / "-24% physical damage taken (+45 armor on ~95)". */
export function calcText(k: ItemCalc): string {
  const p = Math.round(k.gain * 100);
  if (k.type === 'pen') return `+${p}% ${k.dmg} damage vs ${k.target} (~${k.resist} ${k.dmg === 'magic' ? 'MR' : 'armor'})`;
  return `-${p}% ${k.dmg} damage taken (+${k.added} ${k.dmg === 'magic' ? 'MR' : 'armor'} on ~${k.resist})`;
}

function reasonOf(p: CoachPick, need: Need | null, needs: Record<Need, NeedReport>, s: Survival | null, nextPlan: string | null): string {
  const now = p.cost <= 0 ? '' : p.buyNow ? ` Now: ${p.buyNow.name} (${p.buyNow.gold}g).` : '';
  if (p.kind === 'survive' && s) {
    const dmg = s.apFrac >= 0.6 ? 'magic' : s.apFrac <= 0.4 ? 'physical' : 'mixed';
    const cause = s.deaths
      ? `You died ${s.deaths}x in the last 5 min${s.killers.length ? ` to ${join(s.killers)}` : ''}`
      : `You lost ${Math.round(s.burstLoss * 100)}% HP in 10 s`;
    const order = nextPlan ? ` Buy it before ${nextPlan}.` : '';
    const num = p.calc ? ` (${calcText(p.calc)})` : '';
    return `${cause}, mostly ${dmg} damage${s.burst ? ' burst' : ''}: ${p.name} keeps you alive${num}.${order}${now}`;
  }
  if (!need) return `Next item of your plan (decided before the match from the meta build and this draft).${now}`;
  const r = needs[need];
  const facts = r.facts.length ? ` (${r.facts.join('; ')})` : '';
  const what: Record<Need, string> = {
    antiHeal: `${join(r.who)} heal${facts}: Grievous Wounds cuts their healing by 40%.`,
    armorPen: `${join(r.who)} stack armor${facts}: armor penetration.`,
    magicPen: `${join(r.who)} stack magic resist${facts}: magic penetration.`,
    armor: `Most of the enemy power is physical damage (${join(r.who)}): armor.`,
    mr: `Most of the enemy power is magic damage (${join(r.who)}): magic resist.`,
    antiShield: `${join(r.who)} shield a lot${facts}: this item cuts shields.`,
    antiCrit: `${join(r.who)} build crit${facts}: lowers critical strike damage.`,
    tenacity: `${join(r.who)} have crowd control: tenacity on your boots.`,
  };
  const num = p.calc ? ` ${calcText(p.calc)}.` : '';
  return `${what[need]}${num}${now}`;
}
