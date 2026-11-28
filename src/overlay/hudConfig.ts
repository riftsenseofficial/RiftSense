import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { isTauri } from '../lib/tauri';
import { getOverlaySettings, overlayActions, useOverlaySettings } from './settings';

/** Mirrors gamecfg.rs `HudConfig` (read only from League's Config\game.cfg). */
export interface HudConfig {
  hudScale: number | null;
  minimapScale: number | null;
  width: number | null;
  height: number | null;
  configPath: string | null;
}

export const readHudConfig = () => invoke<HudConfig>('game_hud_config', { game: 'lol' });

/**
 * Main window only (App.tsx): while "Read from game.cfg" is on, League's HUD Scale is copied into
 * the overlay settings, so the Skill Recommendations frame always uses the real HUD size. Checked
 * on start and every 30 s (League writes game.cfg when you change the slider); a file read only.
 */
export function useHudAutoScale(): HudConfig | null {
  const { hud } = useOverlaySettings();
  const [cfg, setCfg] = useState<HudConfig | null>(null);
  useEffect(() => {
    if (!isTauri() || !hud.auto) return;
    let alive = true;
    const check = async () => {
      try {
        const c = await readHudConfig();
        if (!alive) return;
        setCfg(c);
        const cur = getOverlaySettings().hud;
        if (c.hudScale != null && cur.auto && Math.round(cur.scale) !== Math.round(c.hudScale)) overlayActions.setHud({ scale: c.hudScale });
      } catch (e) {
        console.warn('[overlay] game.cfg HUD scale:', e);
      }
    };
    void check();
    const id = window.setInterval(() => void check(), 30_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [hud.auto]);
  return cfg;
}
