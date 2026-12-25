/**
 * npm run e2e: the real desktop app from first launch to sign-out, on this PC (see docs/WINDOWS_VALIDATION.md).
 * Test account, test database, and a League client, Riot and Supabase made up in world.ts. The steps build on each other.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright-core';
import { EXE, ROOT, RUN, freshFolders, quitApp, setTier, sleep, startApp, startServer, stopApp, stopTree, until, windows, type Running } from './app.ts';
import { MATCHES, account, leagueClient, riot, script, supabase } from './world.ts';

const me = account('player');
let L: Awaited<ReturnType<typeof leagueClient>>, R: Awaited<ReturnType<typeof riot>>, S: Awaited<ReturnType<typeof supabase>>, server: ChildProcess | null = null, app: Running | null = null, page: Page;

const visible = () => windows('visible', app!.process.pid!) === 'True';
const body = async () => (await page.evaluate(() => document.body.innerText)).replace(/\s*\n\s*/g, ' | ').replace(/\t/g, ' ');
const see = (what: RegExp, ms = 15_000) => until(`${what} on the screen`, async () => (await body()).match(what), ms);
const nav = async (name: string) => { await page.locator('aside nav').getByRole('button', { name, exact: true }).click(); await sleep(500); };
const tab = (name: string) => page.getByRole('tab', { name, exact: true }).or(page.locator('main').getByRole('button', { name, exact: true })).first().click();
const start = async () => { app = await startApp(L.lockfile); page = app.page; page.setDefaultTimeout(10_000); };

before(async () => {
  freshFolders();
  const dir = join(RUN, 'fake');
  [L, R, S] = [await leagueClient(dir), await riot(), await supabase(dir, [me])];
  server = await startServer();
  await start();
}, { timeout: 180_000 });
after(async () => {
  await stopApp(app);
  stopTree(server);
  for (const f of [L, R, S]) await f?.close();
});

/** A step that failed leaves a picture of the window; the steps after it still run. */
const step = (name: string, f: () => Promise<void>, timeout = 90_000) => test(name, { timeout }, async () => {
  try { await f(); } catch (e) { await page?.screenshot({ path: join(RUN, `${name.replace(/\W+/g, '-')}.png`) }).catch(() => undefined); throw e; }
});

step('first launch shows the sign-in, in a visible window, and logs its start', async () => {
  await see(/Sign in to your RiftSense account/);
  await until('visible window', visible);
  assert.match(readFileSync(join(RUN, 'appdata/RiftSense/crash.log'), 'utf8'), /RiftSense \d+\.\d+\.\d+ started/);
});

step('a wrong password is refused with a message, the right one signs in', async () => {
  await page.fill('#rs-email', me.email);
  await page.fill('#rs-password', 'wrong-password');
  await page.click('button[type=submit]');
  await see(/password/i);
  assert.equal(await page.locator('#rs-email').count(), 1);
  await page.fill('#rs-password', me.password);
  await page.click('button[type=submit]');
  await page.getByRole('button', { name: 'Choose League of Legends' }).waitFor();
});

step('the League account is linked from the client, with its real server', async () => {
  await page.getByRole('button', { name: 'Choose League of Legends' }).click();
  await page.getByRole('button', { name: /Test Igrac#E2E from the League client/ }).click();
  await see(/Riot account linked/);
  await until('profile', () => S.tables.profiles![0]?.riot_id === 'Test Igrac#E2E' && S.tables.profiles![0]?.riot_platform === 'euw1');
  const skip = page.getByRole('button', { name: 'Skip' });
  await skip.waitFor({ timeout: 4000 }).then(() => skip.click(), () => undefined);
  // The dashboard repeats the source: 13 of the 20 newest matches are wins (every third is lost).
  const wins = Array.from({ length: 20 }, (_, i) => script(i).blueWins).filter(Boolean).length;
  await see(new RegExp(`Gold II \\| 45 LP .*${Math.round((wins / 20) * 100)}%.* 119 \\|`));
});

step('a package bought on the server opens what it includes', async () => {
  assert.match(await body(), /Account \| Free/);
  await setTier(me.id, 'premium');
  Object.assign(S.tables.profiles![0], { subscription_tier: 'premium', subscription_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() });
  await page.reload();
  await see(/Account \| Premium/);
});

step('a match opens and every part of its analysis repeats the source', async () => {
  await nav('Match history');
  await see(/DEFEAT \| Ranked Solo • Jungle • 28:00/);
  const seen: [string, RegExp][] = [['Timeline', /14:20/], ['Objectives', /15:00/], ['Decisions', /./], ['Economy', /./], ['Team Fights', /./], ['Build', /./], ['Trends', /./], ['Training Plan', /./], ['Coach', /./]];
  for (const [name, what] of seen) { await tab(name); await sleep(700); await see(what); assert.doesNotMatch(await body(), /NaN|undefined|Something went wrong/, name); }
});

step('the coach answers the five questions from the matches', async () => {
  await nav('Personal coach');
  const ask = async (q: string) => {
    await page.getByPlaceholder('Ask about your matches').fill(q);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    return until(q, async () => { const t = await body(), at = t.lastIndexOf(`${q} |`); return at >= 0 && t.slice(at).includes(' | Ask |') && /(hint|sure|Riot|Umjereno|podatak)/.test(t.slice(at)) ? t.slice(at) : null; });
  };
  const last = await ask('Why did I lose my previous match?');
  for (const w of [/−5 600/, /15:00: Dragon for the enemy/, /25:00: Baron for the enemy/, /14:20/]) assert.match(last, w);
  const mistakes = await ask('What are my three biggest recurring mistakes?');
  const deaths = Array.from({ length: 20 }, (_, i) => i).filter((i) => i % 2 === 0).length;
  assert.match(mistakes, new RegExp(`in ${deaths} of 20 matches`));
  assert.match(await ask('Am I improving over my last 20 matches?'), /in your last 10 matches/);
  assert.equal((await ask('Which matches support that conclusion?')).match(/Lee Sin \(\d\d\/\d\d\): \d/g)?.length, 20);
  assert.match(await ask('Show me the relevant replay timestamp.'), /14:20: You died/);
  assert.match(await ask('Zašto sam izgubio prethodni meč?'), /Zmaj|poraz/);
});

step('a build is simulated, and a higher level changes the result', async () => {
  await nav('Tier list & builds');
  await tab('Build Lab');
  const dps = async () => Number((await see(/Build A \| DPS ([\d,]+)/, 30_000))[1]!.replace(',', ''));
  const first = await dps();
  assert.ok(first > 0);
  await page.getByRole('button', { name: "Build A: remove Lord Dominik's Regards" }).click();
  await until('another result', async () => (await dps()) < first);
});

step('a finished recording is imported through the Windows dialog and read', async () => {
  const file = join(RUN, 'synthetic-lol.mp4');
  const made = spawnSync(join(ROOT, 'vision/.venv/Scripts/python.exe'), [join(ROOT, 'scripts/e2e/recording.py'), 'lol', file], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  await nav('Match history');
  await tab('Video Review');
  await page.getByText('The game in the recording is over').click();
  await page.getByRole('button', { name: 'Add a recording' }).click();
  assert.equal(windows('pick', app!.process.pid!, file), 'picked');
  await see(/synthetic-lol\.mp4 \| 0:24/);
  await page.getByRole('button', { name: 'Analyse', exact: true }).click();
  await see(/Analyse again/, 240_000); // background priority: on battery it is several times slower
  // What recording.py drew.
  await see(/Game time \| 10:00 \| KDA \| 3\/1\/0 .*CS \| 80 \| Gold \| 900/);
  await see(/death, KDA 3\/2\/0/);
}, 300_000);

step('diagnostics show what was seen in one picture, and a drawn video never counts as accuracy', async () => {
  await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
  await page.getByRole('button', { name: 'Check this picture' }).click();
  await see(/Objects found/, 120_000);
  await see(/One picture \| \d+ ms/);
  await page.getByText('This is a drawn test video, not a real game').click();
  await page.getByRole('button', { name: 'kda: Right' }).click();
  await until('the confirmed value', async () => !(await page.getByRole('button', { name: 'kda: Right' }).count()));
  await page.getByRole('button', { name: 'Compare with all confirmed values' }).click();
  await see(/No value from a real recording is confirmed yet/, 60_000);
  await see(/1 of 1 right/);
}, 240_000);

step('TFT: only the own ranked matches count, and the numbers can be recounted', async () => {
  await page.getByRole('radio', { name: 'Teamfight Tactics' }).click();
  const link = page.getByRole('button', { name: /from the League client/ });
  await link.waitFor({ timeout: 5000 }).then(() => link.click(), () => undefined);
  await see(/Platinum IV/);
  await nav('Post-game Coach');
  await page.getByRole('button', { name: 'Load my matches' }).click();
  await see(/Set 19 · Ranked \(9\)/);
  await see(/9 matches \| Average place \| 4\.33 \| Top 4 \| 44%/);
  await nav('Overview');
  await see(/Top 4 \| 44% \| 4 of 9 saved ranked/);
});

step('Riot and Supabase can be down without losing what is saved', async () => {
  R.state.down = true;
  await nav('Post-game Coach');
  await page.getByRole('button', { name: 'Load my matches' }).click();
  await see(/Riot is not answering/);
  await see(/9 matches \| Average place \| 4\.33/);
  R.state.down = false;
  S.state.down = true;
  await page.reload();
  await see(/9 matches \| Average place \| 4\.33/);
  S.state.down = false;
});

step('the language changes everywhere and stays after a restart, and so does the session', async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Srpski', exact: true }).click();
  await see(/Podešavanja \| Jezik, nalog/);
  await quitApp(app!);
  await start();
  await see(/Odjavi se/, 20_000);
  await page.getByRole('button', { name: 'Podešavanja', exact: true }).click();
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await see(/Settings \| Language, account/);
});

step('an update with a wrong signature is refused, and none starts by itself', async () => {
  R.state.update = '9.9.9';
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await see(/New version RiftSense v9\.9\.9 is available/);
  await sleep(3000);
  assert.ok(!R.log.includes('/setup.exe'), 'nothing is downloaded before the click');
  await page.getByRole('button', { name: 'Update and restart now' }).click();
  await see(/The update failed/);
  assert.equal(app!.process.exitCode, null);
  R.state.update = null;
  await page.getByRole('alert').getByRole('button', { name: /Close|Zatvori/ }).click();
});

step('X hides the app, a second start brings the same one back', async () => {
  windows('close', app!.process.pid!);
  await until('hidden window', () => !visible());
  assert.equal(app!.process.exitCode, null);
  const second = spawn(EXE, [], { cwd: RUN, env: { ...process.env, APPDATA: join(RUN, 'appdata'), LCU_LOCKFILE: L.lockfile, WEBVIEW2_USER_DATA_FOLDER: join(RUN, 'webview') } });
  await until('the second one ends', () => second.exitCode !== null).catch((e) => { stopTree(second); throw e; });
  await until('visible window', visible);
});

step('signing out lasts after a restart', async () => {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await see(/Sign in to your RiftSense account/);
  await quitApp(app!);
  await start();
  await see(/Sign in to your RiftSense account/);
});

step('nothing broke on the way', async () => {
  assert.deepEqual(app!.errors.filter((e) => !/Failed to load resource|\[updater\] install failed The signature was created with a different key/.test(e)), []);
  assert.ok(L.log.filter((l) => l.startsWith('GET /lol-match-history/v1/games/')).length <= MATCHES * 4, 'matches are not asked again and again');
});
