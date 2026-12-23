import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';
import { bundledLol, bundledTft } from '../../src/intelligence/gamedata/pipeline/baseline.ts';
import { diffPacks, tagsOf } from '../../src/intelligence/gamedata/pipeline/diff.ts';
import { assess, markdown, sameData, STEPS } from '../../src/intelligence/gamedata/pipeline/report.ts';
import { dataVersion, install, reset, subscribe } from '../../src/intelligence/gamedata/registry.ts';
import { comparePatch, Pack, PACK_FORMAT, type LolPack, type Release, type TftPack } from '../../src/intelligence/gamedata/schema.ts';
import { Updater, type UpdaterDeps } from '../../src/intelligence/gamedata/updater.ts';
import { currentSet, exactPatch, loadSet, rulesOf, sets, simulatedMechanics } from '../../src/intelligence/tft/index.ts';
import { championMechanics, correctionsOf, latestPatch, loadPatch, patches, releaseOfPatch, staleBecause, type PatchData, type SavedSimulation } from '../../src/intelligence/theory/index.ts';
// @ts-expect-error plain JavaScript
import { download, permitted } from '../gamedata/files.mjs';
// @ts-expect-error plain JavaScript
import { headings, notesUrl } from '../gamedata/notes.mjs';

// Vite turns JSON files into modules; here Node does the same for the shipped data.
registerHooks({ load: (url, context, next) => (url.endsWith('.json') ? { format: 'module', shortCircuit: true, source: `export default ${readFileSync(new URL(url), 'utf8')}` } : next(url, context)) });

const file = (p: string) => JSON.parse(readFileSync(new URL(`../../src/intelligence/${p}`, import.meta.url), 'utf8'));
const A = file('theory/patches/16.23.json') as PatchData, B = file('theory/patches/16.24.json') as PatchData;
const lolPack = (theory: PatchData, version = theory.patch): LolPack => ({ ...bundledLol({ ...structuredClone(theory), patch: version }), version, patch: version });
/** A pack as the pipeline builds it. The app's files hold the abilities of the simulated champions only, so the others get a stand-in. */
const full = (theory: PatchData, version?: string): LolPack => {
  const p = lolPack(theory, version), T = p.theory;
  for (const c of Object.keys(T.champions)) T.kits[c] ??= structuredClone(theory.kits.Volibear!);
  p.experience = { ...p.experience, total: Array.from({ length: 17 }, (_, i) => 280 * (i + 1)), respawn: { ...p.experience.respawn, seconds: [10, 12, 14] } };
  p.icons.files = Object.fromEntries([...Object.keys(T.champions), ...Object.keys(T.items)].map((x) => [`${x}.png`, 'h']));
  return p;
};
const tftPack = (n: number, patch = '16.25', live = true, set = n): TftPack => { const d = { ...file(`tft/data/set${n}.json`), set }, rules = rulesOf(n)!; return { ...bundledTft(d, { ...rules, set }, patch, live) }; };
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const release = (p: Pack, o: Partial<Release> = {}): Release & { text: string } => {
  const text = JSON.stringify(p);
  return { sha256: sha(text), game: p.kind, line: p.kind === 'lol' ? 'lol' : `tft-${p.set.set}`, version: p.version, patch: p.patch, tftSet: p.kind === 'tft' ? p.set.set : null, revision: 1, format: PACK_FORMAT, size: text.length, live: p.kind === 'lol' || p.live, approved: {}, disabled: [], corrected: [], ...o, text };
};
afterEach(() => reset());

/** A server and a disk in memory. */
function setup(first: (Release & { text: string })[] = []) {
  const w = { list: first, packs: new Map<string, string>(), disk: new Map<string, unknown>(), asked: [] as string[], online: true, playing: false, problems: [] as string[] };
  const add = (l: (Release & { text: string })[]) => { w.list = l; for (const r of l) w.packs.set(r.sha256, r.text); };
  add(first);
  const deps: UpdaterDeps = {
    get: async (path) => {
      if (!w.online) throw new Error('offline');
      w.asked.push(path);
      if (path.endsWith('/manifest')) return JSON.stringify({ v: 1, releases: w.list.map(({ text: _, ...r }) => r) });
      const t = w.packs.get(path.split('/').pop()!);
      if (t === undefined) throw new Error('HTTP 404');
      return t;
    },
    read: async (d) => structuredClone(w.disk.get(d) ?? null), write: async (d, v) => { if (v === null) w.disk.delete(d); else w.disk.set(d, structuredClone(v)); },
    sha256: async (t) => sha(t), mayRun: () => !w.playing, bundled: { lol: ['16.24', '16.23'], 'tft-17': ['16.24'], 'tft-19': ['16.24'] }, onProblem: (l) => w.problems.push(l),
  };
  return { w, add, make: () => new Updater(deps) };
}

// ------------------------------------------------------------------ sources

test('only https on the listed hosts is downloaded, also after a redirect', async () => {
  assert.ok(permitted('https://ddragon.leagueoflegends.com/api/versions.json'));
  for (const bad of ['http://ddragon.leagueoflegends.com/', 'https://ddragon.leagueoflegends.com.example.com/', 'https://user@raw.communitydragon.org/', 'https://raw.communitydragon.org:8443/', 'file:///etc/passwd']) assert.throws(() => permitted(bad), /Not a permitted source/);
  const fetcher = async () => ({ ok: false, status: 302, headers: new Headers({ location: 'https://example.com/x' }) });
  await assert.rejects(download('https://ddragon.leagueoflegends.com/x', { fetcher }), /Not a permitted source/);
});

test('patch notes give names of headings only', () => {
  assert.equal(notesUrl('16.24'), 'https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-24-notes/');
  const html = '<h3 class="x"><a>Kai&#39;Sa</a></h3><p>Base damage 10 to 500</p><h4>Trinity Force</h4><p>Ekko is mentioned here</p>';
  assert.deepEqual(headings(html, ["Kai'Sa", 'Ekko', 'Trinity Force']), ["Kai'Sa", 'Trinity Force']);
});

// ------------------------------------------------------------------ schema and comparison

test('the shipped data fits the schema, and unknown, missing or impossible fields are refused', () => {
  for (const p of [lolPack(A), lolPack(B), tftPack(17, '16.24'), tftPack(19, '16.24')]) assert.ok(Pack.safeParse(p).success);
  const extra = { ...lolPack(B), script: 'alert(1)' }, missing = lolPack(B) as Partial<LolPack>, wrong = lolPack(B);
  delete missing.theory;
  (wrong.theory.champions.Nocturne as unknown as Record<string, unknown>).ad = '62';
  for (const p of [extra, missing, wrong]) assert.equal(Pack.safeParse(p).success, false);
});

test('16.23 to 16.24: Nocturne and Iceborn Gauntlet changed, and the same data gives no change', () => {
  const d = diffPacks(lolPack(A), lolPack(B)), n = d.entries.find((e) => e.id === 'Nocturne')!;
  assert.deepEqual(n.changes.map((c) => [c.path, c.before, c.after]), [['adG', 2.6, 3], ['armorG', 4.2, 4.6], ['mrG', 1.55, 2.05]]);
  assert.ok(tagsOf(d).includes('lol:champion:Nocturne'));
  assert.ok(d.entries.some((e) => e.kind === 'item'));
  assert.equal(diffPacks(lolPack(B), lolPack(B)).entries.length, 0);
  assert.ok(sameData(lolPack(B), { ...lolPack(B), build: 'another build' }));
  assert.throws(() => diffPacks(tftPack(17), tftPack(19)), /never compared/);
});

const tests = { passed: 1, failed: 0, names: [] }, notes = { url: null, read: true, mentioned: [] };
const judge = (after: Pack, o: Partial<Parameters<typeof assess>[0]> = {}) => assess({ before: full(A), baseline: { version: '16.23', build: 'x', sha256: null, revision: null }, after, codeTests: tests, notes, knownItems: null, now: new Date(0), versions: 'test', ...o });

test('the report has every step, and is ready only when the checks and the code tests pass', () => {
  const r = judge(full(B));
  assert.deepEqual(r.steps.map((s) => s.id), STEPS.map(([id]) => id));
  assert.equal(r.ready, true);
  assert.match(markdown(r), /attack damage per level: 2\.6 → 3/);
  for (const codeTests of [null, { passed: 0, failed: 0, names: [] }, { passed: 402, failed: 1, names: ['x'] }]) assert.equal(judge(full(B), { codeTests }).ready, false);
  const cut = full(B);
  for (const c of Object.keys(cut.theory.champions).slice(0, 60)) delete cut.theory.champions[c];
  const bad = judge(cut);
  assert.equal(bad.ready, false);
  assert.equal(bad.steps.find((s) => s.id === 'publish')!.status, 'skipped');
});

test('a name in the patch notes without a change in the data goes to a person, not into the numbers', () => {
  const r = judge(full(B), { notes: { ...notes, mentioned: ['Nocturne', 'Volibear'] } });
  assert.match(r.pending.map((p) => p.reason).join('\n'), /without a change in the data: Volibear/);
});

// ------------------------------------------------------------------ changed mechanics

test('a mechanic with a new description is switched off until a person accepts exactly that description', async () => {
  const next = full(B, '16.25');
  const slot = championMechanics(B, 'Nocturne').find((m) => m.trust !== 'unsupported')!.id;
  for (const s of Object.values(next.theory.kits.Nocturne!.spells)) s.sig = 'abcdefabcdef';
  const report = judge(next, { before: full(B) });
  assert.equal(report.ready, true, 'numbers may go out; only the mechanic waits');
  const waiting = report.mechanics.find((m) => m.id === slot)!;
  assert.ok(waiting.fingerprint);
  const trust = async (o: Partial<Release>) => { const r = release(next, o); install([r], async () => structuredClone(next)); return championMechanics(await loadPatch('16.25'), 'Nocturne').find((m) => m.id === slot)!.trust; };
  assert.equal(await trust({}), 'unsupported');
  assert.equal(await trust({ approved: { [slot]: 'something else' } }), 'unsupported');
  assert.notEqual(await trust({ approved: { [slot]: waiting.fingerprint! } }), 'unsupported');
  assert.equal(await trust({ approved: { [slot]: waiting.fingerprint! }, disabled: [slot] }), 'unsupported');
});

test('TFT: a unit with a new ability text cannot fight until it is accepted', async () => {
  const p = tftPack(17), known = simulatedMechanics(await loadSet(17)), unit = p.set.units.find((u) => u.ability && known.some((m) => m.id.includes(u.id)))!, id = unit.id;
  unit.ability!.text += ' And now it also heals.';
  assert.ok(Pack.safeParse(p).success);
  const report = assess({ before: tftPack(17, '16.24'), baseline: null, after: p, codeTests: tests, notes, knownItems: null, now: new Date(0), versions: 'test' });
  assert.ok(report.mechanics.some((m) => m.id.includes(id)));
  assert.equal(report.mechanics.length, 1);
});

// ------------------------------------------------------------------ the app side

test('a published patch and a published set reach the app without a new version, and old ones stay as they are', async () => {
  const next = lolPack(B, '16.25');
  next.theory.champions.Nocturne!.ad = 99;
  const { w, make } = setup([release(next), release(tftPack(17, '16.25', true, 20))]);
  let told = 0;
  const off = subscribe(() => told++), before = dataVersion();
  assert.equal(await make().sync(), 'updated');
  assert.equal(told, 1);
  assert.ok(dataVersion() > before);
  assert.deepEqual([latestPatch(), patches()], ['16.25', ['16.25', '16.24', '16.23']]);
  assert.equal((await loadPatch()).champions.Nocturne!.ad, 99);
  assert.equal((await loadPatch('16.24')).champions.Nocturne!.ad, B.champions.Nocturne!.ad);
  assert.deepEqual([releaseOfPatch('16.24'), releaseOfPatch('16.25'), releaseOfPatch('16.20')], ['app', w.list[0]!.sha256, null]);
  await assert.rejects(loadPatch('16.20'), /not available/);
  assert.deepEqual([currentSet(), sets()], [20, [20, 19, 17]]);
  assert.equal(rulesOf(20)!.set, 20);
  assert.equal((await loadSet(19)).set, 19);
  assert.deepEqual([exactPatch(20, '16.25'), exactPatch(19, '16.24'), exactPatch(19, '16.25')], [true, true, false]);
  off();
});

test('a new set without written rules is not offered, and the current one stays', async () => {
  const p = { ...tftPack(19, '16.25', true, 20), rules: null };
  await setup([release(p)]).make().sync();
  assert.deepEqual([currentSet(), sets(), rulesOf(20)], [19, [19, 17], null]);
});

test('offline the stored releases are used, and rolling back returns to the data in the app', async () => {
  const next = lolPack(B, '16.25'), s = setup([release(next)]), first = s.make();
  await first.sync();
  reset();
  s.w.online = false;
  const again = s.make();
  await again.hydrate();
  assert.equal(latestPatch(), '16.25');
  assert.equal((await loadPatch()).patch, '16.25');
  await assert.rejects(again.sync(), /offline/);
  assert.equal(latestPatch(), '16.25');
  s.w.online = true;
  assert.equal(await again.sync(), 'unchanged');
  s.add([]);
  assert.equal(await again.sync(), 'updated');
  assert.equal(latestPatch(), '16.24');
  assert.equal([...s.w.disk.keys()].length, 1, 'the file of the taken back release is gone');
});

test('damaged, foreign and newer data never replaces what works', async () => {
  const good = release(lolPack(B, '16.25')), s = setup([good]), u = s.make();
  await u.sync();
  const bad = release(lolPack(B, '16.26')), tft = release(tftPack(17, '16.26', false));
  s.add([bad, good, tft]);
  s.w.packs.set(bad.sha256, bad.text.replace('16.26', '16.27'));
  assert.equal(await u.sync(), 'updated', 'the other line still arrives');
  assert.deepEqual([s.w.problems, latestPatch()], [['lol'], '16.25']);
  assert.equal(exactPatch(17, '16.26'), true);
  // The checksum is right, but the content is another patch.
  const lie = { ...release(lolPack(B, '16.28')), patch: '16.27', version: '16.27' };
  s.add([lie, good]);
  await u.sync();
  assert.equal(latestPatch(), '16.25');
  // Data for a newer app is left out.
  s.add([release(lolPack(B, '16.30'), { format: PACK_FORMAT + 1 }), good]);
  await u.sync();
  assert.equal(latestPatch(), '16.25');
  // A file changed on the disk is fetched again.
  s.w.disk.set(good.sha256, good.text.replace('Nocturne', 'Nocturna'));
  const fresh = s.make();
  await fresh.hydrate();
  assert.ok((await loadPatch('16.25')).champions.Nocturne);
});

test('nothing is downloaded during a match', async () => {
  const s = setup([release(lolPack(B, '16.25'))]);
  s.w.playing = true;
  assert.equal(await s.make().sync(), 'skipped');
  assert.deepEqual([s.w.asked, latestPatch()], [[], '16.24']);
});

test('older patches are fetched only when somebody opens them', async () => {
  const old = release(lolPack(A, '16.20')), s = setup([release(lolPack(B, '16.25')), old]);
  await s.make().sync();
  const asked = () => s.w.asked.some((p) => p.endsWith(old.sha256));
  assert.equal(asked(), false);
  assert.equal((await loadPatch('16.20')).patch, '16.20');
  assert.equal(asked(), true);
});

test('a saved result is marked only when a correction touches it', async () => {
  const fixed = release(lolPack(B), { corrected: ['lol:champion:Nocturne'] });
  const lo = (champion: string) => ({ champion, items: [3153], runes: null });
  const saved = (champion: string, by?: string) => ({ patch: '16.24', scenario: { attacker: lo(champion), enemy: lo('Volibear') }, ...(by ? { release: by } : {}) }) as unknown as SavedSimulation;
  const stale = (x: SavedSimulation) => staleBecause(x, releaseOfPatch('16.24'), correctionsOf('16.24'));
  assert.equal(stale(saved('Nocturne')), false);
  await setup([fixed]).make().sync();
  assert.deepEqual([stale(saved('Nocturne')), stale(saved('Diana')), stale(saved('Nocturne', fixed.sha256))], [true, false, false]);
});

test('patches are compared as numbers', () => {
  assert.deepEqual(['16.9', '16.24', '17.1', '16.10'].sort(comparePatch), ['16.9', '16.10', '16.24', '17.1']);
});
