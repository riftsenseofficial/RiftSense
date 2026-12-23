/**
 * The game data update: finds a new version, builds and checks it, and hands it over for review.
 * It never publishes and never writes into src/. See docs/PATCH_UPDATE_SYSTEM.md.
 *
 *   node scripts/gamedata/pipeline.mjs [--out folder] [--game lol|tft] [--upload] [--force]
 *     --out folder        packs and reports are written here (default: a folder in the system's temp folder)
 *     --upload            compare with and send to the server (GAMEDATA_API_URL, GAMEDATA_WORKER_KEY)
 *     --force             build again although this build is already known to the server
 *     --baseline folder   compare with the packs of an earlier run in this folder instead of the data in the app
 *     --patch 16.24 --folder 16.24    an exact version, for a repeat or a test
 *     --tests file.json   result of the code tests {passed, failed, names}; without it they are run here
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { bundledLol, bundledTft } from '../../src/intelligence/gamedata/pipeline/baseline.ts';
import { assess, markdown, sameData } from '../../src/intelligence/gamedata/pipeline/report.ts';
import { comparePatch, Pack, PACK_FORMAT, problemsOf } from '../../src/intelligence/gamedata/schema.ts';
import { bundledRules } from '../../src/intelligence/tft/rules.ts';
import { BUNDLED_PATCH, COMBAT_SET } from '../../src/intelligence/tft/sets.ts';
import { LATEST_PATCH, PATCHES } from '../../src/intelligence/theory/patches.ts';
import { buildExtras, ddVersions } from './extras.mjs';
import { download, permitted, reader, SOURCES } from './files.mjs';
import { notesUrl, readNotes } from './notes.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2), flag = (n) => args.includes(n), option = (n, d = null) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const OUT = option('--out', join(tmpdir(), 'riftsense-gamedata')), only = option('--game'), upload = flag('--upload'), force = flag('--force');
mkdirSync(OUT, { recursive: true });
const say = (m) => console.log(m);
const sha = (t) => createHash('sha256').update(t).digest('hex');
const run = (script, ...a) => new Promise((ok, no) => execFile(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, script), ...a], { cwd: ROOT, maxBuffer: 1 << 26 }, (e, out, err) => (e ? no(new Error((err || String(e)).split('\n').find((l) => /^\w*Error: /.test(l)) ?? String(e))) : ok(out))));
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));

// ------------------------------------------------------------------ server

const api = async (path, body) => {
  const base = (process.env.GAMEDATA_API_URL ?? '').replace(/\/+$/, ''), key = process.env.GAMEDATA_WORKER_KEY;
  if (!base || !key) throw new Error('GAMEDATA_API_URL and GAMEDATA_WORKER_KEY are needed for --upload');
  const url = new URL(`${base}/api/v1/gamedata/worker/${path}`);
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('GAMEDATA_API_URL must be https');
  for (let i = 0; ; i++) {
    // The free server sleeps: the first answer can take a minute.
    const r = await fetch(url, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(120_000), headers: { 'x-worker-key': key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }).catch((e) => ({ ok: false, status: 599, text: async () => String(e) }));
    if (r.ok) return r;
    if (r.status < 500 || i === 4) throw new Error(`Server ${r.status} on ${path}: ${(await r.text()).slice(0, 300)}`);
    await new Promise((f) => setTimeout(f, 5000 * 2 ** i));
  }
};
const serverPack = async (id) => Pack.parse(await (await api(`packs/${id}`)).json());

// ------------------------------------------------------------------ versions

const buildNumber = (b) => (String(b).match(/\d+/g) ?? []).slice(0, 3).map(Number);
/** The newest patch both sources have. A hotfix is only in "latest" until the next patch: same patch, higher build. */
async function detect() {
  if (option('--patch')) {
    const patch = option('--patch'), folder = option('--folder', patch), build = JSON.parse(await download(`https://raw.communitydragon.org/${folder}/content-metadata.json`)).version;
    return { patch, folder, build, ddv: (await ddVersions()).find((v) => v.startsWith(`${patch}.`)), note: 'chosen by hand' };
  }
  const versions = await ddVersions(), ddv = versions[0], patch = ddv.split('.').slice(0, 2).join('.');
  const meta = async (f) => { try { return JSON.parse(await download(`https://raw.communitydragon.org/${f}/content-metadata.json`)).version; } catch (e) { if (e.status === 404) return null; throw e; } };
  const found = (await Promise.all([patch, 'latest'].map(async (folder) => ({ folder, build: await meta(folder) })))).filter((x) => x.build?.startsWith(`${patch}.`)).sort((a, b) => buildNumber(b.build)[2] - buildNumber(a.build)[2]);
  return found[0] ? { patch, ddv, ...found[0], note: `Data Dragon ${ddv}, game files ${found[0].build.split('+')[0]}` } : { patch, ddv, folder: null, build: null, note: `Data Dragon has ${ddv}, the game files of ${patch} are not out yet` };
}
/** The set that is played: the number that nearly every champion id of the newest Data Dragon carries. */
async function liveTftSet(ddv) {
  const data = Object.values(JSON.parse(await download(`https://ddragon.leagueoflegends.com/cdn/${ddv}/data/en_US/tft-champion.json`)).data), count = new Map();
  for (const c of data) for (const n of new Set(c.id.match(/\d+/g) ?? [])) count.set(Number(n), (count.get(Number(n)) ?? 0) + 1);
  const [set, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!set || n < data.length * 0.6) throw new Error('The current TFT set cannot be read from Data Dragon');
  return set;
}

// ------------------------------------------------------------------ packs

const GAPS = [
  { id: 'tft:pool', reason: 'Pool sizes, XP per level and damage per stage are not in the public files. They come from the rules written down for the set.', known: true },
  { id: 'tft:augments', reason: 'What an augment does in a fight is not simulated.', known: true },
];
async function lolPack(v, cache) {
  const file = join(OUT, `theory-${v.patch}.json`);
  await run('scripts/theory/build-patch.mjs', v.patch, cache, '--all', '--folder', v.folder, '--out', file);
  const theory = json(file), { pending, ...extras } = await buildExtras({ get: reader(join(cache, v.patch)), CD: `https://raw.communitydragon.org/${v.folder}`, DD: `https://ddragon.leagueoflegends.com/cdn/${v.ddv}/data/en_US`, ddv: v.ddv, theory });
  return { kind: 'lol', format: PACK_FORMAT, version: v.patch, patch: v.patch, build: v.build, notes: notesUrl(v.patch), theory, ...extras, pending: pending.map((p) => ({ ...p, ...(['lol:timers', 'lol:buffs', 'lol:levels'].includes(p.id) ? { known: true } : {}) })) };
}
async function tftPack(v, n, live, icons) {
  const file = join(OUT, `set-${n}.json`);
  let full = true;
  try { await run('scripts/tft/build-set.mjs', 'full', String(n), v.patch, '--extra', '--folder', v.folder, '--out', file); } catch (e) {
    if (!/is not in the game files/.test(e.message)) throw e;
    if (!live) return null; // An older set that left the files keeps its last release.
    full = false;
    await run('scripts/tft/build-set.mjs', 'names', String(n), v.ddv, '--extra', '--out', file);
  }
  const { extra, ...set } = json(file), base = bundledRules(n);
  const rules = base && extra.odds ? { ...base, odds: { value: extra.odds, trust: 'verified', source: `game file (map22, ${v.patch})` } } : base;
  return {
    kind: 'tft', format: PACK_FORMAT, version: `${n}-${v.patch}`, patch: v.patch, build: v.build, notes: null, set: icons && !set.icons ? { ...set, icons } : set, live, augments: extra.augments, odds: extra.odds, streak: extra.streak, rules,
    pending: [...GAPS, ...(full ? [] : [{ id: `tft:${n}:stats`, reason: `Riot has not published the stats and abilities of set ${n}. Names, costs, items and augments are complete.`, known: true }]), ...(rules ? [] : [{ id: `tft:${n}:rules`, reason: `The economy of set ${n} has to be written into src/intelligence/tft/rules.ts with its sources.` }])],
  };
}

/** Code tests of the calculations: the hand calculations of every simulated mechanic are among them. */
async function codeTests() {
  const given = option('--tests');
  if (given) return json(given);
  const text = await new Promise((ok) => execFile(process.execPath, ['--test', '--test-reporter=tap', 'scripts/tests/*.test.ts'], { cwd: ROOT, maxBuffer: 1 << 28 }, (_, out) => ok(out)));
  const n = (k) => Number(new RegExp(`^# ${k} (\\d+)`, 'm').exec(text)?.[1] ?? 0);
  return { passed: n('pass'), failed: n('fail') + n('cancelled'), names: [...text.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1].slice(0, 160)).slice(0, 20) };
}

/** What a line is compared with: the same version if it is out, else the newest earlier one, else the data in the app. */
async function baselineOf(line, patch, state) {
  const dir = option('--baseline');
  if (dir) {
    const f = join(dir, `${line}.pack.json`);
    if (existsSync(f)) { const pack = Pack.parse(json(f)); return { pack, info: { version: pack.version, build: pack.build, sha256: sha(readFileSync(f)), revision: 1 }, approved: {} }; }
  }
  const out = (state?.releases ?? []).filter((r) => r.line === line && r.status === 'published' && comparePatch(r.patch, patch) <= 0).sort((a, b) => comparePatch(b.patch, a.patch) || b.revision - a.revision)[0];
  if (out) return { pack: await serverPack(out.id), info: { version: out.version, build: out.build, sha256: out.sha256, revision: out.revision }, approved: out.approved ?? {} };
  let pack = null;
  if (line === 'lol') {
    const p = PATCHES.filter((x) => comparePatch(x, patch) <= 0 && existsSync(join(ROOT, `src/intelligence/theory/patches/${x}.json`)))[0];
    if (p) pack = bundledLol(json(join(ROOT, `src/intelligence/theory/patches/${p}.json`)));
  } else {
    const n = Number(line.slice(4)), f = join(ROOT, `src/intelligence/tft/data/set${n}.json`);
    if (existsSync(f)) pack = bundledTft(json(f), bundledRules(n), BUNDLED_PATCH[n], n !== COMBAT_SET);
  }
  return { pack, info: pack && { version: pack.version, build: pack.build, sha256: null, revision: null }, approved: {} };
}
const itemTags = () => [...readFileSync(join(ROOT, 'backend/app/services/item_scoring.py'), 'utf8').matchAll(/^\s+(\d{4,6}): \{"/gm)].map((m) => Number(m[1]));

// ------------------------------------------------------------------ run

/** Newest data inside the app, for the dashboard. */
const BUNDLED = { lol: LATEST_PATCH, ...Object.fromEntries(Object.entries(BUNDLED_PATCH).map(([n, p]) => [`tft-${n}`, p])) };

async function main() {
  for (const host of Object.keys(SOURCES)) permitted(`https://${host}/`);
  const v = await detect();
  say(`Version: ${v.note}`);
  const checkIn = (lines) => (upload ? api('checkins', { patch: v.patch, ddragon: v.ddv, build: v.build, note: v.note, run_url: process.env.GAMEDATA_RUN_URL || null, bundled: BUNDLED, lines }) : null);
  if (!v.build) { await checkIn({}); return 0; }
  const state = upload ? await (await api('state')).json() : null, live = await liveTftSet(v.ddv);
  // A build that was handed in, or that brought nothing new at the last check, is not built again.
  const last = state?.last_check, unchanged = (line) => last?.build === v.build && last.ddragon === v.ddv && /^(same as|no longer)/.test(last.lines?.[line] ?? '');
  const known = (line) => !force && !!state && (unchanged(line) || state.releases.some((r) => r.line === line && r.patch === v.patch && r.build === v.build && r.ddragon === v.ddv));
  const lines = ['lol', `tft-${live}`, ...(live === COMBAT_SET ? [] : [`tft-${COMBAT_SET}`])].filter((l) => !only || l.startsWith(only)), result = {};
  const todo = lines.filter((l) => { if (known(l)) { result[l] = unchanged(l) ? last.lines[l] : 'nothing newer'; return false; } return true; });
  if (!todo.length) { say('Nothing new.'); await checkIn(result); return 0; }
  // A folder of its own for every build: files of a hotfix never mix with the files before it.
  const cache = option('--cache', join(tmpdir(), 'riftsense-gamedata-cache', v.build.replace(/[^\w.-]/g, '_')));
  let tests = null, bad = 0;
  const testRun = codeTests().then((t) => { tests = t; });
  const built = [];
  for (const line of todo) {
    try {
      const b = await baselineOf(line, v.patch, state), pack = line === 'lol' ? await lolPack(v, cache) : await tftPack(v, Number(line.slice(4)), line === `tft-${live}`, b.pack?.set?.icons);
      if (!pack) { result[line] = 'no longer in the game files, the last release stays'; say(`${line}: ${result[line]}`); continue; }
      const checked = Pack.safeParse(pack);
      if (!checked.success) throw new Error(`The data has an unexpected shape: ${problemsOf(checked.error).join('; ')}`);
      if (b.pack && sameData(b.pack, pack)) { result[line] = `same as ${b.info.version}`; say(`${line}: no change in the data`); continue; }
      built.push({ line, b, pack });
    } catch (e) { bad++; result[line] = `failed: ${e.message}`.slice(0, 500); say(`${line}: ${result[line]}`); }
  }
  await testRun;
  say(`Code tests: ${tests.passed} passed, ${tests.failed} failed`);
  for (const { line, b, pack } of built) {
    const names = pack.kind === 'lol' ? [...Object.values(pack.theory.champions), ...Object.values(pack.theory.items), ...Object.values(pack.theory.runes), ...Object.values(pack.spells)].map((x) => x.name) : [];
    const notes = pack.kind === 'lol' ? await readNotes(pack.notes, names) : { url: null, read: false, mentioned: [] };
    const report = assess({ before: b.pack, baseline: b.info, after: pack, codeTests: tests, notes, knownItems: itemTags(), now: new Date(), versions: v.note, approved: b.approved });
    const text = JSON.stringify(pack), id = sha(text);
    writeFileSync(join(OUT, `${line}.pack.json`), text);
    writeFileSync(join(OUT, `${line}.report.json`), JSON.stringify(report, null, 1));
    writeFileSync(join(OUT, `${line}.report.md`), markdown(report));
    say(`${line} ${pack.version}: ${report.entries.length} changes, ${report.pending.filter((p) => !p.known).length} to look at, ${report.checks.filter((c) => c.status === 'fail').length} failed checks, ${Math.round(text.length / 1024)} KB${report.ready ? ', ready for review' : ', NOT READY'}`);
    if (!report.ready) bad++;
    result[line] = report.ready ? 'ready for review' : 'a test failed';
    if (upload) { const r = await (await api('releases', { sha256: id, ddragon: v.ddv, report, pack_gz: gzipSync(text, { level: 9 }).toString('base64') })).json(); say(`  sent as revision ${r.revision}`); }
  }
  await checkIn(result);
  return bad ? 1 : 0;
}
process.exitCode = await main();
