import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { text } from '../../intelligence/lol';
import type { Shape } from '../../intelligence/vision';
import { cx } from '../../lib/cx';
import { useText } from '../lolcoach/shared';
import { button } from '../theory/parts';
import { api, fileUrl, mmss } from './bridge';

export interface Mark { t: number; label: string; tone: 'event' | 'likely' | 'note' }
export interface Seek { t: number; until?: number; play?: boolean; n: number }
interface Props {
  id: string; width: number; height: number; fps: number | null; duration: number; marks: Mark[]; seek: Seek | null; onTime: (t: number) => void;
  shapes: Shape[]; tool: Shape['kind'] | null; onDraw: (s: Shape) => void; busy: boolean; onPlayable: () => void; reload: number;
}
const SPEEDS = [0.25, 0.5, 1];

/** The original recording. A format the window cannot play is shown picture by picture, or as a copy the user asks for. */
export default function Player({ id, width, height, fps, duration, marks, seek, onTime, shapes, tool, onDraw, busy, onPlayable, reload }: Props) {
  const tx = useText(), video = useRef<HTMLVideoElement>(null), stop = useRef<number | null>(null);
  const [src, setSrc] = useState<string | null | undefined>(undefined), [t, setT] = useState(0), [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1);
  const [picture, setPicture] = useState<string | null>(null), slot = useRef(0), asked = useRef(0);
  const step = 1 / (fps && fps > 5 ? fps : 30);

  useEffect(() => {
    let live = true;
    setSrc(undefined);
    api.open(id).then((r) => { if (live) setSrc(r.path ? fileUrl(r.path) : null); }, () => { if (live) setSrc(null); });
    return () => { live = false; };
  }, [id, reload]);
  useEffect(() => { if (video.current) video.current.playbackRate = speed; }, [speed, src]);

  const told = useRef(onTime); told.current = onTime;
  const show = useCallback((x: number) => { setT(x); told.current(x); }, []);
  const go = useCallback((x: number, until: number | null = null) => {
    const to = Math.min(Math.max(0, x), Math.max(0, duration - 0.05));
    stop.current = until;
    if (video.current) video.current.currentTime = to;
    show(to);
  }, [duration, show]);
  useEffect(() => { if (seek) { go(seek.t, seek.until ?? null); if (seek.play) void video.current?.play().catch(() => undefined); } }, [seek, go]);
  useEffect(() => {
    // Smoother than the four time updates a second a video sends.
    if (!playing) return;
    let f = 0;
    const tick = () => {
      const v = video.current;
      if (v) { show(v.currentTime); if (stop.current !== null && v.currentTime >= stop.current) { v.pause(); stop.current = null; } }
      f = requestAnimationFrame(tick);
    };
    f = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(f);
  }, [playing, show]);
  useEffect(() => {
    if (src !== null) return;
    const n = ++asked.current;
    const wait = setTimeout(() => {
      slot.current = (slot.current + 1) % 4;
      api.frame(id, t, slot.current).then((r) => { if (n === asked.current) setPicture(fileUrl(r.image, Date.now())); }, () => { if (n === asked.current) setPicture(null); });
    }, 180);
    return () => clearTimeout(wait);
  }, [src, t, id]);

  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) void v.play().catch(() => undefined); else v.pause(); };
  return (
    <div className="flex flex-col gap-2" onKeyDown={(e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      if (e.key === ',') go(t - step); else if (e.key === '.') go(t + step); else if (e.key === 'k') toggle(); else return;
      e.preventDefault();
    }}>
      <div className="relative w-full overflow-hidden rounded-lg bg-black" style={{ aspectRatio: `${width} / ${height}` }}>
        {src && <video ref={video} src={src} className="h-full w-full" preload="auto" playsInline onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
          onLoadedMetadata={(e) => { e.currentTarget.playbackRate = speed; if (t) e.currentTarget.currentTime = t; }} onError={() => { setPlaying(false); setSrc(null); }} onClick={tool ? undefined : toggle} />}
        {src === null && picture && <img src={picture} alt={tx(text(`Picture at ${mmss(t)}`, `Slika u ${mmss(t)}`))} className="h-full w-full object-contain" />}
        <Drawing width={width} height={height} shapes={shapes} tool={tool} onDraw={onDraw} />
      </div>
      <div className="relative h-7">
        <input type="range" min={0} max={duration} step={0.05} value={t} onChange={(e) => go(Number(e.target.value))} aria-label={tx(text('Position in the recording', 'Mjesto u snimku'))} aria-valuetext={mmss(t)} className="absolute inset-x-0 bottom-0 m-0 w-full accent-[#7B5CFA]" />
        {marks.map((m, i) => (
          <button key={i} type="button" tabIndex={-1} title={`${mmss(m.t)} ${m.label}`} aria-label={`${mmss(m.t)} ${m.label}`} onClick={() => go(m.t)}
            className={cx('absolute top-0 h-2.5 w-[5px] -translate-x-1/2 rounded-sm transition hover:scale-y-125', m.tone === 'note' ? 'bg-status-warning' : m.tone === 'likely' ? 'border border-brand-soft' : 'bg-brand-soft')} style={{ left: `calc(8px + ${(m.t / duration) * 100}% - ${(m.t / duration) * 16}px)` }} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={cx(button, 'flex w-11 items-center justify-center !px-0')} disabled={!src} aria-label={tx(playing ? text('Pause', 'Pauza') : text('Play', 'Pusti'))} onClick={toggle}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <button type="button" className={cx(button, 'flex w-9 items-center justify-center !px-0')} aria-label={tx(text('One picture back', 'Jedna slika nazad'))} title="," onClick={() => go(t - step)}><ChevronLeft size={16} /></button>
        <button type="button" className={cx(button, 'flex w-9 items-center justify-center !px-0')} aria-label={tx(text('One picture forward', 'Jedna slika naprijed'))} title="." onClick={() => go(t + step)}><ChevronRight size={16} /></button>
        <button type="button" className={button} onClick={() => go(t - 5)}>−5 s</button>
        <button type="button" className={button} onClick={() => go(t + 5)}>+5 s</button>
        <div className="flex overflow-hidden rounded-lg border border-line" role="group" aria-label={tx(text('Speed', 'Brzina'))}>
          {SPEEDS.map((s) => <button key={s} type="button" aria-pressed={speed === s} disabled={!src} onClick={() => setSpeed(s)} className={cx('num h-9 px-2.5 text-[13px] font-semibold disabled:opacity-50', speed === s ? 'bg-brand-primary/25 text-ink' : 'text-ink-muted hover:text-ink')}>{s}×</button>)}
        </div>
        <span className="num ml-auto text-[13.5px] font-semibold text-ink">{mmss(t)} <span className="text-ink-muted">/ {mmss(duration)}</span></span>
      </div>
      {src === null && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-3 py-2">
          <p className="min-w-[220px] flex-1 text-[13px] leading-snug text-ink-muted">{tx(text('This format cannot be played here directly, so you see single pictures. A copy that plays keeps the same picture and needs about as much space as the recording.', 'Ovaj format se ovdje ne može pustiti direktno, pa vidiš pojedinačne slike. Kopija koja se može pustiti ima istu sliku i zauzima približno isto mjesta kao snimak.'))}</p>
          <button type="button" className={button} disabled={busy} onClick={onPlayable}>{tx(text('Make a copy that plays', 'Napravi kopiju za puštanje'))}</button>
        </div>
      )}
    </div>
  );
}

function Drawing({ width, height, shapes, tool, onDraw }: { width: number; height: number; shapes: Shape[]; tool: Shape['kind'] | null; onDraw: (s: Shape) => void }) {
  const [now, setNow] = useState<Shape | null>(null);
  const at = (e: PointerEvent<SVGSVGElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect(), lim = (x: number) => Math.min(1, Math.max(0, x));
    return [lim((e.clientX - r.left) / r.width), lim((e.clientY - r.top) / r.height)];
  };
  const end = () => {
    if (now) { const a = now.points[0]!, b = now.points[now.points.length - 1]!; if (now.kind === 'pen' ? now.points.length > 2 : Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.01) onDraw(now); }
    setNow(null);
  };
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={cx('absolute inset-0 h-full w-full', tool ? 'cursor-crosshair touch-none' : 'pointer-events-none')} aria-hidden
      onPointerDown={(e) => { if (!tool) return; e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); setNow({ kind: tool, points: [p, p] }); }}
      onPointerMove={(e) => { if (!now) return; const p = at(e); setNow({ ...now, points: now.kind === 'pen' ? (now.points.length < 300 ? [...now.points, p] : now.points) : [now.points[0]!, p] }); }}
      onPointerUp={end} onPointerCancel={() => setNow(null)}>
      {[...shapes, ...(now ? [now] : [])].map((s, i) => <Drawn key={i} s={s} w={width} h={height} />)}
    </svg>
  );
}
function Drawn({ s, w, h }: { s: Shape; w: number; h: number }) {
  const p = s.points.map(([x, y]) => [x * w, y * h] as const), a = p[0]!, b = p[p.length - 1]!, line = w / 320;
  let d: string;
  if (s.kind === 'circle') { const rx = Math.abs(b[0] - a[0]), ry = Math.abs(b[1] - a[1]); d = `M${a[0] - rx},${a[1]}a${rx},${ry} 0 1,0 ${2 * rx},0a${rx},${ry} 0 1,0 ${-2 * rx},0`; }
  else if (s.kind === 'pen') d = `M${p.map((x) => x.join(',')).join('L')}`;
  else { const g = Math.atan2(b[1] - a[1], b[0] - a[0]), l = w / 45, e = (o: number) => `${b[0] - l * Math.cos(g + o)},${b[1] - l * Math.sin(g + o)}`; d = `M${a.join(',')}L${b.join(',')}M${e(0.5)}L${b.join(',')}L${e(-0.5)}`; }
  return <g fill="none" strokeLinecap="round" strokeLinejoin="round"><path d={d} stroke="#000" strokeOpacity={0.55} strokeWidth={line * 2} /><path d={d} stroke="#F5D76E" strokeWidth={line} /></g>;
}
