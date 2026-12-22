// Marks the mechanics of a patch as read by a person: writes their fingerprints to reviewed.ts.
// Usage: node scripts/theory/review.mjs <patch>            list what changed
//        node scripts/theory/review.mjs <patch> --accept   after reading every changed description
import fs from 'node:fs';
import { allMechanicIds, fingerprint } from '../../src/intelligence/theory/coverage.ts';
import REVIEWED from '../../src/intelligence/theory/reviewed.ts';

const [patch, flag] = process.argv.slice(2);
if (!patch) { console.error('Usage: node scripts/theory/review.mjs <patch> [--accept]'); process.exit(1); }
const dir = new URL('../../src/intelligence/theory/', import.meta.url);
const data = JSON.parse(fs.readFileSync(new URL(`patches/${patch}.json`, dir), 'utf8'));
const next = {};
let changed = 0;
for (const id of allMechanicIds()) {
  const now = fingerprint(data, id);
  if (now) next[id] = now;
  if (now === REVIEWED[id]) continue;
  changed++;
  const [kind, a, b] = id.split(':');
  const x = kind === 'item' ? data.items[a] : kind === 'rune' ? data.runes[a] : null;
  console.log(`${id} ${x?.name ?? b ?? ''}: ${now ? (REVIEWED[id] ? 'changed' : 'new') : 'gone from this patch'}`);
  if (x) console.log(`  ${x.text.replace(/\s+/g, ' ')}`);
}
console.log(`${changed} to review on ${patch}.`);
if (flag === '--accept') {
  const lines = Object.entries(next).map(([k, v]) => `  '${k}': '${v}',`).join('\n');
  fs.writeFileSync(new URL('reviewed.ts', dir), `/** Fingerprints of the mechanics as read on patch ${patch} (scripts/theory/review.mjs). */\nconst REVIEWED: Record<string, string> = {\n${lines}\n};\nexport default REVIEWED;\n`);
  console.log('Written.');
}
