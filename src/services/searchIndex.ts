import { COMPS } from '../data/tftComps';
import { COMPONENTS, ITEMS as TFT_ITEMS } from '../data/tftItems';
import type { SearchTarget } from '../state/searchNav';
import type { DDragonData, DdTftData } from '../types/ddragon';
import {
  championIconUrl,
  itemIconUrl,
  runeIconUrl,
  spellIconUrl,
  tftAugmentIconUrl,
  tftChampionIconUrl,
  tftItemIconUrl,
} from './ddragon';

/**
 * Everything the title bar search can find, built from Data Dragon (champions, items, runes,
 * summoner spells, TFT units / items / augments) and the app's own TFT comp list. Pure + memoised per dataset.
 */

export type SearchGroup = 'champion' | 'item' | 'rune' | 'spell' | 'tft-comp' | 'tft-unit' | 'tft-item' | 'tft-augment';

export interface SearchHit {
  key: string;
  group: SearchGroup;
  title: string;
  subtitle: string;
  iconUrl?: string;
  /** Where picking it goes. Undefined = info-only row (runes, summoner spells). */
  target?: SearchTarget;
  score: number;
}

export const GROUP_LABEL: Record<SearchGroup, string> = {
  champion: 'Champions',
  item: 'Items',
  rune: 'Runes',
  spell: 'Summoner Spells',
  'tft-comp': 'TFT Comps',
  'tft-unit': 'TFT Units',
  'tft-item': 'TFT Items',
  'tft-augment': 'TFT Augments',
};
const GROUP_LIMIT: Record<SearchGroup, number> = { champion: 5, item: 4, rune: 3, spell: 3, 'tft-comp': 3, 'tft-unit': 3, 'tft-item': 3, 'tft-augment': 3 };
export const GROUP_ORDER: SearchGroup[] = ['champion', 'item', 'tft-comp', 'tft-unit', 'tft-item', 'tft-augment', 'rune', 'spell'];

/** Lowercase, no accents, letters + digits only: "Kai'Sa" -> "kaisa", "Nunu & Willump" -> "nunuwillump". */
export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

interface Entry {
  key: string;
  group: SearchGroup;
  title: string;
  subtitle: string;
  iconUrl?: string;
  target?: SearchTarget;
  /** Normalised strings matched against the query. First one is the name. */
  terms: string[];
  /** Words of the name, for "start of a word" matches ("fortune" -> Miss Fortune). */
  words: string[];
  /** Small tie-breaker so e.g. champions win over items with the same score. */
  boost: number;
}

const words = (s: string) => s.split(/[\s'.\-&:]+/).map(norm).filter(Boolean);

function entry(e: Omit<Entry, 'terms' | 'words'> & { extra?: string[] }): Entry {
  const { extra = [], ...rest } = e;
  return { ...rest, terms: [norm(e.title), ...extra.map(norm)].filter(Boolean), words: words(e.title) };
}

let lolMemo: { data: DDragonData; list: Entry[] } | null = null;
let tftMemo: { data: DdTftData | null; list: Entry[] } | null = null;

function lolEntries(data: DDragonData): Entry[] {
  if (lolMemo?.data === data) return lolMemo.list;
  const v = data.version;
  const list: Entry[] = [];

  for (const c of Object.values(data.champions)) {
    list.push(entry({ key: `c:${c.id}`, group: 'champion', title: c.name, subtitle: `${c.title} · ${c.tags.join(', ')}`, iconUrl: championIconUrl(v, c.icon), target: { kind: 'champion', slug: c.id }, extra: [c.id], boost: 4 }));
  }

  // Summoner's Rift shop items, one row per name (Data Dragon repeats some names across modes).
  const seen = new Set<string>();
  for (const it of Object.values(data.items).sort((a, b) => b.gold - a.gold)) {
    if (!it.sr || seen.has(it.name)) continue;
    seen.add(it.name);
    list.push(entry({ key: `i:${it.id}`, group: 'item', title: it.name, subtitle: [it.gold ? `${it.gold}g` : '', it.plaintext].filter(Boolean).join(' · '), iconUrl: itemIconUrl(v, it.icon), target: { kind: 'lol-item', name: it.name }, boost: 3 }));
  }

  for (const s of data.styles) {
    list.push(entry({ key: `rs:${s.id}`, group: 'rune', title: s.name, subtitle: 'Rune path', iconUrl: runeIconUrl(s.icon), boost: 1 }));
    for (const slot of s.slots) {
      for (const p of slot) {
        list.push(entry({ key: `r:${p.id}`, group: 'rune', title: p.name, subtitle: `${s.name} · ${stripTags(p.shortDesc)}`, iconUrl: runeIconUrl(p.icon), boost: 1 }));
      }
    }
  }

  for (const s of Object.values(data.spells)) {
    // Mode-only spells (Poro toss, Arena...) share names with SR ones; keep the first of each name.
    if (list.some((e) => e.group === 'spell' && e.title === s.name)) continue;
    list.push(entry({ key: `s:${s.id}`, group: 'spell', title: s.name, subtitle: stripTags(s.description), iconUrl: spellIconUrl(v, s.icon), boost: 0 }));
  }

  lolMemo = { data, list };
  return list;
}

function tftEntries(data: DdTftData | null): Entry[] {
  if (tftMemo && tftMemo.data === data) return tftMemo.list;
  const list: Entry[] = [];
  const unitIcon = new Map<string, string>();
  const itemIcon = new Map<string, string>();
  if (data) {
    for (const u of Object.values(data.units)) unitIcon.set(norm(u.name), tftChampionIconUrl(data.version, u.icon));
    for (const i of Object.values(data.items)) itemIcon.set(norm(i.name), tftItemIconUrl(data.version, i.icon));
  }

  for (const c of COMPS) {
    const carry = c.units.find((u) => u.carry) ?? c.units[0];
    list.push(entry({
      key: `tc:${c.id}`, group: 'tft-comp', title: c.name,
      subtitle: `Tier ${c.tier} · ${c.playstyle} · ${c.units.map((u) => u.name).join(', ')}`,
      iconUrl: carry ? unitIcon.get(norm(carry.name)) : undefined,
      target: { kind: 'tft-comp', id: c.id }, extra: c.units.map((u) => u.name), boost: 2,
    }));
  }

  // Units: those used in our comps first, then every unit of the current set Data Dragon knows.
  const units = new Map<string, { name: string; cost?: number }>();
  for (const c of COMPS) for (const u of c.units) units.set(norm(u.name), { name: u.name, cost: u.cost });
  if (data) {
    for (const u of Object.values(data.units)) {
      const k = norm(u.name);
      if (!units.has(k) && u.cost >= 1 && u.cost <= 5) units.set(k, { name: u.name, cost: u.cost });
    }
  }
  for (const [k, u] of units) {
    const inComps = COMPS.filter((c) => c.units.some((x) => norm(x.name) === k)).length;
    list.push(entry({
      key: `tu:${k}`, group: 'tft-unit', title: u.name,
      subtitle: [u.cost ? `${u.cost}-cost` : '', inComps ? `in ${inComps} example comp${inComps === 1 ? '' : 's'}` : 'Tier list'].filter(Boolean).join(' · '),
      iconUrl: unitIcon.get(k), target: inComps ? { kind: 'tft-unit', name: u.name } : { kind: 'tft-tiers' }, boost: 1,
    }));
  }

  const compName = (id: string) => COMPONENTS.find((c) => c.id === id)?.name ?? id;
  for (const it of TFT_ITEMS) {
    list.push(entry({
      key: `ti:${it.id}`, group: 'tft-item', title: it.name, subtitle: `${compName(it.components[0])} + ${compName(it.components[1])}`,
      iconUrl: itemIcon.get(norm(it.name)), target: { kind: 'tft-item', components: it.components }, boost: 1,
    }));
  }

  const seenAug = new Set<string>();
  for (const a of Object.values(data?.augments ?? {})) {
    const k = norm(a.name);
    if (!k || seenAug.has(k)) continue;
    seenAug.add(k);
    list.push(entry({ key: `ta:${a.id}`, group: 'tft-augment', title: a.name, subtitle: 'Augment', iconUrl: tftAugmentIconUrl(data!.version, a.icon), boost: 0 }));
  }

  tftMemo = { data, list };
  return list;
}

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function scoreOf(e: Entry, q: string): number {
  const name = e.terms[0] ?? '';
  if (name === q) return 100;
  if (name.startsWith(q)) return 85 - Math.min(10, name.length - q.length) * 0.5;
  if (e.words.some((w) => w.startsWith(q))) return 70;
  if (e.terms.slice(1).some((t) => t.startsWith(q))) return 60;
  if (name.includes(q)) return 50;
  // Initials: "mf" -> Miss Fortune, "tf" -> Twisted Fate.
  if (q.length >= 2 && e.words.length >= 2 && e.words.map((w) => w[0]).join('').startsWith(q)) return 55;
  if (q.length >= 3 && e.terms.slice(1).some((t) => t.includes(q))) return 30;
  return 0;
}

/**
 * Ranked hits for a free-text query, grouped in GROUP_ORDER with a per-group cap.
 * `tft` is null until the TFT Data Dragon files load: comps and items still work, just no icons.
 */
export function searchGameData(query: string, lol: DDragonData | null, tft: DdTftData | null): SearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const pool = [...(lol ? lolEntries(lol) : []), ...tftEntries(tft)];
  const byGroup = new Map<SearchGroup, SearchHit[]>();
  for (const e of pool) {
    const s = scoreOf(e, q);
    if (!s) continue;
    const arr = byGroup.get(e.group) ?? [];
    arr.push({ key: e.key, group: e.group, title: e.title, subtitle: e.subtitle, iconUrl: e.iconUrl, target: e.target, score: s + e.boost });
    byGroup.set(e.group, arr);
  }
  // Groups ordered by their best hit (ties: GROUP_ORDER), so typing "Infinity" shows Items first.
  const groups = [...byGroup.entries()]
    .map(([g, hits]) => [g, hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, GROUP_LIMIT[g])] as const)
    .sort((a, b) => b[1][0].score - a[1][0].score || GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]));
  return groups.flatMap(([, hits]) => hits);
}
