import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { analyzeLive, type LiveAnalysis } from '../engine/liveGameEngine';
import { useDDragon } from '../hooks/useDDragon';
import { useLiveGame } from '../hooks/useLiveGame';
import { isTauri } from '../lib/tauri';
import type { LiveGame } from '../types/live';
import { loadCurrentBuild } from './buildStore';
import { mockGame } from './mockLive';

export interface OverlayInfo {
  visible: boolean;
  clickThrough: boolean;
  preview: boolean;
  /** Module under "Test live on screen" (only that module is drawn), null otherwise. */
  previewModule: string | null;
}

const PARAMS = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const BROWSER_PREVIEW = PARAMS.has('preview') || PARAMS.has('test');
/** Plain-browser equivalent of the per-module test: /overlay.html?test=<module id> */
const BROWSER_TEST = PARAMS.get('test');

/** Overlay window state pushed from Rust (`overlay:state`). */
export function useOverlayInfo(): OverlayInfo {
  const [info, setInfo] = useState<OverlayInfo>({ visible: false, clickThrough: true, preview: BROWSER_PREVIEW, previewModule: BROWSER_TEST });
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let un: (() => void) | null = null;
    void (async () => {
      try {
        const s = await invoke<OverlayInfo>('overlay_state');
        if (alive) setInfo(s);
      } catch {
        /* ignore */
      }
      const u = await listen<OverlayInfo>('overlay:state', (e) => setInfo(e.payload));
      if (alive) un = u;
      else u();
    })();
    return () => {
      alive = false;
      un?.();
    };
  }, []);
  return info;
}

/**
 * Everything a HUD widget needs: the game (real, or the mock in preview mode) and the engine output.
 * Widgets are dumb; Step 6 (TFT) can add a second feed next to this one.
 */
export function useOverlayFeed(preview: boolean): { game: LiveGame | null; analysis: LiveAnalysis | null } {
  const live = useLiveGame();
  const dd = useDDragon();
  const [elapsed, setElapsed] = useState(0);
  const [buildTick, setBuildTick] = useState(0);

  useEffect(() => {
    if (!preview) return;
    setElapsed(0);
    const id = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(id);
  }, [preview]);

  // The Live Draft window saves the build to localStorage; re-read when it changes.
  useEffect(() => {
    const on = (e: StorageEvent) => e.key === 'companion:currentBuild' && setBuildTick((t) => t + 1);
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);

  const game = preview ? mockGame(elapsed) : live.game;
  const build = useMemo(() => loadCurrentBuild(), [buildTick, preview]);

  const analysis = useMemo(() => {
    if (!game || !dd.ready) return null;
    // In preview the mock champion is Galio: use whatever build is stored, the engine ignores it if the champion differs.
    return analyzeLive(game, { dd, build });
  }, [game, dd, build]);

  return { game, analysis };
}
