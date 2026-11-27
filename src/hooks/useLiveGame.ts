import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '../lib/tauri';
import type { LiveGame, LiveStatus } from '../types/live';

export interface LiveFeed {
  status: LiveStatus;
  game: LiveGame | null;
}

/**
 * Subscribes to the Rust Live Client poller (`live:status`, `live:game-data`).
 * Works in every window. Outside Tauri (plain browser) it just reports idle.
 */
export function useLiveGame(): LiveFeed {
  const [feed, setFeed] = useState<LiveFeed>({ status: 'idle', game: null });

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const unlisten: Array<() => void> = [];

    void (async () => {
      try {
        const snap = await invoke<LiveGame | null>('live_snapshot');
        if (alive && snap) setFeed({ status: 'live', game: snap });
      } catch {
        /* command not registered: events still work */
      }
      const a = await listen<LiveGame | null>('live:game-data', (e) => {
        setFeed((f) => ({ status: e.payload ? 'live' : f.status === 'live' ? 'waiting' : f.status, game: e.payload }));
      });
      const b = await listen<LiveStatus>('live:status', (e) => setFeed((f) => ({ ...f, status: e.payload })));
      if (alive) unlisten.push(a, b);
      else { a(); b(); }
    })();

    return () => {
      alive = false;
      unlisten.forEach((u) => u());
    };
  }, []);

  return feed;
}
