import type { LolPack, Pack, TftPack } from '../schema.ts';

/**
 * What is different between two packs, thing by thing. Only the data is compared: patch notes are never
 * read into numbers. Pure and without any knowledge of what a change means for the simulators (models.ts).
 */
export type Kind = 'champion' | 'ability' | 'passive' | 'item' | 'rune' | 'rune tree' | 'summoner spell' | 'jungle' | 'objective' | 'game rule' | 'icon' | 'unit' | 'trait' | 'augment' | 'component' | 'recipe' | 'shop odds' | 'economy' | 'set';
/** mechanic: the description, the names of its values or the shape of a formula changed, so numbers alone do not explain it. */
export type Nature = 'numbers' | 'mechanic' | 'text' | 'added' | 'removed';
export interface Change { path: string; before: unknown; after: unknown }
export interface Entry {
  kind: Kind; id: string; name: string; nature: Nature;
  /** A term or a factor of a damage formula is among the changes. */
  formula: boolean;
  changes: Change[];
  /** Changes left out of this list because it would be too long. */
  more: number;
  /** What a stored result depends on, e.g. "lol:champion:Nocturne". */
  tag: string;
}
export interface Diff { entries: Entry[]; /** Sections the older data does not have at all: recorded for the first time, not "added in this patch". */ first: string[] }

const MAX_CHANGES = 40;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  const k = Object.keys(a).filter((x) => a[x] !== undefined), l = Object.keys(b).filter((x) => b[x] !== undefined);
  return k.length === l.length && k.every((x) => x in b && same(a[x], b[x]));
}
const flat = (x: unknown): boolean => Array.isArray(x) && x.every((y) => typeof y !== 'object' || y === null);
/** Leaves that differ. A plain list (one value per rank) counts as one leaf. */
export function changesOf(a: unknown, b: unknown, path = ''): Change[] {
  if (same(a, b)) return [];
  const at = (k: string | number) => (path ? `${path}.${k}` : String(k));
  // A formula is one thing: half of it tells nobody anything.
  if (isObject(a) && isObject(b) && !('parts' in a && 'parts' in b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => changesOf(a[k], b[k], at(k)));
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && !(flat(a) && flat(b))) return a.flatMap((x, i) => changesOf(x, b[i], at(i)));
  return [{ path, before: a ?? null, after: b ?? null }];
}
const words = (t: unknown) => String(t ?? '').replace(/\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();

interface Thing { kind: Kind; id: string; name: string; tag: string; body: Record<string, unknown> }
/** Compares two lists of things by id. */
function compare(before: Thing[], after: Thing[]): Entry[] {
  const old = new Map(before.map((t) => [`${t.kind}|${t.id}`, t])), out: Entry[] = [];
  const entry = (t: Thing, nature: Nature, changes: Change[]): Entry => ({ kind: t.kind, id: t.id, name: t.name, nature, formula: changes.some((c) => /(^|\.)calcs\./.test(c.path)), changes: changes.slice(0, MAX_CHANGES), more: Math.max(0, changes.length - MAX_CHANGES), tag: t.tag });
  for (const t of after) {
    const was = old.get(`${t.kind}|${t.id}`);
    old.delete(`${t.kind}|${t.id}`);
    if (!was) { out.push(entry(t, 'added', [])); continue; }
    const all = changesOf(was.body, t.body);
    if (!all.length) continue;
    const mechanic = all.some((c) => c.path === 'sig');
    // The number inside a text changes together with the value itself; only other words are worth a line.
    const shown = all.filter((c) => c.path !== 'sig' && !(/(^|\.)text$/.test(c.path) && words(c.before) === words(c.after)));
    const numbers = shown.some((c) => !/(^|\.)(text|name|icon)$/.test(c.path));
    if (!shown.length && !mechanic) continue;
    out.push(entry(t, mechanic ? 'mechanic' : numbers ? 'numbers' : 'text', shown));
  }
  for (const t of old.values()) out.push(entry(t, 'removed', []));
  return out;
}

const things = <T extends object>(kind: Kind, list: Record<string, T> | undefined, tag: string, name: (x: T, id: string) => string = (x, id) => (x as { name?: string }).name ?? id): Thing[] =>
  Object.entries(list ?? {}).map(([id, x]) => ({ kind, id, name: name(x, id), tag: `${tag}:${id}`, body: x as Record<string, unknown> }));

function abilities(p: LolPack, only: Set<string>): Thing[] {
  return Object.entries(p.theory.kits).filter(([c]) => only.has(c)).flatMap(([c, kit]) => {
    const champion = p.theory.champions[c]?.name ?? c, slotOf = new Map(Object.entries(kit.slots).map(([s, x]) => [x.spell, `${s}, ${x.name}`]));
    const passive = kit.passive.spell?.split('/').pop()?.toLowerCase();
    return Object.entries(kit.spells).map(([spell, body]): Thing => {
      const isPassive = spell.toLowerCase() === passive || /passive/i.test(spell);
      return { kind: isPassive ? 'passive' : 'ability', id: `${c}/${spell}`, name: `${champion} ${slotOf.get(spell) ?? (isPassive ? `passive, ${kit.passive.name}` : spell)}`, tag: `lol:champion:${c}`, body: body as unknown as Record<string, unknown> };
    }).concat({ kind: 'ability', id: `${c}/slots`, name: `${champion} ability slots`, tag: `lol:champion:${c}`, body: { slots: kit.slots, passive: kit.passive } });
  });
}
const tftItemKind = (k: string): Kind => (k === 'component' ? 'component' : 'item');

export function diffPacks(before: Pack, after: Pack): Diff {
  const first: string[] = [];
  /** Compares a section only when the older data has it. */
  const part = (what: string, a: Thing[] | null, b: Thing[]): Entry[] => { if (!a) { if (b.length) first.push(what); return []; } return compare(a, b); };
  const filled = (x: object | null | undefined) => !!x && Object.keys(x).length > 0;
  if (before.kind === 'lol' && after.kind === 'lol') return { entries: lol(before, after, part, filled, first), first };
  if (before.kind === 'tft' && after.kind === 'tft') {
    if (before.set.set !== after.set.set) throw new Error('Two different TFT sets are never compared');
    return { entries: tft(before, after, part, filled), first };
  }
  throw new Error('Two different games cannot be compared');
}
type PartFn = (what: string, a: Thing[] | null, b: Thing[]) => Entry[];
type Filled = (x: object | null | undefined) => boolean;

function lol(a: LolPack, b: LolPack, part: PartFn, filled: Filled, first: string[]): Entry[] {
  const A = a.theory, B = b.theory;
  // Champions whose abilities are in both, or that are new in the game: the older data may hold only some of them.
  const known = (p: LolPack) => new Set(Object.keys(p.theory.kits));
  const [ka, kb] = [known(a), known(b)], added = Object.keys(B.champions).filter((c) => !A.champions[c]), both = new Set([...kb].filter((c) => ka.has(c)));
  if ([...kb].some((c) => !ka.has(c) && !added.includes(c))) first.push(`abilities of ${[...kb].filter((c) => !ka.has(c) && !added.includes(c)).length} champions`);
  const tree = (p: LolPack) => things('rune tree', Object.fromEntries([...p.theory.styles.map((s) => [String(s.id), s]), ['shards', { name: 'Stat shards', shards: p.theory.shards }]]), 'lol:runetree');
  const rules = (p: LolPack) => things('game rule', { experience: { name: 'Experience', total: p.experience.total, kill: p.experience.kill, minionShare: p.experience.minionShare }, respawn: { name: 'Respawn time', ...p.experience.respawn }, gold: { name: 'Gold of a kill', ...p.experience.killGold } }, 'lol:rule');
  const icons = (p: LolPack) => things('icon', Object.fromEntries(Object.entries(p.icons.files).map(([f, h]) => [f, { name: f, file: h }])), 'lol:icon');
  const has = a.experience.total.length > 1;
  return [
    ...part('champions', things('champion', A.champions, 'lol:champion'), things('champion', B.champions, 'lol:champion')),
    ...compare(abilities(a, both), abilities(b, both)),
    ...part('items', things('item', A.items, 'lol:item'), things('item', B.items, 'lol:item')),
    ...part('runes', things('rune', A.runes, 'lol:rune'), things('rune', B.runes, 'lol:rune')), ...compare(tree(a), tree(b)),
    ...part('summoner spells', filled(a.spells) ? things('summoner spell', a.spells, 'lol:spell') : null, things('summoner spell', b.spells, 'lol:spell')),
    ...part('jungle camps', filled(a.jungle) ? things('jungle', a.jungle, 'lol:monster') : null, things('jungle', b.jungle, 'lol:monster')),
    ...part('objectives', filled(a.objectives) ? things('objective', a.objectives, 'lol:monster') : null, things('objective', b.objectives, 'lol:monster')),
    ...part('experience, respawn time and gold', has ? rules(a) : null, rules(b)),
    ...part('icons', filled(a.icons.files) ? icons(a) : null, icons(b)),
  ];
}
function tft(a: TftPack, b: TftPack, part: PartFn, filled: Filled): Entry[] {
  const t = `tft:${b.set.set}`, list = <T extends { id: string; name: string }>(kind: Kind | ((x: T) => Kind), l: T[], tag: string, body: (x: T) => Record<string, unknown>): Thing[] => l.map((x) => ({ kind: typeof kind === 'function' ? kind(x) : kind, id: x.id, name: x.name, tag: `${t}:${tag}:${x.id}`, body: body(x) }));
  // Without the fingerprint of the files, other words in a text or other value names mean a changed mechanic.
  const shape = (text: string, vars: object) => ({ sig: `${words(text)}|${Object.keys(vars).sort().join()}` });
  const units = (p: TftPack) => list('unit', p.set.units, 'unit', (u) => ({ ...u, ...shape(u.ability?.text ?? '', u.ability?.vars ?? {}) }));
  const traits = (p: TftPack) => list('trait', p.set.traits, 'trait', (x) => ({ ...x, ...shape(x.text, x.levels[0]?.vars ?? {}) }));
  const items = (p: TftPack) => list((i) => tftItemKind(i.kind), p.set.items, 'item', ({ recipe: _, ...i }) => ({ ...i, ...shape(i.text, i.vars) }));
  const recipes = (p: TftPack) => list('recipe', p.set.items.filter((i) => i.recipe), 'item', (i) => ({ name: i.name, recipe: i.recipe }));
  const augments = (p: TftPack) => list('augment', p.augments, 'augment', (x) => ({ ...x, ...shape(x.text, x.vars) }));
  const odds = (p: TftPack) => things('shop odds', Object.fromEntries(Object.entries(p.odds ?? p.rules?.odds.value ?? {}).map(([l, o]) => [l, { name: `Level ${l}`, odds: o }])), `${t}:odds`);
  const economy = (p: TftPack): Thing[] => {
    if (!p.rules) return [];
    const { odds: _, patch: _p, ...r } = p.rules;
    return things('economy', Object.fromEntries(Object.entries({ ...r, streakInFile: p.streak }).filter(([, v]) => v !== null).map(([k, v]) => [k, { name: k, value: v !== null && typeof v === 'object' && 'value' in v ? v.value : v }])), `${t}:economy`);
  };
  return [
    ...compare(units(a), units(b)), ...compare(traits(a), traits(b)), ...compare(items(a), items(b)),
    // The recipe of a new or a removed item is already part of that item's own line.
    ...compare(recipes(a), recipes(b)).filter((e) => [a, b].every((p) => p.set.items.some((i) => i.id === e.id))),
    ...part('augments', a.augments.length ? augments(a) : null, augments(b)),
    ...part('shop odds', filled(a.odds ?? a.rules?.odds.value) ? odds(a) : null, odds(b)),
    ...part('economy', a.rules ? economy(a) : null, economy(a.rules && !a.streak ? { ...b, streak: null } : b)),
  ];
}
/** What stored results depend on, for marking and clearing them. */
export const tagsOf = (d: Diff): string[] => [...new Set(d.entries.filter((e) => e.kind !== 'icon' && e.nature !== 'text').map((e) => e.tag))].sort();
