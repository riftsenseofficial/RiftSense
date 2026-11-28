import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/tauri';

/**
 * Live RAM figure for the title-bar badge.
 * Calls the optional Rust command `get_app_memory_mb` (see README). Until that command exists,
 * or outside Tauri, it keeps the default of 42 MB.
 */
export function usePerfStats(intervalMs = 2000) {
  const [ramMb, setRamMb] = useState<number>(42);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let inFlight = false;

    const tick = async () => {
      // Never stack calls (slow PC, just woke from sleep) and skip work while minimized / hidden.
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const mb = await invoke<number>('get_app_memory_mb');
        if (alive) setRamMb(Math.round(mb));
      } catch {
        /* command not registered yet: keep the current value */
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const id = window.setInterval(() => void tick(), intervalMs);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [intervalMs]);

  return { ramMb };
}
