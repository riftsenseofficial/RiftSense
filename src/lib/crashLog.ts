import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './tauri';

/**
 * Frontend half of the crash log. Every error ends up in `%APPDATA%\RiftSense\crash.log`
 * (written by the Rust command `log_frontend_error`, next to Rust panics), and the last one is also
 * kept in localStorage ('riftsense:last-crash') so it survives a reload even outside Tauri.
 * Logging never throws: it must not become the next crash.
 */
export function logError(kind: string, error: unknown, extra?: string): void {
  let message = '';
  let stack: string | undefined;
  try {
    const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : safeString(error));
    message = extra ? `${e.message} | ${extra}` : e.message;
    stack = e.stack?.slice(0, 6000);
    localStorage.setItem(
      'riftsense:last-crash',
      JSON.stringify({ at: new Date().toISOString(), where: kind, message, stack: stack?.slice(0, 4000) }),
    );
  } catch {
    /* storage full / blocked */
  }
  if (!isTauri()) {
    console.error(`[${kind}]`, error);
    return;
  }
  invoke('log_frontend_error', { kind, message: message || 'unknown error', stack: stack ?? null }).catch(() => {
    /* backend not ready: localStorage copy is enough */
  });
}

function safeString(v: unknown): string {
  try {
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  } catch {
    return String(v);
  }
}

let installed = false;
/** window.onerror + unhandled promise rejections -> crash log. Call once per window. */
export function installGlobalErrorLogging(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => {
    // Resource load errors (img/script 404) have no `error` object and are not crashes.
    if (!e.error && !e.message) return;
    logError('window.onerror', e.error ?? e.message, e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined);
  });
  window.addEventListener('unhandledrejection', (e) => logError('unhandledrejection', e.reason));
}
