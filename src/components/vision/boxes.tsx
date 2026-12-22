import { useState, type PointerEvent } from 'react';
import type { Region } from '../../intelligence/vision';
import { cx } from '../../lib/cx';

export interface Box { id: string; r: Region; label?: string; faint?: boolean }
const lim = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const MIN = 0.004;

/** Rectangles over a picture. The chosen one can be moved, resized (corner) and nudged with the arrow keys. */
export default function Boxes({ src, alt, ratio, boxes, chosen, onChoose, onChange, onNew }: { src: string; alt: string; ratio: string; boxes: Box[]; chosen: string | null; onChoose: (id: string | null) => void; onChange: (id: string, r: Region) => void; onNew?: (r: Region) => void }) {
  const [drag, setDrag] = useState<{ id: string | null; how: 'move' | 'size' | 'new'; x: number; y: number; from: Region } | null>(null), [fresh, setFresh] = useState<Region | null>(null);
  const at = (e: PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const p = at(e), el = e.target as HTMLElement, id = el.closest<HTMLElement>('[data-box]')?.dataset.box ?? null, b = boxes.find((x) => x.id === id);
    if (!b && !onNew) return onChoose(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (b) { onChoose(b.id); setDrag({ id: b.id, how: el.dataset.size ? 'size' : 'move', ...p, from: b.r }); }
    else { onChoose(null); setDrag({ id: null, how: 'new', ...p, from: { x: p.x, y: p.y, w: 0, h: 0 } }); }
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const p = at(e), f = drag.from, dx = p.x - drag.x, dy = p.y - drag.y;
    if (drag.how === 'new') setFresh({ x: lim(Math.min(p.x, drag.x)), y: lim(Math.min(p.y, drag.y)), w: Math.abs(lim(p.x) - drag.x), h: Math.abs(lim(p.y) - drag.y) });
    else if (dx || dy) onChange(drag.id!, drag.how === 'move' ? { ...f, x: lim(f.x + dx, 0, 1 - f.w), y: lim(f.y + dy, 0, 1 - f.h) } : { ...f, w: lim(f.w + dx, MIN, 1 - f.x), h: lim(f.h + dy, MIN, 1 - f.y) });
  };
  const up = () => { if (drag?.how === 'new' && fresh && fresh.w > MIN && fresh.h > MIN) onNew?.(fresh); setDrag(null); setFresh(null); };
  const css = (r: Region) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
  return (
    <div className={cx('relative w-full touch-none select-none overflow-hidden rounded-lg bg-black', onNew && 'cursor-crosshair')} style={{ aspectRatio: ratio }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { setDrag(null); setFresh(null); }}>
      <img src={src} alt={alt} draggable={false} className="h-full w-full" />
      {boxes.map((b) => {
        const on = b.id === chosen;
        return (
          <button key={b.id} type="button" data-box={b.id} aria-label={b.label ?? b.id} aria-pressed={on} title={b.label ?? b.id} onFocus={() => onChoose(b.id)}
            onKeyDown={(e) => {
              const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
              if (!k) return;
              e.preventDefault();
              const s = 0.0005 * (e.shiftKey ? 10 : 1);
              onChange(b.id, { ...b.r, x: lim(b.r.x + k[0]! * s, 0, 1 - b.r.w), y: lim(b.r.y + k[1]! * s, 0, 1 - b.r.h) });
            }}
            className={cx('absolute cursor-move border', on ? 'z-10 border-2 border-white bg-white/10' : b.faint ? 'border-brand-soft/50' : 'border-[#F5D76E]')} style={css(b.r)}>
            {on && <span data-size="1" className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-sm bg-white" />}
          </button>
        );
      })}
      {fresh && <span className="pointer-events-none absolute border-2 border-white" style={css(fresh)} />}
    </div>
  );
}
