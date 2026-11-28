import type { HudSettings } from './settings';
import type { SkillKey } from './skillOrder';

/**
 * Where League draws the Q / W / E / R icons of the bottom HUD, in overlay (screen) pixels.
 * Measured for a 1920x1080 screen with HUD Scale 100: icons ~50 px, 57 px apart, centred a bit
 * left of the screen centre, 56 px above the bottom edge. HUD Scale 0 draws the HUD at ~70 %.
 * Everything scales with screen height, and the In-Game Overlays tab has fine X / Y / size
 * sliders plus a live test, because skins of the HUD and ultrawide screens can differ.
 */
const BASE = { size: 50, gap: 57, centerX: -24, bottom: 56 };

export interface SlotRect {
  key: SkillKey;
  cx: number;
  cy: number;
  size: number;
}

export function skillSlotRects(h: HudSettings, viewW: number, viewH: number): SlotRect[] {
  const k = (viewH / 1080) * (0.7 + (0.3 * h.scale) / 100) * (1 + h.sizeAdjust / 100);
  const mid = viewW / 2 + BASE.centerX * k + h.offsetX;
  const cy = viewH - BASE.bottom * k + h.offsetY;
  return (['Q', 'W', 'E', 'R'] as SkillKey[]).map((key, i) => ({ key, cx: mid + (i - 1.5) * BASE.gap * k, cy, size: BASE.size * k }));
}
