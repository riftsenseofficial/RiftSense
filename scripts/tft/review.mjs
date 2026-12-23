// Marks the mechanics of a full TFT set as read by a person: writes their fingerprints to reviewed.ts.
// Usage: node scripts/tft/review.mjs [file.json]            list what changed (default: the set in the app)
//        node scripts/tft/review.mjs [file.json] --accept   after reading every changed description
import fs from 'node:fs';
import { fingerprintOf, mechanicIdOf, simulatedMechanics } from '../../src/intelligence/tft/coverage.ts';
import REVIEWED from '../../src/intelligence/tft/reviewed.ts';
import { TftSet } from '../../src/intelligence/tft/sets.ts';

const args = process.argv.slice(2), accept = args.includes('--accept'), dir = new URL('../../src/intelligence/tft/', import.meta.url);
const data = JSON.parse(fs.readFileSync(args.find((a) => a !== '--accept') ?? new URL('data/set17.json', dir), 'utf8'));
const next = {};
for (const m of simulatedMechanics(new TftSet(data))) {
  const id = mechanicIdOf(m), now = fingerprintOf(m);
  next[id] = now;
  if (REVIEWED[id] !== now) console.log(`${id} ${m.name}: ${REVIEWED[id] ? 'changed' : 'new'}\n  ${'ability' in m ? m.ability?.text : m.text}`);
}
for (const id of Object.keys(REVIEWED)) if (!next[id]) console.log(`${id}: gone from this patch`);
if (accept) {
  fs.writeFileSync(new URL('reviewed.ts', dir), `/** Fingerprints of the fight mechanics as read on patch ${data.patch} (scripts/tft/review.mjs). */\nconst REVIEWED: Record<string, string> = {\n${Object.entries(next).map(([k, v]) => `  '${k}': '${v}',`).join('\n')}\n};\nexport default REVIEWED;\n`);
  console.log('Written.');
}
