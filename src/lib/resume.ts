import { listen } from '@tauri-apps/api/event';
import { isTauri } from './tauri';

/**
 * "The PC just woke up from sleep." Rust emits `system:resumed` (see src-tauri/src/crash.rs); as a
 * fallback (plain browser, or if the event is missed) a 5 s ticker notices a wall-clock jump.
 * Use it to drop dead sockets and refresh data once, instead of letting stale requests pile up.
 */
type Listener = () => void;

const GAP_MS = 30_000;
const TICK_MS = 5_000;
const listeners = new Set<Listener>();
let started = false;
let lastFire = 0;

function fire() {
  // Rust event and the JS ticker can both notice the same wake-up: fire once.
  const now = Date.now();
  if (now - lastFire < 10_000) return;
  lastFire = now;
  listeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.error('[resume] listener failed', e);
    }
  });
}

function start() {
  if (started) return;
  started = true;
  let last = Date.now();
  window.setInterval(() => {
    const now = Date.now();
    if (now - last > GAP_MS) fire();
    last = now;
  }, TICK_MS);
  if (isTauri()) void listen('system:resumed', () => fire()).catch(() => {});
}

/** Returns an unsubscribe function (call it in the effect cleanup). */
export function onSystemResume(cb: Listener): () => void {
  start();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
