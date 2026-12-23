// Builds src/intelligence/tft/data/set<N>.json from the game's own files. No number is typed by hand.
//   node scripts/tft/build-set.mjs full 17 16.24     units with stats, abilities, traits, items (CommunityDragon)
//   node scripts/tft/build-set.mjs names 19 16.24.1  names and costs only (Data Dragon), for a set whose
//                                                    stats are not published yet; items come from the full set
//   node scripts/tft/build-set.mjs icons 17 16.10.1  portrait file names of an older set (Data Dragon)
// Options: --out file.json (never into src/, used by the update pipeline), --folder latest (CommunityDragon folder
// of a hotfix), --extra (augments, shop odds and streak gold from the same files).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { download } from '../gamedata/files.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const outFile = option('--out'), folder = option('--folder'), extraParts = args.includes('--extra');
const [mode, setArg, patch] = args.filter((x) => x !== '--extra');
const N = Number(setArg);
if (!['full', 'names', 'icons'].includes(mode) || !N || !patch) throw new Error('usage: build-set.mjs full|names|icons <set> <patch>');
const dir = new URL('../../src/intelligence/tft/data/', import.meta.url);
mkdirSync(dir, { recursive: true });
const get = async (url) => JSON.parse((await download(url)).toString('utf8'));
const round = (v) => Math.round(v * 1e4) / 1e4;
const strip = (s) => s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/%i:[A-Za-z0-9]+%/g, '').replace(/\{\{[^}]*\}\}/g, '').replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').trim();
/** Fills @Name@ and @Name*100@; anything that only the running game knows is left out. */
const fill = (text, vars) => strip((text ?? '').replace(/@([^@]+)@/g, (_, e) => {
  const m = /^(\w+)(?:\*([\d.]+))?$/.exec(e);
  const v = m && vars[Object.keys(vars).find((k) => k.toLowerCase() === m[1].toLowerCase())];
  if (v === undefined || v === null || Array.isArray(v)) return m ? `[${m[1]}]` : '';
  return String(round(v * Number(m[2] ?? 1)));
}));
const numbers = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, round(v)]));
const fnv = (s) => {
  let h = 0x811c9dc5;
  for (const c of s.toLowerCase()) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return `{${h.toString(16).padStart(8, '0')}}`;
};
const write = (d) => {
  writeFileSync(outFile ?? new URL(`set${N}.json`, dir), `${JSON.stringify(d)}\n`);
  console.log(`set${N}.json: ${d.units.length} units, ${d.traits.length} traits, ${d.items.length} items`);
};

const COMPONENTS = ['BFSword', 'ChainVest', 'GiantsBelt', 'NeedlesslyLargeRod', 'NegatronCloak', 'RecurveBow', 'SparringGloves', 'TearOfTheGoddess'].map((x) => `TFT_Item_${x}`);

async function full() {
  if (folder && !/^[\w.]+$/.test(folder)) throw new Error('--folder: only the name of a CommunityDragon folder');
  const base = `https://raw.communitydragon.org/${folder ?? patch}`;
  const build = (await get(`${base}/content-metadata.json`)).version;
  if (!String(build).startsWith(`${patch}.`)) throw new Error(`The folder ${folder ?? patch} holds ${build}, not ${patch}`);
  const d = await get(`${base}/cdragon/tft/en_us.json`);
  const map = await get(`${base}/game/data/maps/shipping/map22/map22.bin.json`);
  const set = d.setData.find((s) => s.mutator === `TFTSet${N}`) ?? fail(`Set ${N} is not in the game files of ${patch}`);
  const byId = Object.fromEntries(d.items.filter((i) => i.apiName).map((i) => [i.apiName, i]));
  const traitId = Object.fromEntries(set.traits.map((t) => [t.name, t.apiName]));
  const kindOf = (i) => {
    const id = i.apiName;
    if (COMPONENTS.includes(id) || id === 'TFT_Item_Spatula' || id === 'TFT_Item_FryingPan') return 'component';
    if (id.startsWith(`TFT${N}_Item_`) && / Emblem$/.test(i.name ?? '') && traitId[i.name.slice(0, -7)]) return 'emblem';
    if (id === 'TFT5_Item_ZzRotPortalRadiant') return 'support';
    if (/^TFT5_Item_.*Radiant$/.test(id)) return 'radiant';
    if (/_Artifact_/.test(id) || /^TFT\d+_Item_Ornn/.test(id)) return 'artifact';
    if (i.composition.length === 2 && i.composition.every((c) => COMPONENTS.includes(c))) return 'completed';
    if (/^TFT_Item_(ZekesHerald|Zephyr|Chalice|LocketOfTheIronSolari|ShroudOfStillness|BansheesVeil|AegisOfTheLegion|RanduinsOmen|ZzRotPortal|Shroud|UnstableTreasureChest)$|Support/.test(id) && !i.composition.length) return 'support';
    return null;
  };
  const items = set.items.map((a) => byId[a]).filter(Boolean).map((i) => ({ i, kind: kindOf(i) })).filter((x) => x.kind && !/^(tft_|TFT_Item_Name)/.test(x.i.name)).map(({ i, kind }) => {
    const vars = numbers(i.effects);
    return { id: i.apiName, name: i.name, kind, recipe: i.composition.length === 2 ? i.composition : null, unique: !!i.unique, traits: kind === 'emblem' ? [traitId[i.name.slice(0, -7)]] : [], vars, text: fill(i.desc, vars) };
  });
  const known = new Map(items.map((i) => [fnv(`Maps/Shipping/Map22/Items/${i.id}`), i.id]));
  const roleItems = {};
  for (const v of Object.values(map)) {
    if (v?.__type !== 'TFTCharacterRoleData' || !v.RolesRevampedCharacterRoleNameTra) continue;
    roleItems[v.name] = (v.items ?? []).map((p) => (p.startsWith('{') ? known.get(p) : p.split('/').pop())).filter((x) => x && items.some((i) => i.id === x));
  }
  const units = [];
  for (const c of set.champions) {
    if (!c.traits.length || c.cost > 7 || /_TraitClone$/.test(c.apiName)) continue;
    const rec = Object.values(await get(`${base}/game/characters/${c.apiName.toLowerCase()}.cdtb.bin.json`).catch(() => ({}))).find((v) => v?.__type === 'TFTCharacterRecord');
    const vars = Object.fromEntries((c.ability.variables ?? []).filter((v) => v.value).map((v) => [v.name, v.value.slice(1, 5).map(round)]));
    const s = c.stats;
    units.push({
      id: c.apiName, name: c.name, cost: c.cost, range: round(s.range), unlock: null, role: c.role ?? null, traits: c.traits.map((t) => traitId[t]).filter(Boolean),
      stats: s.damage === null || s.hp === null ? null : { hp: round(s.hp), ad: round(s.damage), armor: round(s.armor), mr: round(s.magicResist), as: round(s.attackSpeed), crit: round(s.critChance), critDamage: round(s.critMultiplier), mana: round(s.mana), startMana: round(s.initialMana), range: round(s.range), moveSpeed: rec?.baseMoveSpeedModifiable?.baseValue ?? null },
      ability: { name: c.ability.name, text: fill(c.ability.desc, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v.every((x) => x === v[0]) ? v[0] : null]))), scales: [...new Set([...(c.ability.desc ?? '').matchAll(/%i:scale(AD|AP|Health|Armor|MR|AS)%/g)].map((m) => m[1]))], vars },
    });
  }
  const used = new Set(units.flatMap((u) => u.traits));
  const traits = set.traits.filter((t) => used.has(t.apiName)).map((t) => ({
    id: t.apiName, name: t.name, levels: t.effects.filter((e) => e.minUnits).map((e) => ({ min: e.minUnits, vars: numbers(e.variables) })), text: fill(t.desc, numbers(t.effects[0]?.variables ?? {})),
  }));
  const augments = () => set.augments.map((a) => byId[a]).filter((a) => a?.isAugment && a.name && !/^(tft_|TFT_)/.test(a.name)).map((a) => { const vars = numbers(a.effects ?? {}); return { id: a.apiName, name: a.name, text: fill(a.desc, vars), vars }; }).sort((a, b) => (a.id < b.id ? -1 : 1));
  write({ set: N, name: set.name, patch, detail: 'full', source: `CommunityDragon ${patch}`, units, traits, items, roleItems, ...(extraParts ? { extra: { build, augments: augments(), ...economy(map) } } : {}) });
}

/** Shop odds and streak gold as the game file states them. null when the file no longer has them in the known shape. */
function economy(map) {
  const table = map[map[`Maps/Shipping/Map22/Sets/TFTSet${N}`]?.DropRateTables?.Shop]?.mDropRatesByLevel;
  const rows = table?.map((r) => Object.values(r).find(Array.isArray)?.map((x) => round(x * 100)));
  const streaks = Object.values(map).filter((v) => v?.__type === 'TFTStreakData');
  const list = (l) => (l ?? []).map((s) => ({ from: s.mMinimumStreakLength, gold: s.mGoldRewardAmount }));
  return {
    odds: rows?.length && rows.every((r) => r?.length) ? Object.fromEntries(rows.map((r, i) => [i + 1, r.slice(0, r.findLastIndex((x) => x > 0) + 1)])) : null,
    streak: streaks.length === 1 ? { win: list(streaks[0].mWinstreaks), loss: list(streaks[0].mLossStreaks) } : null,
  };
}
async function names() {
  const dd = `https://ddragon.leagueoflegends.com/cdn/${patch}/data/en_US`;
  const [champs, traits, items] = await Promise.all(['tft-champion', 'tft-trait', 'tft-item'].map((f) => get(`${dd}/${f}.json`)));
  // Without this hand-checked file a new set still gets its names and costs; the rest stays empty, never copied from another set.
  const own = new URL(`../../scripts/tft/set${N}-traits.json`, import.meta.url);
  const extra = existsSync(own) ? JSON.parse(readFileSync(own, 'utf8')) : { name: `Set ${N}`, patch: patch.split('.').slice(0, 2).join('.'), source: 'names and costs only', units: {}, traits: {}, items: {} };
  const old = JSON.parse(readFileSync(new URL('set17.json', dir), 'utf8'));
  const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const oldByName = new Map(old.items.map((i) => [key(i.name), i]));
  const traitRows = Object.entries(traits.data).map(([id, t]) => ({ id, name: t.name }));
  const idOfTrait = (n) => traitRows.find((t) => key(t.name) === key(n))?.id;
  const newId = new Map();
  const rows = Object.entries(items.data).map(([path, i]) => ({ id: path.split('/').pop(), name: i.name, from: oldByName.get(key(i.name)) })).filter((r) => !/Consumable|Quest|Charm|Encore|Chest|Salvager|Reforger|Upgrade|CHANGEME/.test(r.id));
  for (const r of rows) if (r.from) newId.set(r.from.id, r.id);
  const kindOf = (r) => (r.from?.kind ?? (/Emblem/.test(r.id) ? 'emblem' : /Artifact/.test(r.id) ? 'artifact' : /Component/.test(r.id) ? 'component' : /Radiant/.test(r.id) ? 'radiant' : /ZekesHerald|Chalice|ZZRot|Randuins/.test(r.id) ? 'support' : 'other'));
  write({
    set: N, name: extra.name, patch: extra.patch, detail: 'names', source: `Data Dragon ${patch}; ${extra.source}`,
    units: Object.entries(champs.data).map(([path, c]) => {
      const id = path.split('/').pop();
      const e = extra.units[id] ?? extra.units[c.name] ?? null;
      return { id, name: c.name, cost: e?.cost ?? c.tier, range: e?.range ?? null, role: null, traits: (e?.traits ?? []).map((t) => idOfTrait(t) ?? fail(`${c.name}: unknown trait ${t}`)),  unlock: e?.unlock ?? null, stats: null, ability: null };
    }),
    traits: traitRows.map((t) => ({ ...t, levels: (extra.traits[t.name]?.levels ?? []).map((min) => ({ min, vars: {} })), text: extra.traits[t.name]?.text ?? '' })),
    items: rows.map((r) => ({ id: r.id, name: r.name, kind: kindOf(r), recipe: r.from?.recipe?.every((c) => newId.has(c)) ? r.from.recipe.map((c) => newId.get(c)) : null, unique: r.from?.unique ?? false, traits: / Emblem$/.test(r.name) ? [idOfTrait(r.name.slice(0, -7)) ?? fail(`${r.name}: unknown trait`)] : [], vars: { ...(r.from?.vars ?? {}), ...(extra.items[r.name] ?? {}) }, text: r.from && !extra.items[r.name] ? r.from.text : extra.itemText?.[r.name] ?? '', carried: !!r.from, ...(r.from ? { base: r.from.id } : {}) })),
    roleItems: Object.fromEntries(Object.entries(old.roleItems).map(([k, l]) => [k, l.map((x) => newId.get(x)).filter(Boolean)])),
    ...(extraParts ? { extra: { build: patch, augments: Object.values((await get(`${dd}/tft-augments.json`)).data).filter((a) => a.name).map((a) => ({ id: a.id, name: a.name, text: strip(a.description ?? ''), vars: {} })).sort((a, b) => (a.id < b.id ? -1 : 1)), odds: null, streak: null } } : {}),
  });
}
function fail(m) { throw new Error(m); }
async function icons() {
  const file = new URL(`set${N}.json`, dir), d = JSON.parse(readFileSync(file, 'utf8'));
  const c = Object.values((await get(`https://ddragon.leagueoflegends.com/cdn/${patch}/data/en_US/tft-champion.json`)).data);
  const image = (u) => c.find((x) => x.id.startsWith(`TFT${N}_`) && x.id.toLowerCase() === u.id.toLowerCase())?.image.full;
  write({ ...d, icons: { version: patch, units: Object.fromEntries(d.units.filter(image).map((u) => [u.id, image(u)])) } });
  console.log('no icon:', d.units.filter((u) => !image(u)).map((u) => u.name).join(', ') || 'none');
}
await { full, names, icons }[mode]();
