import { useSyncExternalStore } from 'react';

export type ModuleId =
  | 'tactical-loading'
  | 'minimap-objectives'
  | 'skill-order'
  | 'jungle-pathing'
  | 'trinket-alert'
  | 'shop-overlay'
  | 'tft-pivot'
  | 'tft-economy'
  | 'ai-coach'
  | 'jungle-timers'
  | 'inhib-timers'
  | 'live-stats'
  | 'gold-diff'
  | 'heal-tracker'
  | 'aram-relics'
  | 'dynamic-build'
  // v2.5.0 In-Game Overlay paket
  | 'tactical-advisor'
  | 'objective-strip'
  | 'augment-tiers'
  | 'relic-timer'
  | 'control-wards'
  | 'matchup-cards';

/** Queue types a LoL module is meant for (the "Ranked / ARAM" tags on its card). */
export type ModuleMode = 'ranked' | 'aram';

export type Anchor = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center-top' | 'center-bottom' | 'left-center' | 'right-center';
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
  /** LoL only: Summoner's Rift (Ranked / Normal) and / or ARAM. */
  modes?: ModuleMode[];
}

const RANKED: ModuleMode[] = ['ranked'];
const BOTH: ModuleMode[] = ['ranked', 'aram'];
const ARAM: ModuleMode[] = ['aram'];

export const MODULES: ModuleDef[] = [
  { id: 'dynamic-build', game: 'lol', modes: BOTH, title: 'Live Dynamic Build', blurb: 'What to buy next, re-ranked live from your runes and what the 5 enemies build (armor, magic resist, healing, shields, crit, fed carries), each with the reason from this game and 2 alternatives. Alt+B to open, and a short pop-up when you have the gold. Keeps a RiftSense item set in the client up to date.', available: true, defaultAnchor: 'right-center' },
  { id: 'tactical-loading', game: 'lol', modes: BOTH, title: 'Pre-Game Scouting', blurb: 'Real names, rank, winrate, champion KDA, Premade Duo / Trio badges and the AD / AP split of both teams. Only on the loading screen: it hides the moment the match starts (hotkey for a quick look).', available: true, defaultAnchor: 'center-top' },
  { id: 'minimap-objectives', game: 'lol', modes: RANKED, title: 'Gold/CS & Objective Pop-Ups', blurb: 'Small gold / CS strip, and a 4-5 s pop-up exactly 1 minute before the objective that matters most right now (Dragon, Herald, Grubs or Baron).', available: true, defaultAnchor: 'top-right' },
  { id: 'skill-order', game: 'lol', modes: BOTH, title: 'Skill Recommendations', blurb: 'Emerald frame and ▼ arrow right over the level-up button of Q/W/E/R while you have a skill point to spend; gone the moment you level it. HUD Scale is read from game.cfg, X / Y fine tuning below.', available: true, defaultAnchor: 'center-bottom' },
  { id: 'jungle-pathing', game: 'lol', modes: RANKED, title: 'Jungle Pathing (Minimap)', blurb: 'Full-clear route and camp respawn timers drawn right on your minimap, the whole match. Calibrate it to your minimap below.', available: true, defaultAnchor: 'bottom-right' },
  { id: 'jungle-timers', game: 'lol', modes: RANKED, title: 'Jungle Timers', blurb: 'Spawn and respawn timers of every camp and both Scuttlers right on the minimap, for any role. First spawns are exact; a respawn starts when the camp is marked cleared (hotkey, or a click in Alt+O mode).', available: true, defaultAnchor: 'bottom-right' },
  { id: 'inhib-timers', game: 'lol', modes: BOTH, title: 'Inhibitor Timers', blurb: 'Respawn countdown of every destroyed inhibitor, for both teams, straight from the game’s own events.', available: true, defaultAnchor: 'right-center' },
  { id: 'live-stats', game: 'lol', modes: RANKED, title: 'Real-Time Stats', blurb: 'Your CS/min and Gold/min live, next to the average of your rank in your role.', available: true, defaultAnchor: 'top-left' },
  { id: 'gold-diff', game: 'lol', modes: BOTH, title: 'Gold & Item Comparison', blurb: 'Total item value of both teams side by side, and the difference, updated every second.', available: true, defaultAnchor: 'center-top' },
  { id: 'heal-tracker', game: 'lol', modes: BOTH, title: 'Healing Item Tracker', blurb: 'How many enemy champions and items heal, and who on your team already has Grievous Wounds (anti-heal).', available: true, defaultAnchor: 'right-center' },
  { id: 'aram-relics', game: 'lol', modes: ARAM, title: 'ARAM Health Timers', blurb: 'Health Relic timers on Howling Abyss: first spawn exact, respawn after you mark a relic taken (click in Alt+O mode).', available: true, defaultAnchor: 'center-bottom' },
  { id: 'trinket-alert', game: 'lol', modes: RANKED, title: 'Trinket Swap Pop-Up', blurb: 'At level 9 / 10 a 4-5 s pop-up high on the screen reminds you to swap the Stealth Ward trinket, then hides.', available: true, defaultAnchor: 'center-top' },
  { id: 'shop-overlay', game: 'lol', modes: BOTH, title: 'Runes, Shop & Recall Pop-Ups', blurb: 'Your runes once at the start, the next item in order (Starter → Boots → 1st core → 2nd core → situational) when you have the gold, and a recall pop-up at the right moment for an item spike.', available: true, defaultAnchor: 'bottom-right' },
  { id: 'tft-pivot', game: 'tft', title: 'Tracked Comp & Positions', blurb: 'The comp you chose to track and its positions. The same for the whole match: no advice from the game state.', available: true, defaultAnchor: 'top-right' },
  { id: 'tft-economy', game: 'tft', title: 'Shop Odds & XP Table', blurb: 'Shop odds and XP for every level of the current set. Fixed numbers, no advice.', available: true, defaultAnchor: 'bottom-right' },
  // v2.5.0 In-Game Overlay paket (widgets/TacticalPack.tsx). Blurbs say plainly what the Live Client API really gives.
  { id: 'tactical-advisor', game: 'lol', modes: BOTH, title: 'Taktički Savetnik & Draft Advisor', blurb: 'Champ select / loading: your pick and your lane opponent with W-L on the champion and win rate (match history). In game: up to 3 tactical calls from the live game data (objectives, gold, enemy items) plus Coach cards. powered by RiftSense.', available: true, defaultAnchor: 'left-center' },
  { id: 'objective-strip', game: 'lol', modes: RANKED, title: 'Jungle & Objective Tracker', blurb: 'Vertical strip next to the minimap: Dragon, Baron, Herald, Grubs and your camps + Scuttlers with seconds to spawn. Objectives come from the game events; camp respawns need the camp marked cleared (Jungle Timers hotkey).', available: true, defaultAnchor: 'bottom-right' },
  { id: 'augment-tiers', game: 'lol', modes: ARAM, title: 'ARAM / Arena Augment Tiers', blurb: 'S+ / A / D badge and a 0-150 score over the 3 augments on offer. Preview only for now: the Live Client API does not tell which augments are offered.', available: true, defaultAnchor: 'center-top' },
  { id: 'relic-timer', game: 'lol', modes: ARAM, title: 'ARAM Health Relic Pill', blurb: 'Dark 1:05 pill with a stopwatch on screen and small pills on the minimap. First spawn exact; a respawn starts when the relic is marked taken (ARAM Health Timers panel). Minimap spots are approximate.', available: true, defaultAnchor: 'center-top' },
  { id: 'control-wards', game: 'lol', modes: BOTH, title: 'Enemy Control Wards', blurb: 'Portraits of the 5 enemies with how many Control Wards each one carries. Real data, but only wards in their inventory: placed wards are not visible to the API.', available: true, defaultAnchor: 'right-center' },
  { id: 'matchup-cards', game: 'lol', modes: BOTH, title: 'Loading Screen Matchup Cards', blurb: 'One card per enemy on the loading screen: splash, rank, tags (Autofilled, Main, Lako za gank), WR, KDA and the AD / AP / True damage bar. "Lako za gank" is an estimate from the champion profile.', available: true, defaultAnchor: 'center-top' },
  { id: 'ai-coach', game: 'lol', modes: BOTH, title: 'Coach Live Cards', blurb: 'Critical-moment calls from the RiftSense Coach (Basic+ package, voice on Standard+).', available: true, defaultAnchor: 'top-left' },
];

/** LoL modules in the order the In-Game Overlays tab shows their cards. */
export const PRIMARY_MODULES: ModuleId[] = [
  'tactical-advisor',
  'matchup-cards',
  'control-wards',
  'objective-strip',
  'relic-timer',
  'augment-tiers',
  'dynamic-build',
  'tactical-loading',
  'ai-coach',
  'skill-order',
  'jungle-timers',
  'inhib-timers',
  'live-stats',
  'gold-diff',
  'heal-tracker',
  'aram-relics',
  'minimap-objectives',
  'shop-overlay',
  'jungle-pathing',
  'trinket-alert',
];

/** Summoner's Rift vs Howling Abyss: ARAM-only modules stay off the Rift and vice versa. */
export const moduleFitsMap = (m: ModuleDef, mapNumber: number | undefined): boolean => {
  if (!m.modes || !mapNumber) return true;
  return mapNumber === 12 ? m.modes.includes('aram') : m.modes.includes('ranked');
};

/** Default per-module toggle hotkeys (Alt+Shift+1..4: unused by League's default keybinds). */
export const DEFAULT_HOTKEYS: Partial<Record<ModuleId, string>> = {
  'tactical-loading': 'Alt+Shift+1',
  'ai-coach': 'Alt+Shift+2',
  'minimap-objectives': 'Alt+Shift+3',
  'shop-overlay': 'Alt+Shift+4',
  'skill-order': 'Alt+Shift+5',
  'jungle-pathing': 'Alt+Shift+6',
};

/** In-game actions that are not module on/off switches (sent to Rust with the module hotkeys). */
export type ActionId = 'jungle:clear' | 'jungle:undo' | 'scouting:peek' | 'build:toggle';
export const ACTIONS: { id: ActionId; label: string; hint: string; group: 'jungle' | 'scouting' | 'build' }[] = [
  { id: 'build:toggle', group: 'build', label: 'Open / close Dynamic Build', hint: 'In game: shows the Live Dynamic Build panel (press again to hide it).' },
  { id: 'jungle:clear', group: 'jungle', label: 'Camp cleared', hint: 'Marks the highlighted camp of your route as cleared and starts its respawn timer.' },
  { id: 'jungle:undo', group: 'jungle', label: 'Undo last camp', hint: 'Takes back the last "camp cleared".' },
  { id: 'scouting:peek', group: 'scouting', label: 'Quick look at scouting', hint: 'In game: shows Pre-Game Scouting for 10 s (press again to hide it).' },
];
export const DEFAULT_ACTION_HOTKEYS: Record<ActionId, string> = { 'jungle:clear': 'Alt+Shift+7', 'jungle:undo': 'Alt+Shift+8', 'scouting:peek': 'Alt+Shift+9', 'build:toggle': 'Alt+B' };
export const isActionId = (id: string): id is ActionId => ACTIONS.some((a) => a.id === id);

/** Where the in-game minimap sits, so the Jungle Pathing module lines up with it. */
export interface MinimapSettings {
  /** Same 0-100 value as League's Settings > Interface > Minimap Scale. */
  scale: number;
  side: 'right' | 'left';
  /** Fine tuning in screen pixels / percent, for a pixel-exact fit. */
  offsetX: number;
  offsetY: number;
  sizeAdjust: number;
  /** Border of League's minimap frame around the map picture, percent of its size. */
  inset: number;
}
export const DEFAULT_MINIMAP: MinimapSettings = { scale: 33, side: 'right', offsetX: 0, offsetY: 0, sizeAdjust: 0, inset: 0 };

/** Where the game's Q/W/E/R icons sit, so the level-up highlight lands right on them. */
export interface HudSettings {
  /** Same 0-100 value as League's Settings > Interface > HUD Scale. */
  scale: number;
  /** Take `scale` from League's Config\game.cfg ([HUD] GlobalScale) automatically. */
  auto: boolean;
  offsetX: number;
  offsetY: number;
  /** Fine tuning of icon size + spacing, percent. */
  sizeAdjust: number;
}
export const DEFAULT_HUD: HudSettings = { scale: 100, auto: true, offsetX: 0, offsetY: 0, sizeAdjust: 0 };

/** ARAM Health Relics (Howling Abyss), game seconds. Editable: Riot retimes them now and then. */
export interface RelicTimers { first: number; respawn: number }
export const DEFAULT_RELICS: RelicTimers = { first: 180, respawn: 40 };

export type JungleStart = 'auto' | 'red' | 'blue';
/** Per-camp timer overrides in seconds (first spawn / respawn), when Riot retimes a camp. */
export type CampTimers = Record<string, { first?: number; respawn?: number }>;

/** Modules the presets leave alone (keep their own switch, on by default), like the TFT ones. */
const PRESET_FREE: ReadonlySet<ModuleId> = new Set<ModuleId>(['ai-coach', 'tactical-loading']);

export interface OverlaySettings {
  preset: Preset;
  enabled: Record<ModuleId, boolean>;
  anchors: Record<ModuleId, Anchor>;
  /** 0.5 - 1, the whole HUD */
  opacity: number;
  /** 0.2 - 1 per module (multiplied with `opacity`) */
  moduleOpacity: Record<ModuleId, number>;
  /** Toggle hotkey per module ("Alt+Shift+1"), '' = none */
  hotkeys: Record<ModuleId, string>;
  /** Switch the game to Borderless automatically when it is set to exclusive Fullscreen. */
  autoBorderless: boolean;
  actionHotkeys: Record<ActionId, string>;
  minimap: MinimapSettings;
  hud: HudSettings;
  jungleStart: JungleStart;
  campTimers: CampTimers;
  relics: RelicTimers;
  /** Live Dynamic Build: keep the "RiftSense" item set in the client updated (LCU). */
  autoItemSet: boolean;
}

export const PRESETS: Record<Exclude<Preset, 'custom'>, ModuleId[]> = {
  minimal: ['minimap-objectives', 'inhib-timers'],
  balanced: ['dynamic-build', 'minimap-objectives', 'shop-overlay', 'trinket-alert', 'skill-order', 'inhib-timers', 'aram-relics', 'tactical-advisor', 'control-wards', 'matchup-cards'],
  full: [
    'dynamic-build', 'minimap-objectives', 'shop-overlay', 'trinket-alert', 'skill-order', 'inhib-timers', 'aram-relics',
    'jungle-timers', 'live-stats', 'gold-diff', 'heal-tracker',
    'tactical-advisor', 'objective-strip', 'relic-timer', 'control-wards', 'matchup-cards',
  ],
};

/**
 * v2.5.0 "Testiraj overlay" sandbox: all 8 components of the In-Game Overlay paket at once, with
 * sample data, draggable (positions saved for the real game). Sent as the test module id.
 */
export const PACK_TEST = 'pack';
export const PACK_MODULES: ModuleId[] = [
  'tactical-advisor', 'jungle-timers', 'objective-strip', 'augment-tiers', 'relic-timer', 'control-wards', 'matchup-cards', 'skill-order',
];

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
  moduleOpacity: Object.fromEntries(MODULES.map((m) => [m.id, 1])) as Record<ModuleId, number>,
  hotkeys: Object.fromEntries(MODULES.map((m) => [m.id, DEFAULT_HOTKEYS[m.id] ?? ''])) as Record<ModuleId, string>,
  autoBorderless: true,
  actionHotkeys: { ...DEFAULT_ACTION_HOTKEYS },
  minimap: { ...DEFAULT_MINIMAP },
  hud: { ...DEFAULT_HUD },
  jungleStart: 'auto',
  campTimers: {},
  relics: { ...DEFAULT_RELICS },
  autoItemSet: true,
});

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
function cleanMinimap(m: Partial<MinimapSettings> | undefined): MinimapSettings {
  const d = DEFAULT_MINIMAP;
  return {
    scale: clamp(m?.scale, 0, 100, d.scale),
    side: m?.side === 'left' ? 'left' : 'right',
    offsetX: clamp(m?.offsetX, -400, 400, d.offsetX),
    offsetY: clamp(m?.offsetY, -400, 400, d.offsetY),
    sizeAdjust: clamp(m?.sizeAdjust, -30, 30, d.sizeAdjust),
    inset: clamp(m?.inset, 0, 12, d.inset),
  };
}
function cleanHud(h: Partial<HudSettings> | undefined): HudSettings {
  const d = DEFAULT_HUD;
  return {
    scale: clamp(h?.scale, 0, 100, d.scale),
    auto: typeof h?.auto === 'boolean' ? h.auto : d.auto,
    offsetX: clamp(h?.offsetX, -600, 600, d.offsetX),
    offsetY: clamp(h?.offsetY, -400, 400, d.offsetY),
    sizeAdjust: clamp(h?.sizeAdjust, -40, 40, d.sizeAdjust),
  };
}

const clampModuleOpacity = (v: number) => Math.min(1, Math.max(0.2, v));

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
      moduleOpacity: Object.fromEntries(
        MODULES.map((m) => {
          const v = p.moduleOpacity?.[m.id];
          return [m.id, typeof v === 'number' ? clampModuleOpacity(v) : d.moduleOpacity[m.id]];
        }),
      ) as Record<ModuleId, number>,
      hotkeys: { ...d.hotkeys, ...p.hotkeys },
      autoBorderless: typeof p.autoBorderless === 'boolean' ? p.autoBorderless : d.autoBorderless,
      actionHotkeys: { ...d.actionHotkeys, ...p.actionHotkeys },
      minimap: cleanMinimap(p.minimap),
      hud: cleanHud(p.hud),
      jungleStart: p.jungleStart === 'red' || p.jungleStart === 'blue' ? p.jungleStart : 'auto',
      campTimers: p.campTimers && typeof p.campTimers === 'object' ? p.campTimers : {},
      relics: { first: clamp(p.relics?.first, 0, 900, DEFAULT_RELICS.first), respawn: clamp(p.relics?.respawn, 5, 600, DEFAULT_RELICS.respawn) },
      autoItemSet: typeof p.autoItemSet === 'boolean' ? p.autoItemSet : d.autoItemSet,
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

/** Current settings outside React (e.g. when a game starts). */
export const getOverlaySettings = (): OverlaySettings => current;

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
  setModuleOpacity(id: ModuleId, opacity: number) {
    commit({ ...current, moduleOpacity: { ...current.moduleOpacity, [id]: clampModuleOpacity(opacity) } });
  },
  setAutoBorderless(on: boolean) {
    commit({ ...current, autoBorderless: on });
  },
  setHotkey(id: ModuleId, accel: string) {
    commit({ ...current, hotkeys: { ...current.hotkeys, [id]: accel } });
  },
  setActionHotkey(id: ActionId, accel: string) {
    commit({ ...current, actionHotkeys: { ...current.actionHotkeys, [id]: accel } });
  },
  setMinimap(patch: Partial<MinimapSettings>) {
    commit({ ...current, minimap: cleanMinimap({ ...current.minimap, ...patch }) });
  },
  setHud(patch: Partial<HudSettings>) {
    commit({ ...current, hud: cleanHud({ ...current.hud, ...patch }) });
  },
  setJungleStart(start: JungleStart) {
    commit({ ...current, jungleStart: start });
  },
  /** seconds, or undefined to go back to the default. */
  setCampTimer(campKind: string, field: 'first' | 'respawn', seconds: number | undefined) {
    const prev = current.campTimers[campKind] ?? {};
    const next = { ...prev, [field]: seconds };
    if (seconds === undefined) delete next[field];
    commit({ ...current, campTimers: { ...current.campTimers, [campKind]: next } });
  },
  resetCampTimers() {
    commit({ ...current, campTimers: {} });
  },
  setAutoItemSet(on: boolean) {
    commit({ ...current, autoItemSet: on });
  },
  setRelics(patch: Partial<RelicTimers>) {
    const r = { ...current.relics, ...patch };
    commit({ ...current, relics: { first: clamp(r.first, 0, 900, DEFAULT_RELICS.first), respawn: clamp(r.respawn, 5, 600, DEFAULT_RELICS.respawn) } });
  },
  /** Module hotkey pressed (Rust `overlay:module-hotkey`): flip that module. Returns the new state. */
  toggle(id: ModuleId): boolean {
    const next = !current.enabled[id];
    overlayActions.setEnabled(id, next);
    return current.enabled[id] ?? next;
  },
  applyPreset(p: Exclude<Preset, 'custom'>) {
    commit({ ...current, preset: p, enabled: fromPreset(p, current.enabled) });
  },
};

/** Modules that are both implemented and switched on. */
export const activeCount = (s: OverlaySettings, game: GameKind = 'lol'): number =>
  MODULES.filter((m) => m.game === game && m.available && s.enabled[m.id]).length;
