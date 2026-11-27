import type { DDragon } from '../hooks/useDDragon';
import type { Build, BuildImportInput, ImportReport } from '../types/build';

/** Build -> Rust command payload. Spells are only included while in champion select. */
export function toImportInput(build: Build, opts: { includeSpells: boolean }): BuildImportInput {
  const blocks = [
    { name: 'Starter', itemIds: build.items.starter },
    { name: 'Core', itemIds: build.items.core },
    { name: 'Situational: Anti-AD', itemIds: build.items.situational.antiAD ?? [] },
    { name: 'Situational: Anti-AP', itemIds: build.items.situational.antiAP ?? [] },
    { name: 'Situational: Anti-Burst', itemIds: build.items.situational.antiBurst ?? [] },
    { name: 'Situational: Anti-Heal', itemIds: build.items.situational.antiHeal ?? [] },
    { name: 'Situational: Anti-Tank', itemIds: build.items.situational.antiTank ?? [] },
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
    return { ok: true, message: `✓ Runes & Build Imported to Client${spells}` };
  }
  const reasons = failed.map(([n, r]) => `${n}: ${r.error ?? 'failed'}`).join(' · ');
  return {
    ok: false,
    message: done.length ? `Partly imported (${done.join(', ')}). ${reasons}` : `Import failed. ${reasons}`,
  };
}
