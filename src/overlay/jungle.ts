import { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '../lib/tauri';
import type { LiveGame } from '../types/live';
import type { CampTimers, JungleStart, MinimapSettings } from './settings';

/**
 * Jungle Pathing: Summoner's Rift camp positions, timers, the full-clear route and a tracker for
 * cleared camps.
 *
 * What is live and what is not:
 *  - Game time, your team (ORDER = blue side, CHAOS = red side) and your position (JUNGLE) come
 *    from the Live Client API, every second.
 *  - The Live Client API has NO jungle-camp events (only Dragon / Herald / Baron / Grubs kills),
 *    so a camp's respawn timer starts when you press the "Camp cleared" hotkey. First spawns are
 *    exact (game clock).
 *  - Timers below are the defaults. They change with patches, so every one can be overridden in
 *    the In-Game Overlays tab (stored in overlay settings `campTimers`) without a new build.
 */

export type CampKind = 'blue' | 'gromp' | 'wolves' | 'raptors' | 'red' | 'krugs' | 'scuttle';
export type Side = 'ORDER' | 'CHAOS' | 'RIVER';

export interface Camp {
  id: string;
  kind: CampKind;
  side: Side;
  /** Summoner's Rift map units (about 0 - 14 870, origin bottom-left = blue base). */
  x: number;
  y: number;
}

export const CAMP_LABEL: Record<CampKind, string> = {
  blue: 'Blue Sentinel',
  gromp: 'Gromp',
  wolves: 'Murk Wolves',
  raptors: 'Raptors',
  red: 'Red Brambleback',
  krugs: 'Krugs',
  scuttle: 'Rift Scuttler',
};
export const CAMP_SHORT: Record<CampKind, string> = { blue: 'B', gromp: 'G', wolves: 'W', raptors: 'R', red: 'Rd', krugs: 'K', scuttle: 'S' };

/** Default first spawn / respawn in game seconds. Editable per camp in the Overlays tab. */
export const DEFAULT_TIMERS: Record<CampKind, { first: number; respawn: number }> = {
  blue: { first: 90, respawn: 300 },
  red: { first: 90, respawn: 300 },
  gromp: { first: 102, respawn: 135 },
  wolves: { first: 90, respawn: 135 },
  raptors: { first: 90, respawn: 135 },
  krugs: { first: 102, respawn: 135 },
  scuttle: { first: 210, respawn: 150 },
};

/** Playable area shown on the minimap (Summoner's Rift map units). */
export const MAP_W = 14820;
export const MAP_H = 14881;

/** Camp spawn points (Summoner's Rift map coordinates; the two jungles mirror each other). */
export const CAMPS: Camp[] = [
  { id: 'order-blue', kind: 'blue', side: 'ORDER', x: 3871, y: 7901 },
  { id: 'order-gromp', kind: 'gromp', side: 'ORDER', x: 2090, y: 8427 },
  { id: 'order-wolves', kind: 'wolves', side: 'ORDER', x: 3780, y: 6443 },
  { id: 'order-raptors', kind: 'raptors', side: 'ORDER', x: 6943, y: 5422 },
  { id: 'order-red', kind: 'red', side: 'ORDER', x: 7765, y: 4020 },
  { id: 'order-krugs', kind: 'krugs', side: 'ORDER', x: 8482, y: 2705 },
  { id: 'chaos-blue', kind: 'blue', side: 'CHAOS', x: 10984, y: 6960 },
  { id: 'chaos-gromp', kind: 'gromp', side: 'CHAOS', x: 12703, y: 6443 },
  { id: 'chaos-wolves', kind: 'wolves', side: 'CHAOS', x: 11008, y: 8387 },
  { id: 'chaos-raptors', kind: 'raptors', side: 'CHAOS', x: 7852, y: 9471 },
  { id: 'chaos-red', kind: 'red', side: 'CHAOS', x: 7101, y: 10900 },
  { id: 'chaos-krugs', kind: 'krugs', side: 'CHAOS', x: 6317, y: 12146 },
  { id: 'scuttle-top', kind: 'scuttle', side: 'RIVER', x: 4400, y: 9600 },
  { id: 'scuttle-bot', kind: 'scuttle', side: 'RIVER', x: 10500, y: 5170 },
];
const CAMP_BY_ID = new Map(CAMPS.map((c) => [c.id, c]));

export function timersFor(kind: CampKind, overrides: CampTimers): { first: number; respawn: number } {
  const d = DEFAULT_TIMERS[kind];
  const o = overrides[kind];
  return { first: o?.first ?? d.first, respawn: o?.respawn ?? d.respawn };
}

// ------------------------------------------------------------------ route

/**
 * Standard 6-camp full clear on your own side, then the closer Scuttle.
 * "auto" starts on the buff next to bot lane (the bot duo leashes it): Red for blue side, Blue for
 * red side. Either way the clear finishes on the opposite side of your jungle.
 */
export function fullClearRoute(team: 'ORDER' | 'CHAOS', start: JungleStart): string[] {
  const p = team === 'ORDER' ? 'order' : 'chaos';
  const startBuff = start === 'auto' ? (team === 'ORDER' ? 'red' : 'blue') : start;
  const camps = startBuff === 'red' ? ['red', 'krugs', 'raptors', 'wolves', 'blue', 'gromp'] : ['blue', 'gromp', 'wolves', 'raptors', 'red', 'krugs'];
  const ids = camps.map((k) => `${p}-${k}`);
  const last = CAMP_BY_ID.get(ids[ids.length - 1]!)!;
  const scuttle = ['scuttle-top', 'scuttle-bot']
    .map((id) => CAMP_BY_ID.get(id)!)
    .sort((a, b) => Math.hypot(a.x - last.x, a.y - last.y) - Math.hypot(b.x - last.x, b.y - last.y))[0]!;
  return [...ids, scuttle.id];
}

// ------------------------------------------------------------------ status

export type CampPhase = 'pending' | 'up' | 'dead';
export interface CampStatus {
  camp: Camp;
  phase: CampPhase;
  /** Seconds until it (re)spawns; 0 when up. */
  secondsUntil: number;
}

export function campStatus(camp: Camp, now: number, clearedAt: number | undefined, overrides: CampTimers): CampStatus {
  const t = timersFor(camp.kind, overrides);
  if (clearedAt !== undefined && now < clearedAt + t.respawn) return { camp, phase: 'dead', secondsUntil: clearedAt + t.respawn - now };
  if (clearedAt === undefined && now < t.first) return { camp, phase: 'pending', secondsUntil: t.first - now };
  return { camp, phase: 'up', secondsUntil: 0 };
}

/** The camp to go to next: first camp of the route that is up (or spawns first). */
export function nextOnRoute(route: string[], statuses: Map<string, CampStatus>): string | null {
  const list = route.map((id) => statuses.get(id)).filter((s): s is CampStatus => Boolean(s));
  const up = list.find((s) => s.phase === 'up');
  if (up) return up.camp.id;
  const soonest = [...list].sort((a, b) => a.secondsUntil - b.secondsUntil)[0];
  return soonest?.camp.id ?? null;
}

// ------------------------------------------------------------------ minimap geometry

/**
 * Minimap square on screen (CSS px of the overlay window, which covers the monitor).
 * League scales its minimap with the 0-100 "Minimap Scale" slider and with screen height. The
 * two constants below are the size at scale 0 and 100 on a 1080p screen; `sizeAdjust` (%) and
 * the offsets fine-tune the fit with the live calibration frame.
 */
export const MINIMAP_PX_1080 = { min: 200, max: 400 };

export interface MinimapRect { left: number; top: number; size: number }

export function minimapRect(m: MinimapSettings, viewW: number, viewH: number): MinimapRect {
  const base = MINIMAP_PX_1080.min + ((MINIMAP_PX_1080.max - MINIMAP_PX_1080.min) * m.scale) / 100;
  const size = Math.round(base * (viewH / 1080) * (1 + m.sizeAdjust / 100));
  const left = (m.side === 'right' ? viewW - size : 0) + m.offsetX;
  const top = viewH - size + m.offsetY;
  return { left, top, size };
}

/**
 * Map coordinates -> pixel inside the minimap square (y is flipped: blue base bottom-left).
 * `inset` (% of the square) is the frame League draws around the map picture.
 */
export const toMinimap = (x: number, y: number, size: number, inset = 0) => {
  const pad = (size * inset) / 100;
  const inner = size - pad * 2;
  return { px: pad + (x / MAP_W) * inner, py: pad + (1 - y / MAP_H) * inner };
};

// ------------------------------------------------------------------ tracker (overlay window)

const STORE = 'riftsense:jungleCleared';

interface Tracked {
  /** camp id -> game time of its last clear */
  cleared: Record<string, number>;
  /** Every mark, newest last, with the camp's previous clear time (for undo). */
  history: { id: string; prev?: number }[];
  /** Wall-clock second the game started (now - gameTime): tells this game from the previous one. */
  start?: number;
}

function loadTracked(): Tracked {
  try {
    const raw = sessionStorage.getItem(STORE);
    if (raw) return JSON.parse(raw) as Tracked;
  } catch {
    /* ignore */
  }
  return { cleared: {}, history: [] };
}

/**
 * Cleared-camp marks for the current game. "jungle:clear" marks `nextId` at the current game
 * time; "jungle:undo" takes the last mark back. Resets when a new game starts (clock goes back).
 */
export function useJungleTracker(game: LiveGame | null, nextIdRef: { current: string | null }) {
  const [tracked, setTracked] = useState<Tracked>(loadTracked);
  const timeRef = useRef(0);

  const now = game?.gameTime ?? 0;
  timeRef.current = now;

  // New game: start clean. (Pauses shift the start a little; 5 min of drift = another game.)
  const gameTime = game?.gameTime;
  useEffect(() => {
    if (gameTime === undefined) return;
    const start = Date.now() / 1000 - gameTime;
    setTracked((t) => {
      if (t.start === undefined) return { ...t, start };
      return Math.abs(t.start - start) > 300 ? { cleared: {}, history: [], start } : t;
    });
  }, [gameTime]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORE, JSON.stringify(tracked));
    } catch {
      /* ignore */
    }
  }, [tracked]);

  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | null = null;
    let alive = true;
    void listen<{ id: string }>('overlay:module-hotkey', (e) => {
      if (e.payload.id === 'jungle:clear') {
        const id = nextIdRef.current;
        if (!id) return;
        setTracked((t) => ({ ...t, cleared: { ...t.cleared, [id]: timeRef.current }, history: [...t.history, { id, prev: t.cleared[id] }] }));
      } else if (e.payload.id === 'jungle:undo') {
        setTracked((t) => {
          const last = t.history[t.history.length - 1];
          if (!last) return t;
          const cleared = { ...t.cleared };
          // Undoing a 2nd clear of a camp brings its 1st clear time back.
          if (last.prev === undefined) delete cleared[last.id];
          else cleared[last.id] = last.prev;
          return { ...t, cleared, history: t.history.slice(0, -1) };
        });
      }
    }).then((u) => {
      if (alive) un = u;
      else u();
    });
    return () => {
      alive = false;
      un?.();
    };
  }, [nextIdRef]);

  return useMemo(() => tracked.cleared, [tracked]);
}
