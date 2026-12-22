import type { TftSet } from './sets.ts';
import { text, type ItemData, type Text, type Trust, type UnitData } from './types.ts';

/** Items: what each one gives, which effect the app can calculate, who it fits and what can replace it. */

export type RoleClass = 'Tank' | 'Fighter' | 'Assassin' | 'Marksman' | 'Caster' | 'Specialist';
/** Riot's role names in the files ("APTank", "ADReaper") without the damage type. */
export function roleClass(role: string | null): RoleClass | null {
  if (!role) return null;
  if (role.includes('Tank')) return 'Tank';
  if (role.includes('Fighter')) return 'Fighter';
  if (role.includes('Reaper')) return 'Assassin';
  if (role.includes('Specialist')) return 'Specialist';
  if (role.includes('Caster')) return 'Caster';
  if (role.includes('Carry')) return 'Marksman';
  return null;
}
export const ROLE_NAMES: Record<string, Text> = {
  ADTank: text('AD tank', 'AD tenk'), APTank: text('AP tank', 'AP tenk'), HTank: text('Hybrid tank', 'Hibridni tenk'),
  ADFighter: text('AD fighter', 'AD fighter'), APFighter: text('AP fighter', 'AP fighter'), HFighter: text('Hybrid fighter', 'Hibridni fighter'),
  ADReaper: text('AD assassin', 'AD assassin'), APReaper: text('AP assassin', 'AP assassin'), HReaper: text('Hybrid assassin', 'Hibridni assassin'),
  ADCarry: text('AD marksman', 'AD marksman'), APCarry: text('AP marksman', 'AP marksman'), HCarry: text('Hybrid marksman', 'Hibridni marksman'),
  ADCaster: text('AD caster', 'AD caster'), APCaster: text('AP caster', 'AP caster'), HCaster: text('Hybrid caster', 'Hibridni caster'),
  ADSpecialist: text('AD specialist', 'AD specialist'), APSpecialist: text('AP specialist', 'AP specialist'), HSpecialist: text('Hybrid specialist', 'Hibridni specialist'),
};

// ------------------------------------------------------------------ stats

export type StatKey = 'ad' | 'ap' | 'as' | 'armor' | 'mr' | 'hp' | 'hpPct' | 'crit' | 'omnivamp' | 'manaRegen' | 'startMana' | 'amp' | 'durability' | 'manaGain';
export type ItemStats = Partial<Record<StatKey, number>>;
/** Hashed names in the files: shown on the item as Damage Amp and Durability. */
const AMP = '{1543aa48}', DURABILITY = '{cd951938}';
const HP_PCT: Record<string, string> = { TFT_Item_WarmogsArmor: 'BonusPercentHP', TFT_Item_RedBuff: 'BonusPercentHP', TFT_Item_BrambleVest: 'PercentMaxHP', TFT_Item_DragonsClaw: 'PercentMaxHP' };

export const keyOf = (i: ItemData): string => i.base ?? i.id;
/** Always-on stats. AD, attack speed, health %, omnivamp, amp and durability are fractions (0.15 = 15%). */
export function itemStats(i: ItemData): ItemStats {
  const v = i.vars, out: ItemStats = {};
  const put = (k: StatKey, x: number | undefined) => { if (x) out[k] = (out[k] ?? 0) + x; };
  put('ad', v.AD); put('ap', v.AP); put('as', v.AS === undefined ? undefined : v.AS / 100); put('armor', v.Armor); put('mr', v.MagicResist);
  put('hp', v.Health); put('crit', v.CritChance === undefined ? undefined : v.CritChance / 100); put('omnivamp', v.StatOmnivamp);
  put('manaRegen', v.ManaRegen); put('startMana', v.CombatStartMana); put('hpPct', HP_PCT[keyOf(i)] ? v[HP_PCT[keyOf(i)]!] : undefined);
  // Red Buff has two numbers for its amp; the plainly named one is used.
  put('amp', keyOf(i) === 'TFT_Item_RapidFireCannon' ? v.BonusDamage : v[AMP]); put('durability', v[DURABILITY]); put('manaGain', v.ManaPercIncrease);
  return out;
}
export const STAT_NAMES: Record<StatKey, { name: Text; pct: boolean }> = {
  ad: { name: text('Attack Damage', 'Attack Damage'), pct: true }, ap: { name: text('Ability Power', 'Ability Power'), pct: false }, as: { name: text('Attack Speed', 'Attack Speed'), pct: true },
  armor: { name: text('Armor', 'Armor'), pct: false }, mr: { name: text('Magic Resist', 'Magic Resist'), pct: false }, hp: { name: text('Health', 'Health'), pct: false }, hpPct: { name: text('Max Health', 'Max Health'), pct: true },
  crit: { name: text('Crit Chance', 'Crit Chance'), pct: true }, omnivamp: { name: text('Omnivamp', 'Omnivamp'), pct: true }, manaRegen: { name: text('Mana per second', 'Mana u sekundi'), pct: false }, startMana: { name: text('Starting Mana', 'Početna mana'), pct: false },
  amp: { name: text('Damage Amp', 'Damage Amp'), pct: true }, durability: { name: text('Durability', 'Durability'), pct: true }, manaGain: { name: text('Mana gained', 'Dobijena mana'), pct: true },
};

// ------------------------------------------------------------------ effects

export type EffectTag = 'shield' | 'heal' | 'sunder' | 'shred' | 'burn' | 'wound' | 'mana' | 'stacking' | 'damage' | 'precision' | 'cc_immunity' | 'resist' | 'untargetable';
export interface Effect { trust: Trust; tags: EffectTag[]; when: Text; note?: Text }
const always = text('All the time', 'Sve vrijeme');
const e = (trust: Trust, tags: EffectTag[], when: Text, note?: Text): Effect => ({ trust, tags, when, ...(note ? { note } : {}) });
const START = text('When the fight starts', 'Na početku borbe'), ATTACK = text('On attack', 'Na napad'), HIT = text('When it deals damage', 'Kad nanese štetu'), STRUCK = text('When it is hit', 'Kad primi udarac');
const hpAt = (n: number) => text(`Once, at ${n}% Health`, `Jednom, na ${n}% Health-a`), each = (s: string) => text(`Every ${s} s`, `Svakih ${s} s`);

/** What the simulator does with each completed item. Everything that is not here is not simulated. */
export const EFFECTS: Record<string, Effect> = {
  TFT_Item_AdaptiveHelm: e('verified', ['mana', 'resist'], always),
  TFT_Item_ArchangelsStaff: e('verified', ['stacking'], each('5')),
  TFT_Item_Bloodthirster: e('verified', ['shield', 'heal'], hpAt(40)),
  TFT_Item_BlueBuff: e('assumed', ['mana'], always, text('The 10% is taken from the bonus Attack Damage and Ability Power, not from the base.', 'Onih 10% se računa na bonus Attack Damage i Ability Power, a ne na osnovu.')),
  TFT_Item_BrambleVest: e('verified', ['damage', 'resist'], STRUCK),
  TFT_Item_Crownguard: e('assumed', ['shield'], START, text('The Ability Power comes after 8 seconds, also when the shield breaks sooner.', 'Ability Power stiže nakon 8 sekundi i kad shield pukne ranije.')),
  TFT_Item_Deathblade: e('verified', ['damage'], always),
  TFT_Item_DragonsClaw: e('verified', ['heal', 'resist'], each('2')),
  TFT_Item_FrozenHeart: e('verified', ['shield', 'mana'], hpAt(40)),
  TFT_Item_GargoyleStoneplate: e('verified', ['resist'], always),
  TFT_Item_GuardianAngel: e('assumed', ['heal', 'untargetable'], hpAt(60), text('The holder does nothing during the second it cannot be targeted.', 'Nosilac ne radi ništa tokom sekunde u kojoj ne može biti meta.')),
  TFT_Item_GuinsoosRageblade: e('verified', ['stacking'], each('1')),
  TFT_Item_HextechGunblade: e('verified', ['heal'], HIT),
  TFT_Item_InfinityEdge: e('verified', ['precision'], always),
  TFT_Item_IonicSpark: e('assumed', ['shred', 'damage'], text('Enemies within 2 hexes', 'Protivnici do 2 hexa'), text('The damage on a cast is limited to the same 2 hexes.', 'Šteta na sposobnost važi samo unutar ista 2 hexa.')),
  TFT_Item_JeweledGauntlet: e('verified', ['precision'], always),
  TFT_Item_LastWhisper: e('verified', ['sunder'], HIT),
  TFT_Item_Leviathan: e('verified', ['mana'], ATTACK),
  TFT_Item_MadredsBloodrazor: e('verified', ['damage'], always),
  TFT_Item_Morellonomicon: e('verified', ['burn', 'wound'], HIT),
  TFT_Item_NightHarvester: e('verified', ['resist'], always),
  TFT_Item_PowerGauntlet: e('verified', ['stacking', 'damage'], text('On a critical strike', 'Na kritični udarac')),
  TFT_Item_Quicksilver: e('assumed', ['cc_immunity', 'stacking'], START, text('The attack speed keeps stacking after the immunity ends.', 'Attack speed se skuplja i nakon što imunitet prođe.')),
  TFT_Item_RabadonsDeathcap: e('verified', ['damage'], always),
  TFT_Item_RapidFireCannon: e('assumed', ['burn', 'wound'], HIT, text('The files hold two values for its Damage Amp, 6% and 3%; 6% is used.', 'U fajlovima postoje dvije vrijednosti za Damage Amp, 6% i 3%; koristi se 6%.')),
  TFT_Item_RedBuff: e('assumed', ['burn', 'wound'], each('2'), text('It picks the closest enemy that is not burning yet.', 'Bira najbližeg protivnika koji još ne gori.')),
  TFT_Item_Redemption: e('verified', ['heal', 'resist'], each('1')),
  TFT_Item_RunaansHurricane: e('verified', ['stacking'], ATTACK),
  TFT_Item_SpearOfShojin: e('verified', ['mana'], ATTACK),
  TFT_Item_SpectralGauntlet: e('verified', ['sunder', 'resist'], text('Enemies within 2 hexes', 'Protivnici do 2 hexa')),
  TFT_Item_StatikkShiv: e('verified', ['shred'], HIT),
  TFT_Item_SteraksGage: e('assumed', ['shield'], hpAt(60), text('The shield shrinks evenly over its 4 seconds.', 'Shield se ravnomjerno smanjuje tokom 4 sekunde.')),
  TFT_Item_TitansResolve: e('verified', ['stacking', 'cc_immunity'], text('On attack and when it is hit', 'Na napad i kad primi udarac')),
  TFT_Item_UnstableConcoction: e('verified', ['heal', 'damage'], always),
  TFT_Item_WarmogsArmor: e('verified', ['resist'], always),
  TFT_Item_ThiefsGloves: e('unsupported', [], text('Each round', 'Svake runde'), text('It equips two random items, so there is nothing fixed to calculate.', 'Daje dva nasumična itema, pa nema šta stalno da se računa.')),
};
export const effectOf = (i: ItemData): Effect | null =>
  i.kind === 'component' ? e('verified', [], always) : i.kind === 'emblem' ? e('verified', [], always, text('It only adds the trait.', 'Samo dodaje trait.')) : (EFFECTS[keyOf(i)] ?? null);

// ------------------------------------------------------------------ rules

export type LoadoutProblem = { item: string; reason: Text };
export function loadoutProblems(set: TftSet, u: UnitData, items: string[], max = 3): LoadoutProblem[] {
  const out: LoadoutProblem[] = [];
  const list = items.map((id) => ({ id, d: set.item(id) }));
  if (items.length > max) out.push({ item: items[max]!, reason: text(`A champion holds ${max} items.`, `Šampion nosi ${max} itema.`) });
  list.forEach(({ id, d }, n) => {
    if (!d) return out.push({ item: id, reason: text('This item is not in the set.', 'Ovaj item nije u setu.') });
    if (keyOf(d) === 'TFT_Item_ThiefsGloves' && items.length > 1) out.push({ item: id, reason: text("Thief's Gloves takes all three slots.", "Thief's Gloves zauzima sva tri mjesta.") });
    if (d.unique && items.indexOf(id) !== n) out.push({ item: id, reason: text('A champion can hold only one of it.', 'Šampion može nositi samo jedan takav.') });
    if (d.kind === 'emblem' && d.traits.some((t) => u.traits.includes(t))) out.push({ item: id, reason: text('The champion already has this trait.', 'Šampion već ima taj trait.') });
    return undefined;
  });
  return out;
}

export interface Fit { item: string; fit: 'recommended' | 'works' | 'weak'; good: Text[]; bad: Text[] }
/**
 * How an item fits a champion, from facts only: Riot's own item list of the role and what the ability
 * scales with. No win rates. `role` replaces a role that is not public yet.
 */
export function itemFit(set: TftSet, u: UnitData, i: ItemData, role: string | null = u.role): Fit {
  const good: Text[] = [], bad: Text[] = [], s = itemStats(i), scales = u.ability?.scales ?? [], cls = roleClass(role);
  const listed = role !== null && (set.data.roleItems[role] ?? []).includes(i.id);
  if (listed) good.push(text(`On Riot's item list for ${ROLE_NAMES[role]?.en ?? role}.`, `Na Riotovoj listi itema za ulogu ${ROLE_NAMES[role]?.sr ?? role}.`));
  if (u.ability) {
    if (s.ap) (scales.includes('AP') ? good : bad).push(scales.includes('AP') ? text('The ability scales with Ability Power.', 'Sposobnost raste sa Ability Power.') : text('The ability does not scale with Ability Power.', 'Sposobnost ne raste sa Ability Power.'));
    if (s.ad && s.ad >= 0.3) (scales.includes('AD') ? good : bad).push(scales.includes('AD') ? text('The ability scales with Attack Damage.', 'Sposobnost raste sa Attack Damage.') : text('Only the basic attacks use the Attack Damage.', 'Attack Damage koriste samo osnovni napadi.'));
    if ((s.armor || s.mr) && (scales.includes('Armor') || scales.includes('MR'))) good.push(text('The ability scales with resists.', 'Sposobnost raste sa otpornostima.'));
    if ((s.hp || s.hpPct) && scales.includes('Health')) good.push(text('The ability scales with maximum Health.', 'Sposobnost raste sa maksimalnim Health-om.'));
  }
  if (i.kind === 'emblem') {
    if (i.traits.some((t) => u.traits.includes(t))) bad.push(text('The champion already has this trait.', 'Šampion već ima taj trait.'));
    else good.push(text('Adds a trait.', 'Dodaje trait.'));
  }
  const tanky = (s.armor ?? 0) + (s.mr ?? 0) >= 40 || (s.hp ?? 0) >= 400;
  if (tanky && (cls === 'Caster' || cls === 'Marksman')) bad.push(text('Mostly defense on a champion that stands in the back.', 'Uglavnom odbrana na šampionu koji stoji pozadi.'));
  if (cls === 'Tank' && !tanky && !listed && (s.ad || (s.crit ?? 0) >= 0.3)) bad.push(text('Offense on a tank.', 'Napad na tenku.'));
  return { item: i.id, good, bad, fit: listed ? 'recommended' : bad.length > good.length ? 'weak' : 'works' };
}

export interface Alternative { item: string; shared: Text[] }
/** Replacements: the same job (effect tags, then stats) and at least as good a fit. */
export function alternatives(set: TftSet, u: UnitData, id: string, role: string | null = u.role, count = 3): Alternative[] {
  const from = set.item(id);
  if (!from) return [];
  const tags = effectOf(from)?.tags ?? [], stats = Object.keys(itemStats(from)) as StatKey[];
  const rank = { recommended: 2, works: 1, weak: 0 };
  const base = itemFit(set, u, from, role);
  return set.data.items.filter((i) => i.kind === from.kind && i.id !== id)
    .map((i) => {
      const t = (effectOf(i)?.tags ?? []).filter((x) => tags.includes(x)), s = (Object.keys(itemStats(i)) as StatKey[]).filter((x) => stats.includes(x));
      return { i, t, s, fit: itemFit(set, u, i, role), score: t.length * 2 + s.length };
    })
    .filter((x) => x.score > 0 && rank[x.fit.fit] >= Math.min(1, rank[base.fit]))
    .sort((a, b) => rank[b.fit.fit] - rank[a.fit.fit] || b.score - a.score || a.i.name.localeCompare(b.i.name))
    .slice(0, count)
    .map((x) => ({ item: x.i.id, shared: [...x.t.map((t) => TAG_NAMES[t]), ...x.s.map((s) => STAT_NAMES[s].name)] }));
}
export const TAG_NAMES: Record<EffectTag, Text> = {
  shield: text('Shield', 'Shield'), heal: text('Healing', 'Liječenje'), sunder: text('Sunder', 'Sunder'), shred: text('Shred', 'Shred'), burn: text('Burn', 'Burn'), wound: text('Wound', 'Wound'), mana: text('Mana', 'Mana'),
  stacking: text('Grows during the fight', 'Raste tokom borbe'), damage: text('Extra damage', 'Dodatna šteta'), precision: text('Precision', 'Precision'), cc_immunity: text('Crowd control immunity', 'Imunitet na crowd control'), resist: text('Durability', 'Izdržljivost'), untargetable: text('Untargetable', 'Ne može biti meta'),
};

// ------------------------------------------------------------------ a champion with items

export interface Sheet { hp: number; ad: number; bonusAd: number; ap: number; armor: number; mr: number; as: number; crit: number; critDamage: number; omnivamp: number; manaRegen: number; manaGain: number; mana: number; startMana: number; amp: number; durability: number; range: number; precision: number; dps: number; ehpPhysical: number; ehpMagic: number }
/** Star level: Health x1.8 and Attack Damage x1.5 for each star. */
export const starHp = (hp: number, stars: number): number => hp * 1.8 ** (stars - 1);
export const starAd = (ad: number, stars: number): number => ad * 1.5 ** (stars - 1);
export const mitigated = (resist: number): number => 100 / (100 + Math.max(0, resist));

/** Stats at the start of a fight, before traits. Null when the set has no public champion stats. */
export function sheet(set: TftSet, u: UnitData, stars: number, items: string[]): Sheet | null {
  if (!u.stats) return null;
  const b = u.stats, t: Record<StatKey, number> = { ad: 0, ap: 0, as: 0, armor: 0, mr: 0, hp: 0, hpPct: 0, crit: 0, omnivamp: 0, manaRegen: 0, startMana: 0, amp: 0, durability: 0, manaGain: 0 };
  let keep = 1;
  const cls = roleClass(u.role);
  for (const id of items) {
    const i = set.item(id);
    if (!i) continue;
    for (const [k, v] of Object.entries(itemStats(i))) {
      if (k === 'durability') keep *= 1 - v; else t[k as StatKey] += v;
    }
    if (id === 'TFT_Item_AdaptiveHelm') {
      if (cls === 'Tank' || cls === 'Fighter') { t.armor += i.vars.FrontlineResists!; t.mr += i.vars.FrontlineResists!; } else { t.ad += i.vars.BacklineADAP! / 100; t.ap += i.vars.BacklineADAP!; }
    }
  }
  for (const id of items) if (id === 'TFT_Item_BlueBuff') { const f = 1 + set.item(id)!.vars.ModifiedADAP!; t.ad *= f; t.ap *= f; }
  const precision = items.filter((i) => EFFECTS[i]?.tags.includes('precision')).length;
  const hp = (starHp(b.hp, stars) + t.hp) * (1 + t.hpPct);
  const rawCrit = b.crit + t.crit;
  const crit = Math.min(1, rawCrit), critDamage = b.critDamage + Math.max(0, rawCrit - 1) / 2;
  const ad = starAd(b.ad, stars) * (1 + t.ad), as = Math.min(5, b.as * (1 + t.as)), amp = t.amp + Math.max(0, precision - 1) * 0.1;
  const armor = b.armor + t.armor, mr = b.mr + t.mr;
  return {
    hp, ad, bonusAd: t.ad, ap: 100 + t.ap, armor, mr, as, crit, critDamage, omnivamp: t.omnivamp, manaRegen: t.manaRegen + (cls === 'Caster' ? 2 : 0), manaGain: 1 + t.manaGain,
    mana: b.mana, startMana: b.startMana + t.startMana, amp, durability: 1 - keep, range: b.range, precision,
    dps: ad * as * (1 + crit * (critDamage - 1)) * (1 + amp), ehpPhysical: hp / mitigated(armor) / keep, ehpMagic: hp / mitigated(mr) / keep,
  };
}
