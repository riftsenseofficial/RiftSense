/**
 * The parts of the League of Legends knowledge that the build simulator does not use: summoner spells,
 * jungle camps, objectives, experience, respawn time, base gold and icons. Same rules as the other
 * builders: a number comes from the game file or is not there, and what is only in the game's compiled
 * scripts is listed under `pending`.
 */
import { base, calcs, download, num, plain, signature, textReader } from './files.mjs';

/** Folder of the monster in the game files, name shown to a person. */
const CAMPS = { sru_blue: 'Blue Sentinel', sru_red: 'Red Brambleback', sru_gromp: 'Gromp', sru_krug: 'Ancient Krug', sru_krugmini: 'Krug', sru_krugminimini: 'Mini Krug', sru_murkwolf: 'Greater Murk Wolf', sru_murkwolfmini: 'Murk Wolf', sru_razorbeak: 'Crimson Raptor', sru_razorbeakmini: 'Raptor', sru_crab: 'Scuttle Crab' };
const OBJECTIVES = { sru_dragon_air: 'Cloud Drake', sru_dragon_chemtech: 'Chemtech Drake', sru_dragon_earth: 'Mountain Drake', sru_dragon_fire: 'Infernal Drake', sru_dragon_hextech: 'Hextech Drake', sru_dragon_water: 'Ocean Drake', sru_dragon_elder: 'Elder Dragon', sru_horde: 'Voidgrub', sru_riftherald: 'Rift Herald', sru_baron: 'Baron Nashor', sru_atakhan: 'Atakhan' };

const RECORD = {
  hp: 'baseHPModifiable', hpPerLevel: 'hpPerLevelModifiable', ad: 'baseDamageModifiable', armor: 'baseArmorModifiable', armorPerLevel: 'armorPerLevelModifiable', mr: 'baseMR', mrPerLevel: 'mrPerLevel',
  attackSpeed: 'attackSpeedModifiable', moveSpeed: 'baseMoveSpeedModifiable', range: 'attackRangeModifiable', xp: 'expGivenOnDeath', gold: 'goldGivenOnDeath', teamXp: 'globalExpGivenOnDeath', teamGold: 'globalGoldGivenOnDeath',
};
/** The record used on Summoner's Rift, with only the numbers the file states. */
export function monsterRecord(bin, folder) {
  const r = Object.entries(bin).find(([k, v]) => v?.__type === 'CharacterRecord' && k.toLowerCase() === `characters/${folder}/characterrecords/root`)?.[1];
  if (!r) return null;
  const stats = {};
  for (const [k, field] of Object.entries(RECORD)) if (r[field] !== undefined) stats[k] = base(r[field]);
  return stats;
}
/** Names and fingerprints only: what an ability of a monster does is never read out of the data. */
export const monsterSignature = (bin) => signature('', Object.entries(bin).filter(([, v]) => v?.__type === 'SpellObject').map(([k, v]) => `${k.split('/').pop()}(${(v.mSpell?.DataValues ?? []).map((d) => d.name).sort().join()})`), {});

export function experience(mode, map) {
  const pick = (k) => (typeof mode[k] === 'string' ? map[mode[k]] : null);
  const curve = pick('mExperienceCurveData'), death = pick('mDeathTimes'), share = pick('mExperienceModData');
  if (!curve?.mExperienceRequiredPerLevel?.length || !death?.mTimeDeadPerLevel?.length) throw new Error('The map file has no experience curve or respawn times');
  const gold = (mode.Configs ?? []).map((k) => map[k]).find((c) => Array.isArray(c?.BaseGold));
  return {
    /** Total experience needed for level 2, 3, ... */
    total: curve.mExperienceRequiredPerLevel.map(num), kill: (curve.mExperienceGrantedForKillPerLevel ?? []).map(num), minionShare: (share?.mPlayerMinionSplitXp ?? []).map(num),
    respawn: { seconds: death.mTimeDeadPerLevel.map(num), scalingFrom: num(death.mScalingStartTime), scalingEvery: num(death.mScalingIncrementTime), scalingCap: num(death.mScalingPercentCap), points: (death.mScalingPoints ?? []).map((p) => ({ from: num(p.mStartTime), increase: num(p.mPercentIncrease) })) },
    killGold: gold ? { perLevel: gold.BaseGold.map(num), firstBlood: num(gold.FirstBloodBonus) } : null,
  };
}
export function summonerSpells(list, shared, textOf) {
  const out = {};
  for (const s of Object.values(list)) {
    if (!s.modes.includes('CLASSIC')) continue;
    const m = shared[`Shared/Spells/${s.id}`]?.mSpell;
    const values = Object.fromEntries((m?.DataValues ?? []).map((d) => [d.name, num(d.values?.[1] ?? d.values?.[0])]));
    const c = calcs(m?.mSpellCalculations);
    (m?.mEffectAmount ?? []).forEach((e, i) => { if (e.value?.some(Boolean)) values[`Effect${i + 1}`] = num(e.value[1] ?? e.value[0]); });
    out[s.id] = { key: Number(s.key), name: s.name, level: s.summonerLevel, cooldown: num(m?.cooldownTime?.[1] ?? s.cooldown[0]), range: num(m?.castRange?.[1] ?? s.range?.[0]), values, calcs: c, text: plain(s.tooltip), sig: signature(`${textOf(m?.mClientData?.mTooltipData?.mLocKeys?.keyTooltip)} ${s.tooltip}`, Object.keys(values), c) };
  }
  return out;
}

/** Content hash of every icon, read from the headers: a changed picture is found without downloading any. */
export async function iconHashes(ddv, files, { head = headTag, parallel = 24 } = {}) {
  const out = {}, queue = [...new Set(files)].sort();
  await Promise.all(Array.from({ length: parallel }, async () => { for (let f; (f = queue.shift()) !== undefined;) { const t = await head(`https://ddragon.leagueoflegends.com/cdn/${ddv}/img/${f}`); if (t) out[f] = t; } }));
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}
async function headTag(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(20_000) });
      if (r.status === 403 || r.status === 404) return null;
      const t = r.headers.get('etag')?.replace(/^W\//, '').replaceAll('"', '');
      if (r.ok && t) return t.slice(0, 12);
    } catch { /* tried again */ }
    await new Promise((f) => setTimeout(f, 500 * 2 ** i));
  }
  throw new Error(`Icon could not be checked: ${url}`);
}

export async function buildExtras({ get, CD, DD, ddv, theory }) {
  const [summoner, shared, map, strings] = [await get(`${DD}/summoner.json`, 'dd_summoner.json'), await get(`${CD}/game/shared.cdtb.bin.json`, 'shared.json'), await get(`${CD}/game/data/maps/shipping/map11/map11.bin.json`, 'map11.json'), await get(`${CD}/game/en_us/data/menu/en_us/lol.stringtable.json`, 'strings.json')];
  const pending = [];
  const monsters = async (list, kind) => {
    const out = {};
    for (const [folder, name] of Object.entries(list)) {
      const bin = await get(`${CD}/game/data/characters/${folder}/${folder}.bin.json`, `c_${folder}.json`).catch((e) => { if (e.status === 404) return null; throw e; });
      const stats = bin && monsterRecord(bin, folder);
      if (!stats) { pending.push({ id: `lol:${kind}:${folder}`, reason: `${name} is not in the game files of this patch.` }); continue; }
      out[folder] = { name, stats, sig: monsterSignature(bin) };
    }
    return out;
  };
  const spells = summonerSpells(summoner.data, shared, textReader(strings.entries ?? strings));
  const jungle = await monsters(CAMPS, 'jungle'), objectives = await monsters(OBJECTIVES, 'objective');
  const files = [
    ...Object.values((await get(`${DD}/champion.json`, 'dd_champion.json')).data).map((c) => `champion/${c.image.full}`),
    ...Object.keys(theory.items).map((i) => `item/${i}.png`), ...Object.keys(spells).map((s) => `spell/${s}.png`),
    ...Object.values(theory.kits).flatMap((k) => [`passive/${k.passive.icon}`, ...Object.values(k.slots).map((s) => `spell/${s.icon}`)]),
  ];
  pending.push(
    { id: 'lol:timers', reason: 'Spawn and respawn times of camps and objectives are only in the compiled scripts of the game.' },
    { id: 'lol:buffs', reason: 'What the buffs of dragons, Baron, Rift Herald, Atakhan and the jungle buffs do is only in the compiled scripts of the game.' },
    { id: 'lol:levels', reason: 'How monsters grow with the time of the match is only in the compiled scripts of the game. The stats are those of the first spawn.' },
  );
  return { spells, jungle, objectives, experience: experience(map['Maps/Shipping/Map11/Modes/CLASSIC'] ?? {}, map), icons: { version: ddv, files: await iconHashes(ddv, files) }, pending };
}
export const ddVersions = async () => JSON.parse(await download('https://ddragon.leagueoflegends.com/api/versions.json'));
