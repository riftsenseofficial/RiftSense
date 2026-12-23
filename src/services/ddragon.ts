import type {
  DDragonData,
  DDragonState,
  DdChampion,
  DdChampionDetail,
  DdItem,
  DdPerk,
  DdRuneStyle,
  DdSpell,
  DdTftData,
  DdTftState,
} from '../types/ddragon';
import { penetrationOf } from '../engine/coach/itemMath';

/**
 * Riot Data Dragon client + cache.
 *
 * Startup is instant on every launch after the first: the last patch version and the compact
 * data for it live in localStorage and are read synchronously when this module loads. A
 * background check then asks Data Dragon for the newest patch (at most every 6 h) and only
 * re-downloads when it changed.
 *
 * NOTE: the patch list is https://ddragon.leagueoflegends.com/api/versions.json
 * (the bare leagueoflegends.com domain doesn't serve it).
 */

export const DDRAGON_CDN = 'https://ddragon.leagueoflegends.com';
const LOCALE = 'en_US';
const VERSION_KEY = 'ddragon:version';
// v3: items also carry into / depth / sr / consumable (for getAllItems). Old caches are ignored and pruned.
// v4 (v2.9.1): champion base armor / MR per level and item armor / MR / HP / penetration (Live Item Coach math).
const DATA_ANY_PREFIX = 'ddragon:data:';
const DATA_PREFIX = 'ddragon:data:v4:';
const TFT_PREFIX = 'ddragon:tft:v1:';
const DETAIL_PREFIX = 'ddragon:champ:v1:';
const VERSION_TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12_000;

// ---------------------------------------------------------------- localStorage (never throws)

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false; // quota exceeded / storage disabled: run uncached
  }
}
function lsRemove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

interface CachedVersion {
  v: string;
  /** When we last confirmed this is the newest patch (epoch ms). */
  t: number;
}

function readCachedVersion(): CachedVersion | null {
  const raw = lsGet(VERSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedVersion>;
    return typeof parsed.v === 'string' && typeof parsed.t === 'number' ? { v: parsed.v, t: parsed.t } : null;
  } catch {
    return null;
  }
}

function readCachedData(version: string): DDragonData | null {
  const raw = lsGet(DATA_PREFIX + version);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as DDragonData;
    return data.version === version && data.champions && data.items ? data : null;
  } catch {
    return null;
  }
}

/** Drop data cached for older patches so localStorage doesn't fill up. */
function pruneOldData(keepVersion: string) {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DATA_ANY_PREFIX) && k !== DATA_PREFIX + keepVersion) stale.push(k);
      // Ability caches of older patches.
      if (k && k.startsWith(DETAIL_PREFIX) && !k.startsWith(DETAIL_PREFIX + keepVersion + ':')) stale.push(k);
    }
    stale.forEach(lsRemove);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------- tiny external store

const cachedVersion = readCachedVersion();
const cachedData = cachedVersion ? readCachedData(cachedVersion.v) : null;

let state: DDragonState = cachedData
  ? { status: 'ready', version: cachedData.version, data: cachedData, error: null }
  : { status: 'loading', version: null, data: null, error: null };

const listeners = new Set<() => void>();

function setState(next: DDragonState) {
  state = next;
  listeners.forEach((l) => l());
}

export function subscribeDDragon(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function getDDragonState(): DDragonState {
  return state;
}

// ---------------------------------------------------------------- network

async function fetchJson<T>(url: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} (${url})`);
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

interface RawChampion {
  id: string;
  key: string;
  name: string;
  title: string;
  tags: string[];
  image: { full: string };
  stats?: Record<string, number>;
}
interface RawSpell {
  id: string;
  key: string;
  name: string;
  description: string;
  image: { full: string };
}
interface RawItem {
  name: string;
  plaintext?: string;
  gold?: { total?: number; base?: number; purchasable?: boolean };
  from?: string[];
  into?: string[];
  depth?: number;
  maps?: Record<string, boolean>;
  inStore?: boolean;
  consumed?: boolean;
  consumables?: boolean;
  requiredChampion?: string;
  requiredAlly?: string;
  tags?: string[];
  image: { full: string };
  description?: string;
  stats?: Record<string, number>;
}
interface RawPerk {
  id: number;
  key: string;
  name: string;
  shortDesc?: string;
  icon: string;
}
interface RawStyle {
  id: number;
  key: string;
  name: string;
  icon: string;
  slots: { runes: RawPerk[] }[];
}

async function downloadData(version: string): Promise<DDragonData> {
  const base = `${DDRAGON_CDN}/cdn/${version}/data/${LOCALE}`;
  const [champs, spells, items, runes] = await Promise.all([
    fetchJson<{ data: Record<string, RawChampion> }>(`${base}/champion.json`),
    fetchJson<{ data: Record<string, RawSpell> }>(`${base}/summoner.json`),
    fetchJson<{ data: Record<string, RawItem> }>(`${base}/item.json`),
    fetchJson<RawStyle[]>(`${base}/runesReforged.json`),
  ]);

  const champions: Record<number, DdChampion> = {};
  for (const c of Object.values(champs.data)) {
    const key = Number(c.key);
    const st = c.stats ?? {};
    champions[key] = {
      key,
      id: c.id,
      name: c.name,
      title: c.title,
      tags: c.tags,
      icon: c.image.full,
      base: {
        hp: st.hp ?? 0,
        hpPerLevel: st.hpperlevel ?? 0,
        armor: st.armor ?? 0,
        armorPerLevel: st.armorperlevel ?? 0,
        mr: st.spellblock ?? 0,
        mrPerLevel: st.spellblockperlevel ?? 0,
      },
    };
  }

  const spellMap: Record<number, DdSpell> = {};
  for (const s of Object.values(spells.data)) {
    const key = Number(s.key);
    spellMap[key] = { key, id: s.id, name: s.name, description: s.description, icon: s.image.full };
  }

  const itemMap: Record<number, DdItem> = {};
  for (const [id, it] of Object.entries(items.data)) {
    const n = Number(id);
    itemMap[n] = {
      id: n,
      name: it.name,
      plaintext: it.plaintext ?? '',
      gold: it.gold?.total ?? 0,
      base: it.gold?.base ?? it.gold?.total ?? 0,
      from: (it.from ?? []).map(Number),
      tags: it.tags ?? [],
      icon: it.image.full,
      into: (it.into ?? []).map(Number),
      depth: it.depth ?? 1,
      // Summoner's Rift shop: map 11, buyable, not champion / ally locked, not hidden from the shop.
      sr: inShop(it),
      consumable: Boolean(it.consumed || it.consumables),
      armor: it.stats?.FlatArmorMod ?? 0,
      mr: it.stats?.FlatSpellBlockMod ?? 0,
      hp: it.stats?.FlatHPPoolMod ?? 0,
      ...penetrationOf(it.description ?? ''),
    };
  }

  const styles: DdRuneStyle[] = runes.map((s) => ({
    id: s.id,
    key: s.key,
    name: s.name,
    icon: s.icon,
    slots: s.slots.map((slot) =>
      slot.runes.map<DdPerk>((r) => ({
        id: r.id,
        key: r.key,
        name: r.name,
        shortDesc: r.shortDesc ?? '',
        icon: r.icon,
      })),
    ),
  }));

  return { version, champions, spells: spellMap, items: itemMap, styles };
}

let inflight: Promise<void> | null = null;

/** Idempotent. Safe to call from every component; only one network run happens. */
export function initDDragon(): Promise<void> {
  if (!inflight) inflight = runInit().finally(() => (inflight = null));
  return inflight;
}

async function runInit(): Promise<void> {
  const cv = readCachedVersion();
  const fresh = cv !== null && Date.now() - cv.t < VERSION_TTL_MS && state.data?.version === cv.v;
  if (fresh) return; // cached patch was confirmed recently: nothing to do

  try {
    const versions = await fetchJson<string[]>(`${DDRAGON_CDN}/api/versions.json`);
    const latest = versions[0];
    if (!latest) throw new Error('Empty version list');

    if (state.data?.version === latest) {
      lsSet(VERSION_KEY, JSON.stringify({ v: latest, t: Date.now() } satisfies CachedVersion));
      return;
    }

    const data = await downloadData(latest);
    // Persist before announcing, so the next launch is instant even if the tab dies right now.
    if (lsSet(DATA_PREFIX + latest, JSON.stringify(data))) {
      lsSet(VERSION_KEY, JSON.stringify({ v: latest, t: Date.now() } satisfies CachedVersion));
      pruneOldData(latest);
    }
    setState({ status: 'ready', version: latest, data, error: null });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Offline but we have cached data: keep working silently.
    if (state.data) return;
    setState({ status: 'error', version: null, data: null, error: message });
  }
}

/** Manual retry after an error state. */
export function retryDDragon(): Promise<void> {
  if (state.status === 'error') setState({ ...state, status: 'loading', error: null });
  return initDDragon();
}

// ---------------------------------------------------------------- URL helpers

export const championIconUrl = (version: string, file: string) => `${DDRAGON_CDN}/cdn/${version}/img/champion/${file}`;
export const spellIconUrl = (version: string, file: string) => `${DDRAGON_CDN}/cdn/${version}/img/spell/${file}`;
export const itemIconUrl = (version: string, file: string) => `${DDRAGON_CDN}/cdn/${version}/img/item/${file}`;
export const passiveIconUrl = (version: string, file: string) => `${DDRAGON_CDN}/cdn/${version}/img/passive/${file}`;
export const tftChampionIconUrl = (version: string, file: string) => `${DDRAGON_CDN}/cdn/${version}/img/tft-champion/${file}`;
export const tftItemIconUrl = (version: string, file: string) => `${DDRAGON_CDN}/cdn/${version}/img/tft-item/${file}`;
export const tftAugmentIconUrl = (version: string, file: string) => `${DDRAGON_CDN}/cdn/${version}/img/tft-augment/${file}`;
/** Rune icons are not versioned. */
export const runeIconUrl = (path: string) => `${DDRAGON_CDN}/cdn/img/${path}`;

/**
 * Stat-shard artwork lives under perk-images/StatMods/ (not in runesReforged.json). If Riot ever
 * renames one the <img> simply 404s and DdIcon shows its neutral tile.
 */
const STAT_SHARD_FILES: Record<number, string> = {
  5001: 'StatModsHealthScalingIcon',
  5002: 'StatModsArmorIcon',
  5003: 'StatModsMagicResIcon',
  5005: 'StatModsAttackSpeedIcon',
  5007: 'StatModsCDRScalingIcon',
  5008: 'StatModsAdaptiveForceIcon',
  5010: 'StatModsMovementSpeedIcon',
  5011: 'StatModsHealthPlusIcon',
  5013: 'StatModsTenacityIcon',
};
export const statShardIconUrl = (id: number): string | undefined =>
  STAT_SHARD_FILES[id] ? `${DDRAGON_CDN}/cdn/img/perk-images/StatMods/${STAT_SHARD_FILES[id]}.png` : undefined;

/**
 * Second source for stat-shard art: CommunityDragon mirrors the client's own files. Data Dragon
 * has no file for some newer shards (Health, Tenacity, Move Speed), which showed as empty circles.
 */
const CDRAGON_STATMODS = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/perk-images/statmods';
const CDRAGON_SHARD_FILES: Record<number, string> = {
  5001: 'statmodshealthscalingicon',
  5002: 'statmodsarmoricon',
  5003: 'statmodsmagicresicon.magicresist_fix',
  5005: 'statmodsattackspeedicon',
  5007: 'statmodscdrscalingicon',
  5008: 'statmodsadaptiveforceicon',
  5010: 'statmodsmovementspeedicon',
  5011: 'statmodshealthplusicon',
  5013: 'statmodstenacityicon',
};
/** Every known image URL of a stat shard, best first (try the next one when an <img> fails). */
export const statShardIconUrls = (id: number): string[] =>
  [CDRAGON_SHARD_FILES[id] ? `${CDRAGON_STATMODS}/${CDRAGON_SHARD_FILES[id]}.png` : undefined, statShardIconUrl(id)].filter((u): u is string => Boolean(u));
/** Short text for a shard when no image loads at all (never an empty circle). */
export const STAT_SHARD_SHORT: Record<number, string> = { 5001: 'HP+', 5002: 'AR', 5003: 'MR', 5005: 'AS', 5007: 'AH', 5008: 'AF', 5010: 'MS', 5011: 'HP', 5013: 'TN' };

/** Stat shards aren't in runesReforged.json, so they're listed here (names only). */
export const STAT_SHARDS: Record<number, string> = {
  5001: 'Health Scaling',
  5002: 'Armor',
  5003: 'Magic Resist',
  5005: 'Attack Speed',
  5007: 'Ability Haste',
  5008: 'Adaptive Force',
  5010: 'Move Speed',
  5011: 'Health',
  5013: 'Tenacity and Slow Resist',
};

// ---------------------------------------------------------------- full searchable lists

export interface ChampionEntry extends DdChampion {
  iconUrl: string;
}
export interface ItemEntry extends DdItem {
  iconUrl: string;
}

let championsMemo: { data: DDragonData; list: ChampionEntry[] } | null = null;
let itemsMemo: { data: DDragonData; list: ItemEntry[] } | null = null;

/** Every champion of the current patch, A-Z, each with a ready-to-use portrait URL. [] while loading. */
export function getAllChampions(): ChampionEntry[] {
  const data = state.data;
  if (!data) return [];
  if (championsMemo?.data !== data) {
    const list = Object.values(data.champions)
      .map((c) => ({ ...c, iconUrl: championIconUrl(data.version, c.icon) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    championsMemo = { data, list };
  }
  return championsMemo.list;
}

const inShop = (it: RawItem): boolean => it.maps?.['11'] === true && it.gold?.purchasable !== false && it.inStore !== false && !it.requiredChampion && !it.requiredAlly;
/** Boots and components are not "finished": three steps deep and expensive. */
const finished = (depth: number, gold: number): boolean => depth >= 3 && gold >= 2000;
const FINISHED_KEY = 'ddragon:finished:v1';
const finishedInflight = new Map<string, Promise<ReadonlySet<number> | null>>();

/**
 * Finished items as they were on exactly this patch, from Data Dragon's own copy of that patch. null =
 * not known (offline, or no such patch): a match is never judged with the items of another patch.
 */
export function finishedItemsOf(patch: string | null): Promise<ReadonlySet<number> | null> {
  if (!patch || !/^\d+\.\d+$/.test(patch)) return Promise.resolve(null);
  if (state.data?.version.startsWith(`${patch}.`)) return Promise.resolve(new Set(getAllItems().filter((i) => finished(i.depth, i.gold)).map((i) => i.id)));
  let p = finishedInflight.get(patch);
  if (!p) {
    p = loadFinished(patch).catch(() => { finishedInflight.delete(patch); return null; });
    finishedInflight.set(patch, p);
  }
  return p;
}
let versionList: Promise<string[]> | null = null;
async function loadFinished(patch: string): Promise<ReadonlySet<number> | null> {
  const stored = (): Record<string, number[]> => { try { return JSON.parse(localStorage.getItem(FINISHED_KEY) ?? '{}') as Record<string, number[]>; } catch { return {}; } };
  const own = stored()[patch];
  if (own) return new Set(own);
  versionList ??= fetchJson<string[]>(`${DDRAGON_CDN}/api/versions.json`).catch((e: unknown) => { versionList = null; throw e; });
  const versions = await versionList, version = versions.find((v) => v.startsWith(`${patch}.`));
  if (!version) return null;
  const { data } = await fetchJson<{ data: Record<string, RawItem> }>(`${DDRAGON_CDN}/cdn/${version}/data/${LOCALE}/item.json`);
  const ids = Object.entries(data).filter(([, it]) => inShop(it) && finished(it.depth ?? 1, it.gold?.total ?? 0)).map(([id]) => Number(id));
  // Only a finished patch is kept: the newest one can still get a hotfix.
  if (!versions[0]!.startsWith(`${patch}.`)) lsSet(FINISHED_KEY, JSON.stringify({ ...stored(), [patch]: ids }));
  return new Set(ids);
}

/**
 * Every item sold in the Summoner's Rift shop (map 11, buyable, not champion-locked), most
 * expensive first. Consumables (potions, wards) are included but flagged `consumable`.
 * [] while loading. Filter further in the caller, e.g. `getAllItems().filter(i => i.depth >= 3)`.
 */
export function getAllItems(): ItemEntry[] {
  const data = state.data;
  if (!data) return [];
  if (itemsMemo?.data !== data) {
    const list = Object.values(data.items)
      .filter((i) => i.sr)
      .map((i) => ({ ...i, iconUrl: itemIconUrl(data.version, i.icon) }))
      .sort((a, b) => b.gold - a.gold || a.name.localeCompare(b.name));
    itemsMemo = { data, list };
  }
  return itemsMemo.list;
}

// ---------------------------------------------------------------- champion abilities (lazy, per champion)

const detailMemo = new Map<string, DdChampionDetail>();
const detailInflight = new Map<string, Promise<DdChampionDetail | null>>();

interface RawChampionDetail {
  data: Record<
    string,
    { id: string; passive: { name: string; image: { full: string } }; spells: { name: string; maxrank?: number; cooldown?: number[]; image: { full: string } }[] }
  >;
}

/** Q/W/E/R + passive names and icons. Cached per patch; null when offline and not cached. */
export function getChampionDetail(slug: string): Promise<DdChampionDetail | null> {
  const version = state.data?.version;
  if (!version) return Promise.resolve(null);
  const key = `${version}:${slug}`;
  const hit = detailMemo.get(key);
  if (hit) return Promise.resolve(hit);

  const raw = lsGet(DETAIL_PREFIX + key);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as DdChampionDetail;
      // Entries cached before max ranks were stored are refetched once (skill-order overlay needs them).
      if (parsed.abilities.some((a) => a.slot !== 'P' && (a.maxRank === undefined || a.cooldown === undefined))) throw new Error('old cache');
      detailMemo.set(key, parsed);
      return Promise.resolve(parsed);
    } catch {
      /* fall through to network */
    }
  }

  let run = detailInflight.get(key);
  if (!run) {
    run = fetchJson<RawChampionDetail>(`${DDRAGON_CDN}/cdn/${version}/data/${LOCALE}/champion/${slug}.json`)
      .then((json) => {
        const c = json.data[slug] ?? Object.values(json.data)[0];
        if (!c) return null;
        const slots = ['Q', 'W', 'E', 'R'] as const;
        const detail: DdChampionDetail = {
          slug,
          abilities: [
            { slot: 'P', name: c.passive.name, icon: c.passive.image.full },
            ...c.spells.slice(0, 4).map((s, i) => ({ slot: slots[i], name: s.name, icon: s.image.full, maxRank: s.maxrank, cooldown: Array.isArray(s.cooldown) ? s.cooldown : [] })),
          ],
        };
        detailMemo.set(key, detail);
        lsSet(DETAIL_PREFIX + key, JSON.stringify(detail));
        return detail;
      })
      .catch(() => null)
      .finally(() => detailInflight.delete(key));
    detailInflight.set(key, run);
  }
  return run;
}

// ---------------------------------------------------------------- TFT icons (lazy)

let tftState: DdTftState = { status: 'idle', data: null, error: null };
const tftListeners = new Set<() => void>();
const setTft = (next: DdTftState) => {
  tftState = next;
  tftListeners.forEach((l) => l());
};
export const subscribeTft = (l: () => void): (() => void) => {
  tftListeners.add(l);
  return () => tftListeners.delete(l);
};
export const getTftState = (): DdTftState => tftState;

interface RawTftChampion {
  id: string;
  name: string;
  tier?: number;
  image: { full: string };
}
interface RawTftItem {
  id: string;
  name: string;
  image: { full: string };
}

function readTftCache(version: string): DdTftData | null {
  const raw = lsGet(TFT_PREFIX + version);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as DdTftData;
    return d.version === version && d.units && d.items && d.augments ? d : null;
  } catch {
    return null;
  }
}

let tftInflight: Promise<void> | null = null;

/**
 * Loads tft-champion.json + tft-item.json for the patch Data Dragon is on. Idempotent, lazy: only
 * the TFT screens call it. Cached per patch in localStorage. On failure the TFT UI keeps working
 * with neutral tiles (state 'error').
 */
export function initTftDragon(): Promise<void> {
  if (tftState.status === 'ready') return Promise.resolve();
  tftInflight ??= (async () => {
    setTft({ status: 'loading', data: null, error: null });
    try {
      let version = state.data?.version ?? readCachedVersion()?.v ?? null;
      if (!version) {
        const versions = await fetchJson<string[]>(`${DDRAGON_CDN}/api/versions.json`);
        version = versions[0] ?? null;
      }
      if (!version) throw new Error('Empty version list');

      const cached = readTftCache(version);
      if (cached) return setTft({ status: 'ready', data: cached, error: null });

      const base = `${DDRAGON_CDN}/cdn/${version}/data/${LOCALE}`;
      const [champs, items, augments] = await Promise.all([
        fetchJson<{ data: Record<string, RawTftChampion> }>(`${base}/tft-champion.json`),
        fetchJson<{ data: Record<string, RawTftItem> }>(`${base}/tft-item.json`),
        // Augments only feed the search: a missing file must not break the TFT screens.
        fetchJson<{ data: Record<string, RawTftItem> }>(`${base}/tft-augments.json`).catch(() => ({ data: {} as Record<string, RawTftItem> })),
      ]);
      const data: DdTftData = { version, units: {}, items: {}, augments: {} };
      for (const a of Object.values(augments.data)) {
        if (a.name && a.image?.full) data.augments![a.id] = { id: a.id, name: a.name, icon: a.image.full };
      }
      for (const c of Object.values(champs.data)) {
        data.units[c.id] = { id: c.id, name: c.name, icon: c.image.full, cost: c.tier ?? 0 };
      }
      for (const i of Object.values(items.data)) {
        data.items[i.id] = { id: i.id, name: i.name, icon: i.image.full };
      }
      // Keep only the newest TFT cache.
      try {
        const stale: string[] = [];
        for (let k = 0; k < localStorage.length; k++) {
          const key = localStorage.key(k);
          if (key && key.startsWith('ddragon:tft:')) stale.push(key);
        }
        stale.forEach(lsRemove);
      } catch {
        /* ignore */
      }
      lsSet(TFT_PREFIX + version, JSON.stringify(data));
      setTft({ status: 'ready', data, error: null });
    } catch (e) {
      setTft({ status: 'error', data: null, error: e instanceof Error ? e.message : String(e) });
    }
  })().finally(() => (tftInflight = null));
  return tftInflight;
}
