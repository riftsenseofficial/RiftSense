import type { DDragon } from '../hooks/useDDragon';
import type { Build, BuildImportInput, ImportReport, SituationalKey } from '../types/build';

const SIT_LABEL: Record<SituationalKey, string> = {
  antiAD: 'Anti-AD',
  antiAP: 'Anti-AP',
  antiBurst: 'Anti-Burst',
  antiHeal: 'Anti-Heal',
  antiTank: 'Anti-Tank',
};
const SIT_DEFAULT_ORDER: SituationalKey[] = ['antiAD', 'antiAP', 'antiBurst', 'antiHeal', 'antiTank'];

/** Shop block header, e.g. "Situational: Anti-Burst vs Zed, Evelynn". */
function situationalTitle(key: SituationalKey, vs: string[] | undefined): string {
  const names = (vs ?? []).slice(0, 3);
  return `Situational: ${SIT_LABEL[key]}${names.length ? ` vs ${names.join(', ')}` : ''}`;
}

/**
 * Build -> Rust command payload. Spells are only included while in champion select.
 * Situational blocks go in threat order (biggest threat of this draft first) and name the enemy
 * champions they answer, so the in-game shop page reads like the draft.
 */
export function toImportInput(build: Build, opts: { includeSpells: boolean }): BuildImportInput {
  const order = [
    ...(build.situationalOrder ?? []),
    ...SIT_DEFAULT_ORDER.filter((k) => !(build.situationalOrder ?? []).includes(k)),
  ];
  const blocks = [
    { name: 'Starter', itemIds: build.items.starter },
    { name: 'Core', itemIds: build.items.core },
    ...order.map((k) => ({ name: situationalTitle(k, build.situationalVs?.[k]), itemIds: build.items.situational[k] ?? [] })),
  ].filter((b) => b.itemIds.length > 0);

  return {
    runes: {
      name: build.label,
      primaryStyleId: build.runes.primaryStyleId,
      subStyleId: build.runes.subStyleId,
      selectedPerkIds: build.runes.selectedPerkIds,
    },
    spells: opts.includeSpells ? { spell1Id: build.spells[0], spell2Id: build.spells[1] } : undefined,
    itemSet: { title: build.label, championId: build.championId || null, blocks },
  };
}

/** The slice of Data Dragon the rune fitter needs. */
interface RuneDD {
  ready: boolean;
  style: (id: number) => { slots: { id: number; name: string }[][] } | undefined;
  perkName: (id: number) => string;
}

/**
 * Make the rune page legal for THIS patch before it goes to the client, using Data Dragon's
 * runesReforged (the same tree layout the client uses):
 *   - primary: one rune per row (keystone + 3 rows), each from the primary tree
 *   - secondary: two runes from two DIFFERENT non-keystone rows of the secondary tree
 * A rune that moved rows is put back in its row; one that no longer exists is replaced by the
 * first rune of that row. Each change is reported. Stat shards (last 3) are left as they are
 * (they already come from the client when connected). Unknown trees: returned unchanged.
 */
export function fitRunesToPatch(build: Build, dd: RuneDD): { build: Build; fixes: string[] } {
  if (!dd.ready) return { build, fixes: [] };
  const primary = dd.style(build.runes.primaryStyleId);
  const sub = dd.style(build.runes.subStyleId);
  if (!primary || !sub || primary.slots.length < 4 || sub.slots.length < 4) return { build, fixes: [] };

  const ids = build.runes.selectedPerkIds;
  const wantPrimary = ids.slice(0, 4);
  const wantSub = ids.slice(4, 6);
  const shards = ids.slice(6, 9);
  const fixes: string[] = [];
  const inRow = (row: { id: number }[], id: number) => row.some((p) => p.id === id);

  const outPrimary = primary.slots.slice(0, 4).map((row, i) => {
    const asked = wantPrimary[i];
    if (asked !== undefined && inRow(row, asked)) return asked;
    const moved = wantPrimary.find((id) => inRow(row, id));
    const pick = moved ?? row[0]?.id ?? 0;
    if (asked !== undefined && pick !== asked) fixes.push(`${dd.perkName(asked)} → ${dd.perkName(pick)}`);
    return pick;
  });

  const rowOf = (id: number) => sub.slots.findIndex((row, i) => i > 0 && inRow(row, id));
  const usedRows = new Set<number>();
  const outSub: number[] = [];
  for (const id of wantSub) {
    const r = rowOf(id);
    if (r > 0 && !usedRows.has(r)) {
      usedRows.add(r);
      outSub.push(id);
    } else {
      fixes.push(`${dd.perkName(id)} removed (not in a free secondary row this patch)`);
    }
  }
  for (let r = 1; r < sub.slots.length && outSub.length < 2; r++) {
    if (usedRows.has(r)) continue;
    const first = sub.slots[r]?.[0]?.id;
    if (first) {
      usedRows.add(r);
      outSub.push(first);
      fixes.push(`added ${dd.perkName(first)}`);
    }
  }
  if (!fixes.length) return { build, fixes };
  return {
    build: { ...build, runes: { ...build.runes, selectedPerkIds: [...outPrimary, ...outSub, ...shards] } },
    fixes,
  };
}

/** Ids that Data Dragon doesn't know (typo, or the patch changed them). Empty = looks valid. */
export function validateBuild(dd: DDragon, build: Build): string[] {
  if (!dd.ready) return [];
  const issues: string[] = [];
  if (!dd.style(build.runes.primaryStyleId)) issues.push(`Unknown rune tree ${build.runes.primaryStyleId}`);
  if (!dd.style(build.runes.subStyleId)) issues.push(`Unknown rune tree ${build.runes.subStyleId}`);
  // Perks 0-5 are real runes; 6-8 are stat shards (not in runesReforged.json).
  build.runes.selectedPerkIds.slice(0, 6).forEach((id) => {
    if (!dd.perk(id)) issues.push(`Unknown rune ${id}`);
  });
  build.spells.forEach((id) => {
    if (!dd.spell(id)) issues.push(`Unknown summoner spell ${id}`);
  });
  const allItems = [
    ...build.items.starter,
    ...build.items.core,
    ...(build.items.situational.antiAD ?? []),
    ...(build.items.situational.antiAP ?? []),
    ...(build.items.situational.antiBurst ?? []),
    ...(build.items.situational.antiHeal ?? []),
    ...(build.items.situational.antiTank ?? []),
  ];
  new Set(allItems).forEach((id) => {
    if (!dd.item(id)) issues.push(`Unknown item ${id}`);
  });
  return issues;
}

/** Turn the per-step report into one toast. */
export function summarizeReport(report: ImportReport): { ok: boolean; message: string } {
  const steps: [string, ImportReport['runes']][] = [
    ['Runes', report.runes],
    ['Spells', report.spells],
    ['Build', report.itemSet],
  ];
  const done = steps.filter(([, r]) => r?.ok).map(([n]) => n);
  const failed = steps.filter(([, r]) => r && !r.ok) as [string, NonNullable<ImportReport['runes']>][];

  if (failed.length === 0) {
    const spells = report.spells?.ok ? ' + Spells' : '';
    // Say exactly what reached the client (Live Sync can switch runes / items off).
    if (report.runes?.ok && !report.itemSet) return { ok: true, message: `✓ Runes imported to client!${spells}` };
    if (!report.runes && report.itemSet?.ok) return { ok: true, message: `✓ Build imported to client!${spells}` };
    if (!report.runes && !report.itemSet) return { ok: true, message: '✓ Spells imported to client!' };
    return { ok: true, message: `✓ Runes & Build Imported to Client${spells}` };
  }
  const reasons = failed.map(([n, r]) => `${n}: ${r.error ?? 'failed'}`).join(' · ');
  return {
    ok: false,
    message: done.length ? `Partly imported (${done.join(', ')}). ${reasons}` : `Import failed. ${reasons}`,
  };
}
