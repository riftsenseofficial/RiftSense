// Writes docs/CHAMPION_COVERAGE.md from the code and the patch data.
// Usage: node scripts/theory/coverage-doc.mjs [--check]   (--check only says whether the file is current)
import fs from 'node:fs';
import { coverage } from '../../src/intelligence/theory/coverage.ts';
import { LATEST_PATCH, PATCHES } from '../../src/intelligence/theory/patches.ts';

const root = new URL('../../', import.meta.url);
const read = (p) => JSON.parse(fs.readFileSync(new URL(`src/intelligence/theory/patches/${p}.json`, root), 'utf8'));
const NEXT = ['Jax', 'Diana', 'Viego', 'JarvanIV', 'Trundle', 'XinZhao', 'Vi'];
const TRUST = { verified: 'Verified', assumed: 'Assumption', unsupported: 'Not simulated' };
const p = read(LATEST_PATCH);
const c = coverage(p);
const part = (id) => { const [, ch, x] = id.split(':'); const k = p.kits[ch]; return x === 'P' ? `Passive: ${k.passive.name}` : `${x}: ${k.slots[x].name}`; };
const row = (cells) => `| ${cells.map((x) => String(x ?? '').replace(/\|/g, '/')).join(' | ')} |`;
const named = (list, of) => list.map((m) => ({ ...m, name: of[m.id.split(':')[1]].name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
const table = (list) => [row(['Name', 'State', 'What is assumed or missing']), '| --- | --- | --- |', ...list.map((m) => row([m.name, TRUST[m.trust], m.note?.en]))];
const out = [
  '# Coverage of RiftSense Theory', '',
  `Written by \`node scripts/theory/coverage-doc.mjs\` from the code and the data of patch ${p.patch}. Do not edit by hand: a test compares it.`, '',
  '- **Verified:** the numbers come from the game files, the rule from the game\'s own description or a documented reference, and a test compares it with a calculation done by hand.',
  '- **Assumption:** the numbers come from the game files and are tested the same way, but part of the rule is our reading, which is written next to it.',
  '- **Not simulated:** it does nothing in the simulation, and the Build Lab says so. Stats of such an item still count.', '',
  '"Verified" does not mean measured in the live game. No result has been compared with the practice tool yet.', '',
  '## By patch', '', row(['Patch', 'Champion parts', 'Items', 'Runes']), '| --- | --- | --- | --- |',
  ...PATCHES.map((n) => { const x = coverage(read(n)).count; const f = (y) => `${y.verified} verified, ${y.assumed} assumption, ${y.unsupported} not simulated`; return row([n, f(x.champions), f(x.items), f(x.runes)]); }), '',
  '## Champions', '',
  ...Object.entries(c.champions).flatMap(([id, list]) => [`### ${p.champions[id].name}`, '', ...table(list.map((m) => ({ ...m, name: part(m.id) }))), '']),
  '### Next', '', `${NEXT.map((x) => p.champions[x].name).join(', ')}. Until then these and all other champions fight with basic attacks, items and runes only.`, '',
  '### Attack wind-up', '', `The game files give no wind-up for: ${Object.values(p.champions).filter((x) => x.windup === null).map((x) => x.name).sort().join(', ') || 'none'}. For these 30% of the attack period is used, and the Build Lab lists it as an assumption.`, '',
  '## Items', '', ...table(named(c.items, p.items)), '',
  '## Runes', '', ...table(named(c.runes, p.runes)), '',
].join('\n');
const file = new URL('docs/CHAMPION_COVERAGE.md', root);
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== out) { console.error('docs/CHAMPION_COVERAGE.md is out of date: run node scripts/theory/coverage-doc.mjs'); process.exit(1); }
} else fs.writeFileSync(file, out);
