import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { GripVertical } from 'lucide-react';
import { cx } from '../lib/cx';
import { readLocal, updateLocal } from '../lib/localDb';
import type { ModuleId } from './settings';

/**
 * v2.1.0 movable overlay panels. F9 (or Alt+O) unlocks the overlay: every panel gets an emerald
 * grip, drag it anywhere on the screen; F9 / "Lock" locks it again (click-through) and the
 * position stays saved (offset from the panel's default spot, per module, in localStorage, so it
 * survives restarts and is shared with the main window's settings).
 * v2.5.0: every save is mirrored to the local database (collection overlay_positions, app data
 * folder), and restored from there when localStorage was cleared (WebView reset, reinstall).
 */

export type Offset = { x: number; y: number };
const KEY = 'riftsense:overlay:positions:v1';

function read(): Record<string, Offset> {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Record<string, Offset>) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

let state: Record<string, Offset> = read();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    state = read();
    notify();
  });
}

function write(next: Record<string, Offset>, mirror = true) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: the local database copy below still keeps it */
  }
  if (mirror) void updateLocal('overlay_positions', () => next);
  notify();
}

const isOffsets = (v: unknown): v is Record<string, Offset> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v) &&
  Object.values(v as object).every((o) => o && typeof (o as Offset).x === 'number' && typeof (o as Offset).y === 'number');

// Nothing in localStorage (first start after a WebView reset): take the copy from the local database.
if (typeof window !== 'undefined' && Object.keys(state).length === 0 && localStorage.getItem(KEY) === null) {
  void readLocal<Record<string, Offset>>('overlay_positions').then((saved) => {
    if (isOffsets(saved) && Object.keys(saved).length && Object.keys(state).length === 0) write(saved, false);
  });
}

export const usePanelOffsets = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );

export const setPanelOffset = (id: ModuleId, o: Offset) => write({ ...state, [id]: { x: Math.round(o.x), y: Math.round(o.y) } });
export const resetPanelOffsets = () => write({});

/**
 * One overlay module, shifted by its saved offset. `screen` = the module positions itself on the
 * whole screen (minimap / HUD modules): the wrapper then covers the screen and the grip is put
 * on the module's own box.
 */
export function MovablePanel({ id, title, unlocked, screen, opacity, children }: {
  id: ModuleId;
  title: string;
  unlocked: boolean;
  screen?: boolean;
  opacity: number;
  children: ReactNode;
}) {
  const saved = usePanelOffsets()[id] ?? { x: 0, y: 0 };
  const [drag, setDrag] = useState<Offset | null>(null);
  const start = useRef<{ px: number; py: number; o: Offset } | null>(null);
  const offset = drag ?? saved;

  // Screen modules: where the module's own box is inside the full-screen wrapper.
  const wrap = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (!screen || !unlocked || !wrap.current) return;
    const measure = () => {
      const w = wrap.current;
      if (!w) return;
      const base = w.getBoundingClientRect();
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      for (const el of Array.from(w.querySelectorAll<HTMLElement>(':scope > *:not([data-rs-grip])'))) {
        const rc = el.getBoundingClientRect();
        if (!rc.width && !rc.height) continue;
        l = Math.min(l, rc.left); t = Math.min(t, rc.top); r = Math.max(r, rc.right); b = Math.max(b, rc.bottom);
      }
      setBox(Number.isFinite(l) ? { left: l - base.left, top: t - base.top, width: r - l, height: b - t } : null);
    };
    measure();
    const id = window.setInterval(measure, 1000);
    return () => window.clearInterval(id);
  }, [screen, unlocked]);

  useEffect(() => {
    if (!unlocked) setDrag(null);
  }, [unlocked]);

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { px: e.clientX, py: e.clientY, o: offset };
    setDrag(offset);
  };
  const onMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    setDrag({ x: s.o.x + e.clientX - s.px, y: s.o.y + e.clientY - s.py });
  };
  const onUp = () => {
    if (start.current && drag) setPanelOffset(id, drag);
    start.current = null;
    setDrag(null);
  };

  const grip = unlocked ? (
    <div
      data-rs-grip
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      className="rs-grip pointer-events-auto absolute z-10 flex cursor-grab items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-bold active:cursor-grabbing"
      style={screen && box ? { left: box.left, top: Math.max(0, box.top - 24) } : { left: 0, top: -24 }}
    >
      <GripVertical size={11} /> {title}
    </div>
  ) : null;

  const transform = offset.x || offset.y ? `translate(${offset.x}px, ${offset.y}px)` : undefined;

  if (screen) {
    return (
      <div ref={wrap} className="pointer-events-none absolute inset-0" style={{ opacity, transform }}>
        {children}
        {unlocked && box && <div data-rs-grip className="rs-move-outline absolute" style={{ left: box.left - 4, top: box.top - 4, width: box.width + 8, height: box.height + 8 }} />}
        {grip}
      </div>
    );
  }
  return (
    <div className={cx('relative', unlocked && 'rs-move-outline-inline')} style={{ opacity, transform }}>
      {children}
      {grip}
    </div>
  );
}
