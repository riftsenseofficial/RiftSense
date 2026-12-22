/**
 * Builds one versioned data file for RiftSense Theory from Riot's own game files.
 *
 *   node scripts/theory/build-patch.mjs 16.24 [cacheFolder]
 *
 * Sources: the game files that CommunityDragon unpacks per patch (numbers and formulas the game
 * itself uses) and Data Dragon of the same patch (shop, names, maps). Nothing is typed by hand:
 * a value that is not in these files is not in the output. Where the two disagree the game file
 * is used and the difference is listed under `conflicts`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [patch, cacheArg] = process.argv.slice(2);
if (!/^\d+\.\d+$/.test(patch ?? '')) throw new Error('Usage: build-patch.mjs <patch, e.g. 16.24> [cacheFolder]');
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '../../src/intelligence/theory/patches');
const cache = join(cacheArg ?? '/tmp/riftsense-theory', patch);
mkdirSync(cache, { recursive: true });

/** Champions whose abilities are exported (the ones with an implemented kit). */
const KITS = ['Nocturne', 'Volibear', 'Kayn', 'MasterYi', 'Naafiri', 'Warwick', 'Jax', 'Diana', 'Viego', 'JarvanIV', 'Trundle', 'XinZhao', 'Vi'];

/** Effect values that a kit needs although no text or formula of the spell names them. */
const UNNAMED = { JarvanIVGoldenAegis: [4] }; // shield duration

async function get(url, name) {
  const file = join(cache, name);
  if (!existsSync(file)) {
    for (let i = 0; ; i++) {
      const r = await fetch(url).catch((e) => ({ ok: false, status: String(e) }));
      if (r.ok) { writeFileSync(file, Buffer.from(await r.arrayBuffer())); break; }
      if (i === 3) throw new Error(`${url}: ${r.status}`);
      await new Promise((f) => setTimeout(f, 1000 * 2 ** i));
    }
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}
const CD = `https://raw.communitydragon.org/${patch}`;
const versions = await (await fetch('https://ddragon.leagueoflegends.com/api/versions.json')).json();
const ddv = versions.find((v) => v.startsWith(patch + '.'));
if (!ddv) throw new Error(`Data Dragon has no ${patch}`);
const DD = `https://ddragon.leagueoflegends.com/cdn/${ddv}/data/en_US`;

const meta = await get(`${CD}/content-metadata.json`, 'meta.json');
const strings = await get(`${CD}/game/en_us/data/menu/en_us/lol.stringtable.json`, 'strings.json');
const S = strings.entries ?? strings;
const itemBin = await get(`${CD}/game/items.cdtb.bin.json`, 'items.json');
const perkBin = await get(`${CD}/game/perks.cdtb.bin.json`, 'perks.json');
const perkText = await get(`${CD}/plugins/rcp-be-lol-game-data/global/default/v1/perks.json`, 'perktext.json');
const perkStyles = await get(`${CD}/plugins/rcp-be-lol-game-data/global/default/v1/perkstyles.json`, 'perkstyles.json');
const ddItems = (await get(`${DD}/item.json`, 'dd_item.json')).data;
const ddChamps = (await get(`${DD}/champion.json`, 'dd_champion.json')).data;

const conflicts = [];
/** Game files store 32-bit floats: 0.35 is 0.3499999940395355. */
const num = (x) => (typeof x === 'number' ? Number(x.toPrecision(6)) : 0);
const base = (o) => num(o && typeof o === 'object' ? o.baseValue : o);

// ------------------------------------------------------------------ formulas

/** Stat numbers of the game's formula parts, each confirmed by at least one tooltip (see docs/COMBAT_FORMULAS.md). */
const STAT = { 0: 'ap', 1: 'armor', 2: 'ad', 4: 'bonusAs', 6: 'mr', 7: 'ms', 8: 'critChance', 9: 'critDamage', 12: 'hp', 29: 'lethality' };
const FORM = { 0: 'total', 1: 'base', 2: 'bonus' };
const stat = (e) => {
  const s = STAT[e.mStat ?? 0];
  return s ? { s, f: FORM[e.mStatFormula ?? 0] } : null;
};
const unknown = (e) => ({ k: 'unknown', type: String(e?.__type ?? typeof e), stat: e?.mStat });
function part(e) {
  if (!e || typeof e !== 'object') return unknown(e);
  const st = stat(e);
  switch (e.__type) {
    case 'NumberCalculationPart': return { k: 'n', v: num(e.mNumber) };
    case 'NamedDataValueCalculationPart': return { k: 'v', v: e.mDataValue };
    case 'StatByCoefficientCalculationPart': return st ? { k: 's', ...st, c: { k: 'n', v: num(e.mCoefficient) } } : unknown(e);
    case 'StatByNamedDataValueCalculationPart': return st ? { k: 's', ...st, c: { k: 'v', v: e.mDataValue } } : unknown(e);
    case 'StatBySubPartCalculationPart': return st ? { k: 's', ...st, c: part(e.mSubpart) } : unknown(e);
    case 'ByCharLevelInterpolationCalculationPart':
      return { k: 'lvl', a: num(e.mStartValue), b: num(e.mEndValue), ...(e.mScaleByStatProgressionMultiplier ? { curve: true } : {}) };
    // Unnamed in the unpacked files. Same meaning as the part above, with named values:
    // Kayn's older pair 18.823 + 1.1777 per level gives exactly its 20% -> 40% over levels 1-18.
    case '{ee18a47b}': return { k: 'lvlv', a: e.StartDataValue, b: e.EndDataValue };
    case 'ByCharLevelBreakpointsCalculationPart':
      return { k: 'bp', a: num(e.mLevel1Value), per: num(e.mInitialBonusPerLevel ?? 0), at: (e.mBreakpoints ?? []).map((b) => [b.mLevel, num(b.mBonusPerLevelAtAndAfter ?? 0), num(b.mAdditionalBonusAtThisLevel ?? 0)]) };
    case 'SumOfSubPartsCalculationPart': return { k: '+', p: e.mSubparts.map(part) };
    case 'ProductOfSubPartsCalculationPart': return { k: '*', p: [part(e.mPart1), part(e.mPart2)] };
    // Older abilities number their values instead of naming them.
    case 'EffectValueCalculationPart': return { k: 'v', v: `Effect${e.mEffectIndex}` };
    case '{f3cbe7b2}': return { k: 'ref', v: e.mSpellCalculationKey };
    default: return unknown(e);
  }
}
function calc(e) {
  if (e.__type === 'GameCalculationModified') return { parts: [{ k: 'ref', v: e.mModifiedGameCalculation }], mult: part(e.mMultiplier) };
  if (!e.mFormulaParts) return { parts: [unknown(e)] };
  return {
    parts: e.mFormulaParts.map(part),
    ...(e.mMultiplier ? { mult: part(e.mMultiplier) } : {}),
    ...(e.mRangedMultiplier ? { ranged: part(e.mRangedMultiplier) } : {}),
  };
}
const calcs = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => k !== 'ChampRange').map(([k, v]) => [k, calc(v)]));

/** The shape of a mechanic without its numbers. A new patch that changes the shape needs a human look. */
function signature(text, valueNames, calculations) {
  const shape = JSON.stringify(calculations, (k, v) => (typeof v === 'number' && k !== '0' ? '#' : v));
  const t = String(text ?? '').replace(/<[^>]+>/g, '').replace(/\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
  return createHash('sha256').update([t, [...valueNames].sort().join(), shape].join('|')).digest('hex').slice(0, 12);
}
/** Follows {{ key }} includes one level at a time, so a changed sub-text changes the signature too. */
function textOf(key, depth = 0) {
  const raw = S[String(key ?? '').toLowerCase()] ?? '';
  if (depth > 3) return raw;
  return raw.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, k) => textOf(k.replace(/@f1@/g, '0'), depth + 1) || k);
}

// ------------------------------------------------------------------ champions

const champions = {};
const kits = {};
for (const [id, c] of Object.entries(ddChamps)) {
  const l = id.toLowerCase();
  const bin = await get(`${CD}/game/data/characters/${l}/${l}.bin.json`, `c_${l}.json`);
  const r = Object.entries(bin).find(([k, v]) => v?.__type === 'CharacterRecord' && k.toLowerCase() === `characters/${l}/characterrecords/root`)?.[1];
  if (!r) { conflicts.push({ what: `${c.name}: no character record in the game files`, game: null, ddragon: null }); continue; }
  const res = r.primaryAbilityResource ?? {};
  // Resource names are hashed in the unpacked files; the values are matched against Data Dragon below.
  const s = {
    hp: base(r.baseHPModifiable), hpG: base(r.hpPerLevelModifiable),
    ad: base(r.baseDamageModifiable), adG: base(r.damagePerLevelModifiable),
    armor: base(r.baseArmorModifiable), armorG: base(r.armorPerLevelModifiable),
    mr: base(r.baseMR), mrG: base(r.mrPerLevel),
    as: base(r.attackSpeedModifiable), asRatio: base(r.attackSpeedRatioModifiable) || base(r.attackSpeedModifiable), asG: base(r.attackSpeedPerLevelModifiable),
    hpReg: base(r.baseStaticHPRegenModifiable) * 5, hpRegG: base(r.hpRegenPerLevelModifiable) * 5,
    ms: base(r.baseMoveSpeedModifiable), range: base(r.attackRangeModifiable), crit: num(r.critDamageMultiplier ?? 0),
  };
  for (const k of ['hpReg', 'hpRegG']) s[k] = Number(s[k].toFixed(3));
  const d = c.stats;
  const dd = { hp: d.hp, hpG: d.hpperlevel, ad: d.attackdamage, adG: d.attackdamageperlevel, armor: d.armor, armorG: d.armorperlevel, mr: d.spellblock, mrG: d.spellblockperlevel, as: d.attackspeed, asG: d.attackspeedperlevel, ms: d.movespeed, range: d.attackrange };
  for (const [k, v] of Object.entries(dd)) if (Math.abs((s[k] ?? 0) - v) > 0.011) conflicts.push({ what: `${c.name} ${k}`, game: s[k] ?? null, ddragon: v });
  s.mp = d.mp; s.mpG = d.mpperlevel; s.mpReg = d.mpregen; s.mpRegG = d.mpregenperlevel;
  // Wind-up share of one attack: cast / total time where given, else the game's 0.3 plus the champion's offset.
  const a = r.basicAttack ?? {};
  const off = a.mAttackDelayCastOffsetPercent ?? a.AttackDelayCastOffsetPercent;
  const windup = a.mAttackCastTime && a.mAttackTotalTime ? a.mAttackCastTime / a.mAttackTotalTime : off != null ? 0.3 + off : null;
  champions[id] = { key: Number(c.key), name: c.name, resource: c.partype || 'None', tags: c.tags, windup: windup == null ? null : Number(windup.toFixed(4)), ...s };

  if (!KITS.includes(id)) continue;
  const detail = (await get(`${DD}/champion/${id}.json`, `dd_${l}.json`)).data[id];
  const spells = {};
  for (const [k, v] of Object.entries(bin)) {
    const m = v?.__type === 'SpellObject' ? v.mSpell : null;
    const dv = m?.DataValues ?? m?.mDataValues;
    if (!m || (!dv && !m.mSpellCalculations)) continue;
    const name = k.split('/').pop();
    if (name.startsWith('{')) continue;
    const values = Object.fromEntries((dv ?? []).map((e) => [e.name ?? e.mName, (e.values ?? e.mValues ?? []).map(num)]).filter(([, x]) => x.length));
    const c2 = calcs(m.mSpellCalculations);
    const loc = m.mClientData?.mTooltipData?.mLocKeys ?? {};
    const text = [loc.keyTooltip, loc.keyTooltipExtended, loc.keyTooltipExtendedBelowLine].map((x) => textOf(x)).join(' ');
    const used = new Set([...`${text} ${JSON.stringify(c2)}`.matchAll(/Effect(\d+)(?:Amount|")/g)].map((x) => Number(x[1])).concat(UNNAMED[name] ?? []));
    for (const i of [...used].sort((a, b) => a - b)) { const list = m.mEffectAmount?.[i - 1]?.value; if (list) values[`Effect${i}`] = list.map(num); }
    if (m.mAmmoRechargeTime && m.mMaxAmmo) { values.MaxAmmo = m.mMaxAmmo.map(num); values.AmmoRechargeTime = m.mAmmoRechargeTime.map(num); }
    spells[name] = {
      cd: (m.cooldownTime ?? []).map(num), cost: (m.mana ?? []).map(num),
      castTime: m.mCastTime != null ? num(m.mCastTime) : null, castTimeOld: m.spellCastTime != null ? num(m.spellCastTime) : null,
      channel: m.mChannelDuration ? num(m.mChannelDuration[0]) : null,
      values, calcs: c2, sig: signature(text, Object.keys(values), c2),
    };
  }
  const order = r.spellNames.map((x) => x.split('/').pop());
  const slots = {};
  'QWER'.split('').forEach((slot, i) => {
    const key = Object.keys(spells).find((x) => x.toLowerCase() === order[i].toLowerCase());
    const e = detail.spells[i];
    slots[slot] = { spell: key ?? null, name: e.name, maxRank: e.maxrank, icon: e.image.full };
    if (!key) return;
    const sp = spells[key];
    for (let rank = 1; rank <= e.maxrank; rank++) {
      if (sp.cd.length && Math.abs((sp.cd[rank] ?? 0) - e.cooldown[rank - 1]) > 0.01) conflicts.push({ what: `${c.name} ${slot} cooldown, rank ${rank}`, game: sp.cd[rank] ?? null, ddragon: e.cooldown[rank - 1] });
      if (sp.cost.length && Math.abs((sp.cost[rank - 1] ?? 0) - e.cost[rank - 1]) > 0.01) conflicts.push({ what: `${c.name} ${slot} cost, rank ${rank}`, game: sp.cost[rank - 1] ?? null, ddragon: e.cost[rank - 1] });
    }
  });
  kits[id] = { slots, passive: { name: detail.passive.name, icon: detail.passive.image.full, spell: r.passiveSpell ?? null }, spells };
}

// ------------------------------------------------------------------ items

const ITEM_STATS = {
  mFlatPhysicalDamageMod: 'ad', mFlatMagicDamageMod: 'ap', mPercentAttackSpeedMod: 'as', mFlatHPPoolMod: 'hp', mFlatArmorMod: 'armor', mFlatSpellBlockMod: 'mr',
  mFlatCritChanceMod: 'critChance', mFlatCritDamageMod: 'critDamage', mAbilityHasteMod: 'haste', mPercentLifeStealMod: 'lifesteal', PercentOmnivampMod: 'omnivamp',
  PhysicalLethality: 'lethality', mPercentArmorPenetrationMod: 'armorPen', mFlatMagicPenetrationMod: 'magicPenFlat', mPercentMagicPenetrationMod: 'magicPen',
  flatMPPoolMod: 'mana', mPercentBaseHPRegenMod: 'hpRegen', percentBaseMPRegenMod: 'manaRegen', mFlatMovementSpeedMod: 'ms', mPercentMovementSpeedMod: 'msPct',
  mPercentTenacityItemMod: 'tenacity', mPercentHealingAmountMod: 'healPower', mPercentSlowResistMod: 'slowResist',
};
const IGNORED = new Set(['itemID', 'maxStack', 'price', 'epicness', 'sellBackModifier', 'ShopOrderPriority', 'LastMajorChangeMajorPatchVersion', 'LastMajorChangeMinorPatchVersion', 'mRequiredLevel', 'mItemVOGroup']);
const items = {};
const groupKeys = new Set();
for (const [id, it] of Object.entries(ddItems)) {
  const v = itemBin[`Items/${id}`];
  // Guardian items carry the map 11 flag because of Swiftplay; the normal Rift shop does not sell them.
  if (v?.mItemGroups?.includes('Items/ItemGroups/GuardianItems')) continue;
  if (!v || !it.maps['11'] || !it.gold.purchasable || it.inStore === false || it.requiredChampion || it.requiredAlly || it.hideFromAll) continue;
  if (it.consumed || it.tags.includes('Consumable') || it.tags.includes('Trinket') || it.gold.total <= 0) continue;
  if (Number(id) >= 10000) continue; // copies of items for other modes
  const stats = {};
  const otherStats = [];
  for (const [k, x] of Object.entries(v)) {
    if (typeof x !== 'number' || !x || IGNORED.has(k)) continue;
    if (ITEM_STATS[k]) stats[ITEM_STATS[k]] = num(x);
    else otherStats.push(k);
  }
  const values = Object.fromEntries((v.mDataValues ?? []).map((e) => [e.mName, num(e.mValue)]));
  const c2 = calcs(v.mItemCalculations);
  const text = (it.description.split('</stats>')[1] ?? '').replace(/<\/mainText>/g, '');
  const plain = text.replace(/<br>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const groups = (v.mItemGroups ?? []).filter((g) => !g.endsWith('/Default'));
  groups.forEach((g) => groupKeys.add(g));
  items[id] = {
    name: it.name, total: it.gold.total, base: it.gold.base, from: (it.from ?? []).map(Number), into: (it.into ?? []).map(Number), depth: it.depth ?? 1,
    boots: it.tags.includes('Boots'), stats, values, calcs: c2, groups, text: plain,
    ...(otherStats.length ? { otherStats } : {}),
    ...(v.mRequiredBuffCurrencyName ? { needs: v.mRequiredBuffCurrencyName } : {}),
    ...(v.mRequiredPurchaseIdentities?.length ? { only: v.mRequiredPurchaseIdentities } : {}),
    ...(v.mRequiredChampion ? { champion: v.mRequiredChampion } : {}),
    sig: signature(textOf(`item_${id}_tooltip`) + ' ' + plain, Object.keys(values), c2),
  };
}
/** Items in one group: how many a player may own. Groups without a limit (cooldown sharing only) are left out. */
const groups = {};
for (const g of groupKeys) if (itemBin[g]?.mMaxGroupOwnable) groups[g] = itemBin[g].mMaxGroupOwnable;
for (const it of Object.values(items)) it.unique = it.groups.some((g) => groups[g] === 1);
for (const it of Object.values(items)) it.groups = it.groups.filter((g) => groups[g]).filter((g) => groups[g] > 1 || Object.values(items).filter((o) => o.groups.includes(g)).length > 1);

// ------------------------------------------------------------------ runes

const text = new Map(perkText.map((p) => [p.id, p]));
const perk = new Map(Object.values(perkBin).filter((v) => v?.__type === 'Perk').map((v) => [v.mPerkId, v]));
const find = (o, key) => {
  if (!o || typeof o !== 'object') return null;
  if (key in o) return o[key];
  for (const x of Object.values(o)) { const z = find(x, key); if (z) return z; }
  return null;
};
const runes = {};
const styles = perkStyles.styles.map((st) => ({
  id: st.id, name: st.name,
  keystones: st.slots.find((x) => x.type === 'kKeyStone').perks,
  rows: st.slots.filter((x) => x.type === 'kMixedRegularSplashable').map((x) => x.perks),
}));
const shards = perkStyles.styles[0].slots.filter((x) => x.type === 'kStatMod').map((x) => x.perks);
for (const id of new Set([...styles.flatMap((s) => [...s.keystones, ...s.rows.flat()]), ...shards.flat()])) {
  const t = text.get(id);
  const p = perk.get(id);
  if (!t) continue;
  const values = Object.fromEntries(Object.entries(find(p?.mScript, 'mEffectAmount') ?? {}).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, num(v)]));
  const c2 = calcs(find(p?.mScript, 'mCalculations'));
  runes[id] = { name: t.name, icon: t.iconPath.replace('/lol-game-data/assets/', '').toLowerCase(), values, calcs: c2, text: t.longDesc.replace(/<br>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(), sig: signature(t.longDesc, Object.keys(values), c2) };
}

// Data Dragon lists 0 attack damage per level for every champion: one known gap, not 170 findings.
const adG = conflicts.filter((c) => c.what.endsWith(' adG') && c.ddragon === 0);
if (adG.length > 100) {
  for (const c of adG) conflicts.splice(conflicts.indexOf(c), 1);
  conflicts.push({ what: `Attack damage per level of ${adG.length} champions`, game: null, ddragon: 0 });
}

for (const g of Object.keys(groups)) if (!Object.values(items).some((i) => i.groups.includes(g))) delete groups[g];
const out = { format: 1, patch, gameVersion: meta.version, ddragon: ddv, champions, kits, items, groups, runes, styles, shards, conflicts };
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, `${patch}.json`), JSON.stringify(out) + '\n');
console.log(`${patch}: ${Object.keys(champions).length} champions, ${Object.keys(kits).length} kits, ${Object.keys(items).length} items, ${Object.keys(runes).length} runes, ${conflicts.length} differences`);
