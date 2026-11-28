import type { HudSettings } from './settings';
import type { SkillKey } from './skillOrder';

/**
 * Where League draws the Q / W / E / R icons of the bottom HUD, in overlay (screen) pixels.
 * Measured for a 1920x1080 screen with HUD Scale 100: icons ~50 px, 57 px apart, centred a bit
 * left of the screen centre, 56 px above the bottom edge. HUD Scale 0 draws the HUD at ~70 %.
 * Everything scales with screen height and with the REAL HUD Scale (read from Config\game.cfg,
 * see hudConfig.ts): a wrong scale was what pushed the frame left, between Q and W. The level-up
 * button ("+" tab) sits right above each icon. The In-Game Overlays tab has X / Y / size sliders
 * with a live preview for HUD skins and ultrawide screens.
 */
const BASE = { size: 50, gap: 57, centerX: -24, bottom: 56, levelUp: 0.42 };

export interface SlotRect {
  key: SkillKey;
  cx: number;
  cy: number;
  size: number;
  /** Centre Y of the level-up button above the icon. */
  levelUpY: number;
}

/** HUD size factor for a screen height + HUD settings (1 = 1080p, HUD Scale 100). */
export const hudFactor = (h: HudSettings, viewH: number) => (viewH / 1080) * (0.7 + (0.3 * h.scale) / 100) * (1 + h.sizeAdjust / 100);

export function skillSlotRects(h: HudSettings, viewW: number, viewH: number): SlotRect[] {
  const k = hudFactor(h, viewH);
  const mid = viewW / 2 + BASE.centerX * k + h.offsetX;
  const cy = viewH - BASE.bottom * k + h.offsetY;
  const size = BASE.size * k;
  return (['Q', 'W', 'E', 'R'] as SkillKey[]).map((key, i) => ({
    key,
    cx: mid + (i - 1.5) * BASE.gap * k,
    cy,
    size,
    levelUpY: cy - size / 2 - (size * BASE.levelUp) / 2,
  }));
}
