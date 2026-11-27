import { useSyncExternalStore } from 'react';

export type ModuleId =
  | 'tactical-loading'
  | 'minimap-objectives'
  | 'skill-order'
  | 'trinket-alert'
  | 'ult-tracker'
  | 'shop-overlay'
  | 'tft-pivot'
  | 'tft-economy'
  | 'ai-coach';

export type Anchor = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center-top';
export type Preset = 'minimal' | 'balanced' | 'full' | 'custom';

export type GameKind = 'lol' | 'tft';

export interface ModuleDef {
  id: ModuleId;
  game: GameKind;
  title: string;
  blurb: string;
  /** false = shown in the Control Center as "Soon"; can't be enabled yet. */
  available: boolean;
  defaultAnchor: Anchor;
}

export const MODULES: ModuleDef[] = [
  { id: 'tactical-loading', game: 'lol', title: 'Tactical Loading Screen', blurb: 'Matchup intel while the game loads.', available: false, defaultAnchor: 'center-top' },
  { id: 'minimap-objectives', game: 'lol', title: 'Smart Minimap & Objective Radar', blurb: 'Dragon, Herald, Grubs and Baron timers with a 15 s pre-spawn alert.', available: true, defaultAnchor: 'top-right' },
  { id: 'skill-order', game: 'lol', title: 'Adaptive Skill Order', blurb: 'Next skill point suggestion from your build.', available: false, defaultAnchor: 'bottom-left' },
  { id: 'trinket-alert', game: 'lol', title: 'Context-Aware Trinket Alert', blurb: 'Control Ward and trinket swap reminders when vision matters.', available: true, defaultAnchor: 'center-top' },
  { id: 'ult-tracker', game: 'lol', title: 'Teamfight Ultimate & Spell Tracker', blurb: 'Enemy ultimate and summoner cooldowns.', available: false, defaultAnchor: 'top-left' },
  { id: 'shop-overlay', game: 'lol', title: 'Live Adaptive Shop Overlay', blurb: 'Counter-item picks and the gold power-spike recall bar.', available: true, defaultAnchor: 'bottom-right' },
  { id: 'tft-pivot', game: 'tft', title: 'Auto-Pivot & Hex Copilot', blurb: 'Top pivots from your board and components, plus hex positioning.', available: true, defaultAnchor: 'top-right' },
  { id: 'tft-economy', game: 'tft', title: 'Economy & Leveling Advisor', blurb: 'Level / roll / save advice and your next opponent.', available: true, defaultAnchor: 'bottom-right' },
  { id: 'ai-coach', game: 'lol', title: 'AI Coach Live Cards', blurb: 'Critical-moment calls from the RiftSense AI Coach (Basic+ package, voice on Standard+).', available: true, defaultAnchor: 'top-left' },
];

/** Modules the presets leave alone (keep their own switch, on by default), like the TFT ones. */
const PRESET_FREE: ReadonlySet<ModuleId> = new Set<ModuleId>(['ai-coach']);

export interface OverlaySettings {
  preset: Preset;
  enabled: Record<ModuleId, boolean>;
  anchors: Record<ModuleId, Anchor>;
  /** 0.5 - 1 */
  opacity: number;
}

export const PRESETS: Record<Exclude<Preset, 'custom'>, ModuleId[]> = {
  minimal: ['minimap-objectives'],
  balanced: ['minimap-objectives', 'shop-overlay'],
  full: ['minimap-objectives', 'shop-overlay', 'trinket-alert'],
};

const KEY = 'overlaySettings';

/** Presets only touch LoL modules; TFT modules keep their current switch (on by default). */
function fromPreset(p: Exclude<Preset, 'custom'>, prev?: Record<ModuleId, boolean>): Record<ModuleId, boolean> {
  const on = new Set(PRESETS[p]);
  return Object.fromEntries(
    MODULES.map((m) => [m.id, m.game === 'lol' && !PRESET_FREE.has(m.id) ? on.has(m.id) : (prev?.[m.id] ?? true)]),
  ) as Record<ModuleId, boolean>;
}

const defaults = (): OverlaySettings => ({
  preset: 'balanced',
  enabled: fromPreset('balanced'),
  anchors: Object.fromEntries(MODULES.map((m) => [m.id, m.defaultAnchor])) as Record<ModuleId, Anchor>,
  opacity: 1,
});

function load(): OverlaySettings {
  const d = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return d;
    const p = JSON.parse(raw) as Partial<OverlaySettings>;
    return {
      preset: p.preset ?? d.preset,
      enabled: { ...d.enabled, ...p.enabled },
      anchors: { ...d.anchors, ...p.anchors },
      opacity: typeof p.opacity === 'number' ? Math.min(1, Math.max(0.5, p.opacity)) : d.opacity,
    };
  } catch {
    return d;
  }
}

let current = load();
const listeners = new Set<() => void>();

function commit(next: OverlaySettings) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

// The overlay is a different window: pick up changes the Control Center saves.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      current = load();
      listeners.forEach((l) => l());
    }
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useOverlaySettings(): OverlaySettings {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

export const overlayActions = {
  setEnabled(id: ModuleId, on: boolean) {
    const def = MODULES.find((m) => m.id === id);
    if (!def?.available) return;
    commit({ ...current, preset: 'custom', enabled: { ...current.enabled, [id]: on } });
  },
  setAnchor(id: ModuleId, anchor: Anchor) {
    commit({ ...current, anchors: { ...current.anchors, [id]: anchor } });
  },
  setOpacity(opacity: number) {
    commit({ ...current, opacity: Math.min(1, Math.max(0.5, opacity)) });
  },
  applyPreset(p: Exclude<Preset, 'custom'>) {
    commit({ ...current, preset: p, enabled: fromPreset(p, current.enabled) });
  },
};

/** Modules that are both implemented and switched on. */
export const activeCount = (s: OverlaySettings, game: GameKind = 'lol'): number =>
  MODULES.filter((m) => m.game === game && m.available && s.enabled[m.id]).length;
