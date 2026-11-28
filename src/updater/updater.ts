import { useSyncExternalStore } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { isTauri } from '../lib/tauri';

/**
 * Auto-update from GitHub Releases (tauri-plugin-updater reads latest.json, verifies the signature
 * with the pubkey from tauri.conf.json, installs and the app restarts).
 *
 * One small store per window: the main window checks on start and every few hours, the settings
 * window checks when "Provjeri ažuriranja" is clicked. <UpdateBanner /> shows the result.
 */
export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; version: string; notes: string }
  | { status: 'downloading'; version: string; notes: string; percent: number | null }
  | { status: 'restarting'; version: string }
  | { status: 'latest'; current: string }
  | { status: 'error'; message: string; canRetryInstall: boolean };

const FIRST_CHECK_MS = 4_000;
const RECHECK_MS = 4 * 60 * 60_000;

let state: UpdateState = { status: 'idle' };
let pending: Update | null = null;
/** "Kasnije" hides that version until the next app start (a manual check shows it again). */
let dismissedVersion: string | null = null;
let hideTimer: number | undefined;
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  window.clearTimeout(hideTimer);
  // Short confirmations disappear on their own.
  if (next.status === 'latest') hideTimer = window.setTimeout(() => set({ status: 'idle' }), 5_000);
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getState = () => state;

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(subscribe, getState, getState);
}

const busy = () => state.status === 'checking' || state.status === 'downloading' || state.status === 'restarting';

/** An automatic check is running (it doesn't show 'checking'): never start a second one on top. */
let autoInFlight = false;

/** `manual`: started by the user, so "no update" and errors are shown too. Automatic checks stay silent. */
export async function checkForUpdates(manual = false): Promise<void> {
  if (busy() || autoInFlight) return;
  if (!manual) autoInFlight = true;
  try {
    await runCheck(manual);
  } finally {
    if (!manual) autoInFlight = false;
  }
}

async function runCheck(manual: boolean): Promise<void> {
  if (!isTauri()) {
    if (manual) set({ status: 'error', message: 'Ažuriranja rade samo u instaliranoj aplikaciji.', canRetryInstall: false });
    return;
  }
  if (manual) set({ status: 'checking' });
  try {
    const update = await check({ timeout: 20_000 });
    if (update) {
      if (pending && pending !== update) void pending.close().catch(() => {});
      pending = update;
      if (!manual && dismissedVersion === update.version) return;
      set({ status: 'available', version: update.version, notes: (update.body ?? '').trim() });
    } else if (manual) {
      set({ status: 'latest', current: await getVersion().catch(() => '') });
    } else if (state.status !== 'available') {
      set({ status: 'idle' });
    }
  } catch (e) {
    console.warn('[updater] check failed', e);
    if (manual) set({ status: 'error', message: 'Provjera ažuriranja nije uspjela. Provjeri internet i pokušaj ponovo.', canRetryInstall: false });
  }
}

/** Download, install and restart. On Windows the installer closes the app and starts the new version. */
export async function installUpdate(): Promise<void> {
  const update = pending;
  if (!update || state.status === 'downloading' || state.status === 'restarting') return;
  const version = update.version;
  const notes = (update.body ?? '').trim();
  let total = 0;
  let done = 0;
  set({ status: 'downloading', version, notes, percent: null });
  try {
    await update.downloadAndInstall((ev) => {
      if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
      else if (ev.event === 'Progress') {
        done += ev.data.chunkLength;
        set({ status: 'downloading', version, notes, percent: total ? Math.min(100, Math.round((done / total) * 100)) : null });
      }
    });
    set({ status: 'restarting', version });
    await relaunch();
  } catch (e) {
    console.error('[updater] install failed', e);
    set({ status: 'error', message: 'Ažuriranje nije uspjelo. Pokušaj ponovo.', canRetryInstall: true });
  }
}

export function dismissUpdate(): void {
  if (state.status === 'available') dismissedVersion = state.version;
  if (state.status === 'downloading' || state.status === 'restarting') return;
  set({ status: 'idle' });
}

let started = false;
/** Main window only: check shortly after start, then every few hours while the app stays open. */
export function startAutoUpdateChecks(): () => void {
  if (started || !isTauri()) return () => {};
  started = true;
  const first = window.setTimeout(() => void checkForUpdates(false), FIRST_CHECK_MS);
  const again = window.setInterval(() => void checkForUpdates(false), RECHECK_MS);
  return () => {
    started = false;
    window.clearTimeout(first);
    window.clearInterval(again);
  };
}
