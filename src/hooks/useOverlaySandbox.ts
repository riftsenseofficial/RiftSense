import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/tauri';
import { PACK_TEST } from '../overlay/settings';
import { setOverlayMode } from '../overlay/tftState';
import { useOverlayInfo } from '../overlay/useOverlayFeed';

/** Overlay Preview Sandbox: all 8 overlay modules with sample data, over the desktop. */
export function useOverlaySandbox() {
  const info = useOverlayInfo();
  const running = Boolean(info?.preview && info.previewModule === PACK_TEST);
  const [error, setError] = useState<string | null>(null);

  const set = useCallback(async (on: boolean) => {
    setOverlayMode('lol');
    if (!isTauri()) {
      if (on) window.open(`/overlay.html?test=${PACK_TEST}`, '_blank', 'width=1600,height=900');
      return;
    }
    try {
      await invoke('overlay_test_module', { module: on ? PACK_TEST : null });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  return { running, error, open: () => void set(true), toggle: () => void set(!running) };
}
