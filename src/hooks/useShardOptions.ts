import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLcu } from '../context/LcuContext';
import { isTauri } from '../lib/tauri';

/** Module-level cache: the shard layout only changes with a patch, one fetch per app run is enough. */
let cached: number[][] | null = null;

/**
 * The stat-shard ids the connected client actually offers (3 rows: offense, flex, defense), or
 * null until known / outside Tauri. The build generator falls back to defaults on null.
 */
export function useShardOptions(): number[][] | null {
  const { status } = useLcu();
  const [slots, setSlots] = useState<number[][] | null>(cached);

  useEffect(() => {
    if (cached || status !== 'connected' || !isTauri()) return;
    let alive = true;
    invoke<number[][]>('lcu_shard_options')
      .then((s) => {
        if (s.length >= 3 && s.every((row) => row.length > 0)) {
          cached = s;
          if (alive) setSlots(s);
        }
      })
      .catch(() => {
        /* keep defaults */
      });
    return () => {
      alive = false;
    };
  }, [status]);

  return slots;
}
