import { text, type PatchData, type RunePage, type Text } from './types.ts';

export interface Problem { items?: number[]; runes?: number[]; message: Text }
export const MAX_ITEMS = 6;

/** Group names players know; other groups are named by their items. */
const GROUP_NAME: Record<string, Text> = {
  'Items/ItemGroups/Boots': text('boots', 'čizme'),
  'Items/ItemGroups/LastWhisper': text('the Last Whisper group', 'grupa Last Whisper'),
  'Items/ItemGroups/LifelineItems': text('Lifeline items', 'Lifeline itemi'),
  'Items/ItemGroups/CleaveItems': text('Hydra items', 'Hydra itemi'),
  'Items/ItemGroups/ImmolateItems': text('Immolate items', 'Immolate itemi'),
  '{8b55a7b3}': text('Spellblade items', 'Spellblade itemi'),
};

/** Everything that stops this set of items from being bought together on this patch. */
export function buildProblems(patch: PatchData, ids: number[], champion?: string): Problem[] {
  const out: Problem[] = [];
  if (ids.length > MAX_ITEMS) out.push({ items: ids, message: text(`${ids.length} items do not fit in ${MAX_ITEMS} slots.`, `${ids.length} itema ne staje u ${MAX_ITEMS} mjesta.`) });
  const seen = new Set<number>();
  const byGroup = new Map<string, number[]>();
  for (const id of ids) {
    const it = patch.items[id];
    if (!it) { out.push({ items: [id], message: text(`Item ${id} is not sold on patch ${patch.patch}.`, `Item ${id} se ne prodaje na patchu ${patch.patch}.`) }); continue; }
    if (it.needs) out.push({ items: [id], message: text(`${it.name} cannot be bought with gold alone.`, `${it.name} se ne može kupiti samo za gold.`) });
    const c = champion ? patch.champions[champion] : undefined;
    if (c && it.only && !it.only.includes(c.range > 300 ? 'Ranged' : 'Melee')) out.push({ items: [id], message: text(`${it.name} is for ranged champions only.`, `${it.name} je samo za ranged šampione.`) });
    if (c && it.champion && it.champion !== champion) out.push({ items: [id], message: text(`${it.name} is only for ${it.champion}.`, `${it.name} je samo za šampiona ${it.champion}.`) });
    if (it.unique && seen.has(id)) out.push({ items: [id], message: text(`Only one ${it.name} is allowed.`, `Dozvoljen je samo jedan ${it.name}.`) });
    seen.add(id);
    for (const g of it.groups) byGroup.set(g, [...(byGroup.get(g) ?? []), id]);
  }
  const reported = new Set<string>();
  for (const [g, list] of byGroup) {
    const max = patch.groups[g];
    const own = [...new Set(list)];
    if (!max || list.length <= max || own.length < 2) continue;
    const key = [...own].sort().join();
    if (reported.has(key)) continue;
    reported.add(key);
    const names = own.map((i) => patch.items[i].name);
    const n = GROUP_NAME[g];
    out.push({ items: own, message: text(`${names.join(' and ')} cannot be bought together${n ? ` (${n.en}: ${max})` : ''}.`, `${names.join(' i ')} ne mogu zajedno${n ? ` (${n.sr}: ${max})` : ''}.`) });
  }
  return out;
}
export const isLegal = (patch: PatchData, ids: number[], champion?: string) => buildProblems(patch, ids, champion).length === 0;
/** Gold for a whole build. */
export const buildCost = (patch: PatchData, ids: number[]) => ids.reduce((s, i) => s + (patch.items[i]?.total ?? 0), 0);

export function runeProblems(patch: PatchData, r: RunePage): Problem[] {
  const out: Problem[] = [];
  const bad = (runes: number[], en: string, sr: string) => out.push({ runes, message: text(en, sr) });
  const name = (id: number) => patch.runes[id]?.name ?? String(id);
  const p = patch.styles.find((s) => s.id === r.primary);
  const s = patch.styles.find((x) => x.id === r.secondary);
  if (!p) { bad([], `Rune tree ${r.primary} does not exist on patch ${patch.patch}.`, `Stablo runa ${r.primary} ne postoji na patchu ${patch.patch}.`); return out; }
  if (!p.keystones.includes(r.keystone)) bad([r.keystone], `${name(r.keystone)} is not a ${p.name} keystone on patch ${patch.patch}.`, `${name(r.keystone)} nije ${p.name} keystone na patchu ${patch.patch}.`);
  if (r.minors.length > 3) bad(r.minors, 'Three smaller runes at most in the first tree.', 'Najviše tri manje rune u prvom stablu.');
  const rows = r.minors.map((m) => p.rows.findIndex((row) => row.includes(m)));
  r.minors.forEach((m, i) => { if (rows[i] < 0) bad([m], `${name(m)} is not in ${p.name} on patch ${patch.patch}.`, `${name(m)} nije u stablu ${p.name} na patchu ${patch.patch}.`); });
  if (new Set(rows).size !== rows.length) bad(r.minors, `Only one rune per row of ${p.name}.`, `Samo jedna runa po redu u stablu ${p.name}.`);
  if (r.secondaryMinors.length) {
    if (!s || s.id === p.id) bad(r.secondaryMinors, 'The second tree must differ from the first.', 'Drugo stablo mora biti različito od prvog.');
    else {
      const sr = r.secondaryMinors.map((m) => s.rows.findIndex((row) => row.includes(m)));
      r.secondaryMinors.forEach((m, i) => { if (sr[i] < 0) bad([m], `${name(m)} is not in ${s.name} on patch ${patch.patch}.`, `${name(m)} nije u stablu ${s.name} na patchu ${patch.patch}.`); });
      if (sr.length > 2) bad(r.secondaryMinors, 'Two runes at most in the second tree.', 'Najviše dvije rune u drugom stablu.');
      if (new Set(sr).size !== sr.length) bad(r.secondaryMinors, `Two runes of ${s.name} must come from different rows.`, `Dvije rune iz stabla ${s.name} moraju biti iz različitih redova.`);
    }
  }
  if (r.shards.length > patch.shards.length) bad(r.shards, 'Three shards at most.', 'Najviše tri mala bonusa.');
  r.shards.forEach((x, i) => { if (!patch.shards[i]?.includes(x)) bad([x], `${name(x)} does not exist in shard row ${i + 1}.`, `${name(x)} ne postoji u redu ${i + 1} malih bonusa.`); });
  return out;
}
