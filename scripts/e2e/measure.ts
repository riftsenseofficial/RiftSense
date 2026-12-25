/**
 * node scripts/e2e/measure.ts <report.json> [minutes idle]: how fast the app starts, what it uses and how it ends, on this PC.
 * Build first with: node scripts/e2e/build.mjs --release, and set E2E_EXE to src-tauri/target/release/app.exe. It opens and closes windows.
 */
import { execFileSync, spawnSync, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXE, ROOT, RUN, freshFolders, quitApp, setTier, sleep, startApp, startServer, stopApp, stopTree, until, windows, type Running } from './app.ts';
import { account, leagueClient, riot, supabase } from './world.ts';

/** Processor seconds and memory of the app with everything it started. */
const usage = (pid: number): { cpu: number; mb: number; processes: number } => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,KernelModeTime,UserModeTime,WorkingSetSize,PrivatePageCount
  $ids = @{ ${pid} = $true }; do { $n = $ids.Count; $all | Where-Object { $ids[[int]$_.ParentProcessId] } | ForEach-Object { $ids[[int]$_.ProcessId] = $true } } while ($ids.Count -ne $n)
  $mine = $all | Where-Object { $ids[[int]$_.ProcessId] }
  @{ cpu = ($mine | ForEach-Object { ($_.KernelModeTime + $_.UserModeTime) / 1e7 } | Measure-Object -Sum).Sum; mb = ($mine | Measure-Object PrivatePageCount -Sum).Sum / 1MB; processes = @($mine).Count } | ConvertTo-Json -Compress`], { encoding: 'utf8' }));
const cores = Number(process.env.NUMBER_OF_PROCESSORS);
async function during(a: Running, seconds: number, work?: () => Promise<void>) {
  const pid = a.process.pid!, x = usage(pid), from = performance.now();
  let peak = x.mb;
  const end = from + seconds * 1000;
  while (performance.now() < end) { await (work ? work() : sleep(5000)); if (!work) peak = Math.max(peak, usage(pid).mb); }
  const y = usage(pid), wall = (performance.now() - from) / 1000;
  return { seconds: Math.round(wall), cpu_percent_of_computer: Math.round((1000 * (y.cpu - x.cpu)) / wall / cores) / 10, memory_mb_before: Math.round(x.mb), memory_mb_after: Math.round(y.mb), memory_mb_peak: Math.round(Math.max(peak, y.mb)), processes: y.processes };
}
const text = (a: Running) => a.page.evaluate(() => document.body.innerText);
/** From the start of the process until the page can be read, and until the window is on the screen. */
async function starts(lockfile: string, ready: RegExp) {
  const a = await startApp(lockfile);
  await until(String(ready), async () => ready.test(await text(a)), 60_000);
  const usable = performance.now() - a.startedAt;
  await until('visible window', () => windows('visible', a.process.pid!) === 'True');
  return { a, ms: Math.round(usable) };
}

const minutes = Number(process.argv[3] ?? 3), me = account('player'), dir = join(RUN, 'fake'), out: Record<string, unknown> = { created: new Date().toISOString(), exe: EXE, cores };
freshFolders();
const L = await leagueClient(dir), R = await riot(), S = await supabase(dir, [me]);
let server: ChildProcess | null = null, a: Running | null = null;
try {
  server = await startServer();
  const first = await starts(L.lockfile, /Sign in to your RiftSense account/);
  a = first.a; out.first_start_ms = first.ms; // empty data folder
  a.page.setDefaultTimeout(15_000);
  await a.page.getByLabel('Email').fill(me.email); await a.page.getByLabel('Password', { exact: true }).fill(me.password); await a.page.keyboard.press('Enter');
  await sleep(8000);
  await setTier(me.id, 'premium').catch((e) => console.warn(String(e)));
  const quits = [await quitApp(a)], again: number[] = [];
  for (let i = 0; i < 5; i++) { const x = await starts(L.lockfile, /\S{3,}/); a = x.a; again.push(x.ms); await sleep(5000); if (i < 4) quits.push(await quitApp(a)); }
  out.start_again_ms = again;
  await sleep(20_000);
  out.idle_window = await during(a, minutes * 60);
  const nav = a.page.locator('aside nav').getByRole('button'), n = await nav.count(), p = a.page;
  let i = 0;
  if (n) out.active_screens = await during(a, 60, async () => { await nav.nth(i++ % n).click().catch(() => undefined); await p.waitForTimeout(700); });
  await sleep(20_000);
  out.after_use = await during(a, 30);
  windows('close', a.process.pid!);
  await sleep(10_000);
  out.idle_tray = await during(a, minutes * 60);
  quits.push(await quitApp(a)); a = null;
  out.quit_ms = quits.map(Math.round);
  out.left_running = spawnSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${EXE.replace(/'/g, "''")}' }).Count`], { encoding: 'utf8' }).stdout.trim();
} finally { await stopApp(a); stopTree(server); for (const f of [L, R, S]) await f.close(); }
writeFileSync(process.argv[2] ?? join(ROOT, 'measure.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
