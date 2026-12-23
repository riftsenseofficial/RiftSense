import type { Calc, Part } from '../../theory/types.ts';
import { lineOf, type Pack, type Pending } from '../schema.ts';
import { diffCheck, lolChecks, simulated, tftChecks, type Check } from './checks.ts';
import { diffPacks, same, tagsOf, type Change, type Diff, type Entry, type Kind } from './diff.ts';
import { lolUnreviewed, models, pendingOf, tftUnreviewed, type Model, type Unreviewed } from './models.ts';

/** The twelve steps of an update, in order. */
export const STEPS = [
  ['sources', 'Check the permitted sources'], ['versions', 'Look for new versions'], ['download', 'Download the data'], ['schema', 'Validate the schema'], ['compare', 'Compare with the version before'], ['mechanics', 'Find changed mechanics'],
  ['invalidate', 'Mark affected cached results'], ['tests', 'Run the regression tests'], ['models', 'Check the models'], ['report', 'Write the change report'], ['review', 'Ready for review'], ['publish', 'Publish'],
] as const;
export type StepId = (typeof STEPS)[number][0];
export interface Step { id: StepId; name: string; status: 'done' | 'failed' | 'skipped' | 'waiting'; detail: string }
export interface CodeTests { passed: number; failed: number; names: string[] }
export interface Notes { url: string | null; read: boolean; /** Known names with a heading in the patch notes. */ mentioned: string[] }
export interface Baseline { version: string; build: string; /** null = the data inside the app. */ sha256: string | null; revision: number | null }
export interface Report {
  v: 1; game: 'lol' | 'tft'; line: string; version: string; patch: string; tftSet: number | null; build: string; live: boolean; createdAt: string;
  baseline: Baseline | null; correction: boolean;
  steps: Step[]; counts: Partial<Record<Kind, Record<Entry['nature'], number>>>; entries: Entry[]; first: string[]; tags: string[];
  checks: Check[]; codeTests: CodeTests | null; models: Model[]; pending: Pending[]; mechanics: Unreviewed[]; notes: Notes; ready: boolean;
}

/** Equal in everything a player or a calculation can see. The build number alone is no reason for a release. */
export function sameData(a: Pack, b: Pack): boolean {
  const bare = (p: Pack) => (p.kind === 'lol'
    ? { ...p, build: '', notes: '', theory: { ...p.theory, gameVersion: '', ddragon: '', conflicts: [] }, icons: p.icons.files }
    : { ...p, build: '', notes: '', set: { ...p.set, source: '' }, rules: p.rules && { ...p.rules, patch: '', odds: p.rules.odds.value } });
  return a.version === b.version && same(bare(a), bare(b));
}

export interface AssessInput { before: Pack | null; baseline: Baseline | null; after: Pack; codeTests: CodeTests | null; notes: Notes; knownItems: number[] | null; now: Date; versions: string; approved?: Record<string, string> }
/** Steps 5 to 11 on a pack that has already passed the schema. Pure: the same input always gives the same report. */
export function assess(i: AssessInput): Report {
  const { before, after } = i, diff: Diff = before ? diffPacks(before, after) : { entries: [], first: ['everything'] };
  const checks: Check[] = after.kind === 'lol' ? (before?.kind === 'lol' ? lolChecks(before, after, diff) : lolChecks(after, after, diff)) : tftChecks(before?.kind === 'tft' ? before : null, after, before ? diff : null);
  if (before) checks.push(diffCheck(before, after, diff));
  if (after.kind === 'lol' && before?.kind === 'lol') {
    const [was, now] = [simulated(before), simulated(after)], sum = (c: { verified: number; assumed: number }) => c.verified + c.assumed;
    checks.push({ id: 'coverage', name: 'Simulated mechanics', status: (['champions', 'items', 'runes'] as const).some((k) => sum(now[k]) < sum(was[k])) ? 'warn' : 'pass', detail: (['champions', 'items', 'runes'] as const).map((k) => `${k === 'champions' ? 'abilities' : k} ${sum(was[k])} before, ${sum(now[k])} now`).join('; ') });
  }
  const names = new Set(diff.entries.flatMap((e) => [e.name, ...(e.tag.startsWith('lol:champion:') && after.kind === 'lol' ? [after.theory.champions[e.tag.slice(13)]?.name ?? ''] : [])])), silent = i.notes.mentioned.filter((n) => !names.has(n));
  if (before && !i.baseline?.sha256 && before.version === after.version) silent.length = 0; // The shipped data already holds this patch.
  if (silent.length) checks.push({ id: 'notes', name: 'Patch notes', status: 'warn', detail: `In the patch notes, but without a change in the data: ${silent.join(', ')}. Read the notes; nothing is taken from their text.` });
  if (after.kind === 'lol' && !i.notes.read) checks.push({ id: 'notes', name: 'Patch notes', status: 'warn', detail: 'They could not be read, so nothing was cross-checked. Open the link and compare the names by hand.' });
  const open = after.kind === 'lol' ? lolUnreviewed(after, i.approved) : tftUnreviewed(after, i.approved);
  // A mechanic that has been waiting since the version before is still listed: it is still switched off.
  const pending = pendingOf(after, before ? diff : null, open, checks.filter((c) => c.status === 'warn'));
  const tags = tagsOf(diff), failed = checks.filter((c) => c.status === 'fail'), codeOk = !!i.codeTests && i.codeTests.failed === 0 && i.codeTests.passed > 0, ready = !failed.length && codeOk;
  const mechanics = diff.entries.filter((e) => e.nature === 'mechanic').length, fresh = pending.filter((p) => !p.known).length;
  const detail: Record<StepId, [Step['status'], string]> = {
    sources: ['done', 'Only Riot Data Dragon, the unpacked game files and the official patch notes'], versions: ['done', i.versions], download: ['done', after.build], schema: ['done', `Format ${after.format}, every field checked`],
    compare: ['done', before ? `${diff.entries.length} changes against ${i.baseline?.version ?? before.version}${i.baseline?.sha256 ? '' : ' (data in the app)'}` : 'Nothing to compare with'], mechanics: ['done', mechanics ? `${mechanics} mechanics changed, ${open.length} simulated ones switched off` : 'No description or formula changed'],
    invalidate: ['done', tags.length ? `${tags.length} things: results that use them are marked, caches are cleared when it is published` : 'Nothing depends on a change'],
    tests: [ready ? 'done' : 'failed', !i.codeTests ? 'The tests of the code were not run' : `${i.codeTests.passed} code tests passed, ${i.codeTests.failed} failed; ${checks.length - failed.length} of ${checks.length} data checks passed`],
    models: ['done', 'See the list of models'], report: ['done', 'This page'], review: ready ? ['waiting', fresh ? `${fresh} things to look at` : 'Nothing open'] : ['skipped', 'Not until the failed tests are solved'], publish: [ready ? 'waiting' : 'skipped', ready ? 'A person decides' : 'Not possible'],
  };
  const counts: Report['counts'] = {};
  for (const e of diff.entries) (counts[e.kind] ??= { numbers: 0, mechanic: 0, text: 0, added: 0, removed: 0 })[e.nature]++;
  return {
    v: 1, game: after.kind, line: lineOf(after), version: after.version, patch: after.patch, tftSet: after.kind === 'tft' ? after.set.set : null, build: after.build, live: after.kind === 'lol' || after.live, createdAt: i.now.toISOString(), baseline: i.baseline, correction: before?.version === after.version,
    steps: STEPS.map(([id, name]) => ({ id, name, status: detail[id][0], detail: detail[id][1] })), counts, entries: diff.entries.map((e) => ({ ...e, changes: e.changes.map(readable) })), first: diff.first, tags, checks, codeTests: i.codeTests, models: models(before, after, open, i.knownItems), pending, mechanics: open, notes: i.notes, ready,
  };
}

const isPart = (x: unknown): x is Part => typeof x === 'object' && x !== null && 'k' in x;
/** A formula as the game file has it, in words. */
export function partText(p: Part): string {
  switch (p.k) {
    case 'n': return String(p.v);
    case 'v': case 'ref': return p.v;
    case 's': return `${partText(p.c)} x ${p.f} ${p.s}`;
    case 'lvl': return `${p.a} to ${p.b} by level`;
    case 'lvlv': return `${p.a} to ${p.b} by level`;
    case 'bp': return `${p.a} from level 1${p.per ? `, +${p.per} per level` : ''}${p.at.map(([l, per, once]) => `, from level ${l}: +${per} per level${once ? ` and +${once}` : ''}`).join('')}`;
    case '+': return `(${p.p.map(partText).join(' + ')})`;
    case '*': return p.p.map(partText).join(' x ');
    case 'unknown': return 'a part the files do not explain';
  }
}
const isCalc = (x: unknown): x is Calc => typeof x === 'object' && x !== null && Array.isArray((x as Calc).parts);
const show = (x: unknown): string => {
  if (x === null || x === undefined) return 'none';
  if (isCalc(x)) return `${x.parts.map(partText).join(' + ')}${x.mult ? `, times ${partText(x.mult)}` : ''}${x.ranged ? `, for ranged champions times ${partText(x.ranged)}` : ''}`;
  if (Array.isArray(x)) return !x.length ? 'empty' : x.every(isPart) ? x.map(partText).join(' + ') : x.every((y) => typeof y !== 'object') ? (x.length > 1 && x.every((y) => y === x[0]) ? String(x[0]) : x.join(' / ')) : JSON.stringify(x);
  if (typeof x === 'number') return String(Number(x.toPrecision(6)));
  return isPart(x) ? partText(x) : typeof x === 'object' ? JSON.stringify(x) : String(x);
};
/** Short names of the data files, for a person. */
const LABELS: Record<string, string> = {
  hp: 'health', hpG: 'health per level', hpPerLevel: 'health per level', ad: 'attack damage', adG: 'attack damage per level', armorG: 'armor per level', armorPerLevel: 'armor per level', mr: 'magic resist', mrG: 'magic resist per level', mrPerLevel: 'magic resist per level',
  as: 'attack speed', asRatio: 'attack speed ratio', asG: 'attack speed per level', hpReg: 'health regeneration', hpRegG: 'health regeneration per level', ms: 'move speed', mp: 'mana', mpG: 'mana per level', mpReg: 'mana regeneration', mpRegG: 'mana regeneration per level',
  crit: 'critical strike damage', windup: 'attack wind-up', cd: 'cooldown', cost: 'cost', total: 'price', base: 'recipe price', from: 'built from', into: 'builds into', critChance: 'critical strike chance', haste: 'ability haste', xp: 'experience', teamXp: 'experience for the team', teamGold: 'gold for the team',
  attackSpeed: 'attack speed', moveSpeed: 'move speed', armorPen: 'armor penetration', magicPen: 'magic penetration', magicPenFlat: 'flat magic penetration', startMana: 'starting mana', critDamage: 'critical strike damage', file: 'picture',
};
/** "values.BaseDamage" -> "BaseDamage", "stats.haste" -> "ability haste", "calcs.TotalDamage" -> "formula TotalDamage". */
export const label = (path: string): string => path.split('.').filter((x, i, l) => !((x === 'stats' || x === 'values' || x === 'vars') && i < l.length - 1)).map((x) => (x === 'calcs' ? 'formula' : LABELS[x] ?? x)).join(' ');
const readable = (c: Change): Change => ({ path: label(c.path), before: show(c.before).slice(0, 600), after: show(c.after).slice(0, 600) });
export const changeText = (c: Change): string => `${c.path}: ${c.before} → ${c.after}`;
const NATURE: Record<Entry['nature'], string> = { numbers: 'numbers', mechanic: 'mechanic changed', text: 'text', added: 'new', removed: 'removed' };
/** The report for a person, as Markdown. */
export function markdown(r: Report): string {
  const out = [`# ${r.game === 'lol' ? 'League of Legends' : `Teamfight Tactics, set ${r.tftSet}`}: ${r.patch}`, '', `Build ${r.build}. Compared with ${r.baseline ? `${r.baseline.version}${r.baseline.sha256 ? `, revision ${r.baseline.revision}` : ' (data in the app)'}` : 'nothing'}. ${r.ready ? '**Ready for review.**' : '**Not ready: a test failed.**'}`, ''];
  out.push('## Steps', '', ...r.steps.map((s, i) => `${i + 1}. ${s.name}: ${s.status}. ${s.detail}`), '');
  const fresh = r.pending.filter((p) => !p.known), known = r.pending.filter((p) => p.known);
  out.push(`## To look at (${fresh.length})`, '', ...(fresh.length ? fresh.map((p) => `- ${p.reason}`) : ['Nothing.']), '');
  out.push('## Tests', '', r.codeTests ? `- Code: ${r.codeTests.passed} passed, ${r.codeTests.failed} failed${r.codeTests.names.length ? ` (${r.codeTests.names.join('; ')})` : ''}` : '- Code: not run', ...r.checks.map((c) => `- ${c.name}: ${c.status}. ${c.detail}`), '');
  out.push('## Models', '', ...r.models.map((m) => `- ${m.name}: ${m.status}. ${m.detail}`), '', `## Changes (${r.entries.length})`, '');
  if (r.first.length) out.push(`Recorded for the first time: ${r.first.join(', ')}.`, '');
  for (const kind of Object.keys(r.counts) as Kind[]) {
    const l = r.entries.filter((e) => e.kind === kind);
    out.push(`### ${kind[0]!.toUpperCase()}${kind.slice(1)} (${l.length})`, '');
    if (kind === 'icon') { out.push(l.map((e) => `${e.name} (${NATURE[e.nature]})`).join(', '), ''); continue; }
    for (const e of l) out.push(`- **${e.name}** (${NATURE[e.nature]}${e.formula ? ', formula' : ''})`, ...e.changes.map((c) => `  - ${changeText(c)}`), ...(e.more ? [`  - and ${e.more} more`] : []));
    out.push('');
  }
  out.push('## Never read from the files', '', ...known.map((p) => `- ${p.reason}`), '', `Patch notes: ${r.notes.url ?? 'no link'}${r.notes.read ? '' : ' (not read)'}. They are only used as a cross-check of names, never as a source of numbers.`, '');
  return out.join('\n');
}
