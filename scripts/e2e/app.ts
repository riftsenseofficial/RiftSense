/** Starts the real desktop app (RiftSense E2E, its own data folder) and the server, and connects to its window. */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { ADMIN_KEY, PORTS, SECRET } from './world.ts';

export const ROOT = resolve(import.meta.dirname, '../..');
export const RUN = join(tmpdir(), 'riftsense-e2e');
/** Tauri's folders for this identifier (e2e.conf.json). The installed app uses com.dukz.gamingcompanion. */
const ID = 'com.dukz.gamingcompanion.e2e';
export const DATA = join(process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'), ID);
const LOCAL = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), ID);
export const EXE = process.env.E2E_EXE ?? join(ROOT, 'src-tauri/target/debug/app.exe');

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(what: string, f: () => Promise<T> | T, ms = 20_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try { const v = await f(); if (v) return v as NonNullable<T>; } catch (e) { last = e; }
    await sleep(100);
  }
  throw new Error(`${what}: not within ${ms} ms${last ? ` (${String(last)})` : ''}`);
}

export function freshFolders(): void {
  for (const d of [RUN, DATA, LOCAL]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  mkdirSync(RUN, { recursive: true });
}

/** Stops only what was started here, with the processes it started. */
export function stopTree(p: ChildProcess | null): void {
  if (p?.pid && p.exitCode === null) spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f']);
}

export async function startServer(env: Record<string, string> = {}): Promise<ChildProcess> {
  const python = join(ROOT, 'backend/.venv/Scripts/python.exe');
  const p = spawn(python, [join(ROOT, 'scripts/e2e/server.py')], {
    cwd: RUN,
    env: { ...process.env, E2E_DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgresql+asyncpg://riftsense:riftsense@127.0.0.1:5432/riftsense_e2e', E2E_SECRET: SECRET, E2E_ADMIN_KEY: ADMIN_KEY, E2E_API_PORT: String(PORTS.api), E2E_RIOT_PORT: String(PORTS.riot), PYTHONUTF8: '1', E2E_FRESH: '1', ...env },
  });
  const log = createWriteStream(join(RUN, 'server.log'), { flags: 'a' });
  p.stdout!.pipe(log, { end: false }); p.stderr!.pipe(log, { end: false });
  await until('server', async () => (await fetch(`http://127.0.0.1:${PORTS.api}/health/ready`)).ok, 60_000).catch((e) => { stopTree(p); throw e; });
  return p;
}

export const setTier = async (userId: string, tier: string, days = 30) => {
  const r = await fetch(`http://127.0.0.1:${PORTS.api}/api/v1/admin/users/${userId}/subscription`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-admin-key': ADMIN_KEY }, body: JSON.stringify({ subscription_tier: tier, subscription_expires_at: tier === 'free' ? null : new Date(Date.now() + days * 86_400_000).toISOString() }) });
  if (!r.ok) throw new Error(`subscription: ${r.status} ${await r.text()}`);
};

export interface Running { process: ChildProcess; browser: Browser; page: Page; startedAt: number; pages(): Page[]; errors: string[] }

export async function startApp(lockfile: string | null): Promise<Running> {
  if (!existsSync(EXE)) throw new Error(`${EXE} is missing: npm run e2e:build`);
  // A normal build would read real data and could install a real update over the user's RiftSense.
  const exe = readFileSync(EXE);
  if (!exe.includes('com.dukz.gamingcompanion.e2e') || exe.includes('/releases/latest/download/latest.json')) throw new Error(`${EXE} is not the test build: npm run e2e:build`);
  const startedAt = performance.now();
  const p = spawn(EXE, [], {
    cwd: RUN,
    env: {
      ...process.env,
      APPDATA: join(RUN, 'appdata'), // crash.log
      RIOT_API_KEY: '', LCU_LOCKFILE: lockfile ?? join(RUN, 'no-lockfile'),
      RIFTSENSE_VISION_PYTHON: join(ROOT, 'vision/.venv/Scripts/python.exe'),
      WEBVIEW2_USER_DATA_FOLDER: join(RUN, 'webview'),
    },
  });
  const log = createWriteStream(join(RUN, 'app.log'), { flags: 'a' });
  p.stdout!.pipe(log, { end: false }); p.stderr!.pipe(log, { end: false });
  try {
    const browser = await until('app window', () => chromium.connectOverCDP(`http://127.0.0.1:${PORTS.debug}`), 60_000);
    const pages = () => browser.contexts().flatMap((c) => c.pages());
    const page = await until('main page', () => pages().find((x) => /tauri\.localhost\/?($|index\.html)/.test(x.url().split(/[?#]/)[0]!)), 30_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { process: p, browser, page, startedAt, pages, errors };
  } catch (e) { stopTree(p); throw e; }
}

/** Closes the app the way "Quit" in the tray does; falls back to ending what was started. */
export async function stopApp(a: Running | null): Promise<void> {
  if (!a) return;
  await a.browser.close().catch(() => undefined);
  stopTree(a.process);
  await until('app closed', () => a.process.exitCode !== null || a.process.signalCode !== null, 10_000).catch(() => undefined);
  await sleep(500); // WebView2 lets go of its folder
}
