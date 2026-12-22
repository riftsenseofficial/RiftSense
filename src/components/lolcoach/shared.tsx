import { useId, useState, type MouseEvent, type ReactNode } from 'react';
import { useLang } from '../../i18n';
import { clock, formatValue, text, type MetricResult, type Text } from '../../intelligence/lol';
import { cx } from '../../lib/cx';

/**
 * Building blocks of the post-game coach. Its texts are written in both languages next to the
 * analysis, so this part of the page is marked `data-no-i18n` and picks the language itself.
 */
export function useText(): (t: Text) => string {
  const lang = useLang();
  return (t) => t[lang];
}

export const Panel = ({ title, note, children }: { title: Text; note?: Text; children: ReactNode }) => {
  const tx = useText();
  return (
    <section className="panel px-5 py-4" aria-label={tx(title)}>
      <h2 className="font-display text-[15px] font-bold text-ink">{tx(title)}</h2>
      {note && <p className="mt-0.5 text-[12.5px] leading-snug text-ink-muted">{tx(note)}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
};

export const Empty = ({ children }: { children: ReactNode }) => <p className="text-[13.5px] leading-snug text-ink-muted">{children}</p>;

/** A moment of the match; opens it on the timeline. */
export function Moment({ tMs, onJump }: { tMs: number; onJump: (tMs: number) => void }) {
  const tx = useText();
  return (
    <button type="button" onClick={() => onJump(tMs)} title={tx(text('Show on the timeline', 'Prikaži na timeline-u'))}
      className="num shrink-0 rounded-md border border-line bg-obsidian-raised px-1.5 text-[12.5px] font-semibold text-brand-soft transition hover:border-brand-active focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent">
      {clock(tMs)}
    </button>
  );
}

const HOW: Record<'low' | 'medium' | 'high', { short: Text; long: Text }> = {
  high: { short: text('Measured', 'Izmjereno'), long: text('Counted from recorded events or final statistics.', 'Prebrojano iz zabilježenih događaja ili završne statistike.') },
  medium: { short: text('Sampled', 'Iz uzoraka'), long: text('Read from samples one minute apart.', 'Pročitano iz uzoraka na svaki minut.') },
  low: { short: text('Estimated', 'Procjena'), long: text('Depends on a RiftSense rule, not on a recorded fact.', 'Zavisi od RiftSense pravila, a ne od zabilježene činjenice.') },
};
export function Confidence({ level }: { level: MetricResult['confidence']['level'] }) {
  const tx = useText();
  if (level === 'insufficient') return null;
  return <span className="pill shrink-0 border border-line bg-obsidian-raised py-0.5 text-[11.5px] text-ink-muted" title={tx(HOW[level].long)}>{tx(HOW[level].short)}</span>;
}

const VERDICT = {
  better: { t: text('Better than usual', 'Bolje nego obično'), c: 'text-status-success-text' },
  worse: { t: text('Worse than usual', 'Lošije nego obično'), c: 'text-status-danger-text' },
  usual: { t: text('As usual', 'Kao i obično'), c: 'text-ink-muted' },
};

export function MetricCard({ m, onJump }: { m: MetricResult; onJump: (tMs: number) => void }) {
  const tx = useText();
  const v = m.verdict ? VERDICT[m.verdict] : m.flagged ? { t: text('Worth a look', 'Vrijedi pogledati'), c: 'text-status-warning-text' } : null;
  return (
    <article className="flex flex-col gap-1.5 rounded-lg bg-obsidian-raised px-4 py-3" data-metric={m.id}>
      <div className="flex items-start gap-2">
        <h3 className="flex-1 text-[13px] font-semibold leading-snug text-ink-body">{tx(m.label)}</h3>
        <Confidence level={m.confidence.level} />
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <span className="num text-[22px] font-extrabold text-ink">{formatValue(m.unit, m.value!)}</span>
        {v && <span className={cx('text-[12.5px] font-semibold', v.c)}>{tx(v.t)}</span>}
      </div>
      {m.baseline && <p className="num text-[12px] text-ink-muted">{formatValue(m.unit, m.baseline.value)}: {tx(m.baseline.origin)}</p>}
      <p className="text-[13px] leading-snug text-ink-body">{tx(m.explanation)}</p>
      {m.improvement && <p className="border-l-2 border-brand-accent pl-2.5 text-[13px] leading-snug text-ink">{tx(m.improvement)}</p>}
      <EvidenceList items={m.evidence} onJump={onJump} />
    </article>
  );
}

export function EvidenceList({ items, onJump }: { items: MetricResult['evidence']; onJump: (tMs: number) => void }) {
  const tx = useText();
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const shown = open ? items : items.slice(0, 3);
  return (
    <ul className="mt-0.5 flex flex-col gap-1">
      {shown.map((e, i) => (
        <li key={i} className="flex items-baseline gap-2 text-[12.5px] leading-snug text-ink-muted">
          {e.tMs !== null && <Moment tMs={e.tMs} onJump={onJump} />}
          <span>{tx(e.text)}</span>
        </li>
      ))}
      {items.length > 3 && (
        <li>
          <button type="button" onClick={() => setOpen(!open)} className="text-[12.5px] font-semibold text-brand-soft hover:text-ink">
            {tx(open ? text('Show less', 'Prikaži manje') : text(`Show all ${items.length}`, `Prikaži sve (${items.length})`))}
          </button>
        </li>
      )}
    </ul>
  );
}

/** Metrics with a value as cards; the others in one quiet list with the reason. */
export function MetricGrid({ metrics, onJump }: { metrics: MetricResult[]; onJump: (tMs: number) => void }) {
  const tx = useText();
  const ok = metrics.filter((m) => m.status === 'ok');
  const no = metrics.filter((m) => m.status !== 'ok');
  return (
    <div className="flex flex-col gap-3">
      {ok.length > 0 && <div className="grid grid-cols-1 gap-3 min-[900px]:grid-cols-2">{ok.map((m) => <MetricCard key={m.id} m={m} onJump={onJump} />)}</div>}
      {no.length > 0 && (
        <details className="rounded-lg border border-line px-4 py-2.5" open={!ok.length}>
          <summary className="cursor-pointer text-[13px] font-semibold text-ink-muted">{tx(text(`Not available for this match (${no.length})`, `Nije dostupno za ovaj meč (${no.length})`))}</summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {no.map((m) => (
              <li key={m.id} className="text-[12.5px] leading-snug text-ink-muted"><span className="font-semibold text-ink-body">{tx(m.label)}.</span> {tx(m.explanation)}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function Chips<T extends string>({ items, value, onPick, label }: { items: { id: T; label: string }[]; value: T; onPick: (id: T) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {items.map((f) => (
        <button key={f.id} type="button" aria-pressed={value === f.id} onClick={() => onPick(f.id)}
          className={cx('rounded-full border px-3 py-1 text-[12.5px] font-semibold transition', value === f.id ? 'border-brand-accent bg-brand-primary/25 text-ink' : 'border-line bg-obsidian-raised text-ink-muted hover:text-ink')}>
          {f.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ chart

const W = 760;
const H = 230;
const PAD = { l: 58, r: 16, t: 12, b: 28 };

export interface Series {
  name: string;
  values: (number | null)[];
  /** Solid = the player, dashed = what it is compared with. */
  dashed?: boolean;
}
interface ChartProps {
  title: string;
  x: number[];
  xLabel: (x: number) => string;
  format: (v: number) => string;
  series: Series[];
  /** Around zero: green above, red below (one series). */
  signed?: boolean;
  /** Marks every value: for separate matches instead of a course over time. */
  dots?: boolean;
  onPick?: (index: number) => void;
}
const ME = '#A28CFF';
const OTHER = '#94A3B8';

/** One axis, at most two lines, a value readout under the pointer and a table for screen readers. */
export function LineChart({ title, x, xLabel, format, series, signed, dots, onPick }: ChartProps) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  if (all.length < 2 || x.length < 2) return null;
  const top = Math.max(...all);
  const low = Math.min(...all);
  const bound = Math.max(1, Math.abs(top), Math.abs(low)) * 1.08;
  const span = Math.max(top - low, Math.abs(top) * 0.1, 0.1);
  const [min, max] = signed ? [-bound, bound] : dots ? [low >= 0 ? Math.max(0, low - span * 0.3) : low - span * 0.3, top + span * 0.3] : [Math.min(0, low), Math.max(1, top) * 1.05];
  const [x0, x1] = [x[0]!, x[x.length - 1]!];
  const px = (v: number) => PAD.l + ((W - PAD.l - PAD.r) * (v - x0)) / Math.max(1e-9, x1 - x0);
  const py = (v: number) => PAD.t + ((H - PAD.t - PAD.b) * (max - v)) / (max - min);
  const path = (vs: (number | null)[]) => {
    let pen = false;
    return vs.map((v, i) => {
      if (v === null) { pen = false; return ''; }
      const c = `${pen ? 'L' : 'M'}${px(x[i]!).toFixed(1)},${py(v).toFixed(1)}`;
      pen = true;
      return c;
    }).join(' ');
  };
  const raw = (max - min) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * pow).find((f) => f >= raw)!;
  const ticks: number[] = [];
  for (let k = Math.ceil(min / step); k * step <= max + 1e-9; k++) ticks.push(k * step);
  const every = Math.max(1, Math.ceil(x.length / 9));
  const move = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    x.forEach((v, i) => { if (Math.abs(px(v) - at) < Math.abs(px(x[best]!) - at)) best = i; });
    setHover(best);
  };
  const line = path(series[0]!.values);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className={cx('w-full', onPick && 'cursor-pointer')} role="img" aria-label={title} onMouseMove={move} onMouseLeave={() => setHover(null)} onClick={() => hover !== null && onPick?.(hover)}>
        {signed && (
          <defs>
            <clipPath id={`${id}a`}><rect x={0} y={0} width={W} height={py(0)} /></clipPath>
            <clipPath id={`${id}b`}><rect x={0} y={py(0)} width={W} height={H - py(0)} /></clipPath>
          </defs>
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={py(t)} y2={py(t)} stroke={signed && Math.abs(t) < 1e-6 ? 'rgba(148,163,184,0.45)' : 'rgba(148,163,184,0.14)'} />
            <text x={PAD.l - 8} y={py(t) + 4} textAnchor="end" fontSize="11" fill="#B7B4D0">{format(t)}</text>
          </g>
        ))}
        {x.map((v, i) => i % every === 0 && <text key={i} x={px(v)} y={H - 8} textAnchor="middle" fontSize="11" fill="#B7B4D0">{xLabel(v)}</text>)}
        {signed ? (
          <>
            <path d={line} fill="none" stroke="#10B981" strokeWidth="2" strokeLinejoin="round" clipPath={`url(#${id}a)`} />
            <path d={line} fill="none" stroke="#EF4444" strokeWidth="2" strokeLinejoin="round" clipPath={`url(#${id}b)`} />
          </>
        ) : [...series].reverse().map((s) => (
          <path key={s.name} d={path(s.values)} fill="none" stroke={s.dashed ? OTHER : ME} strokeWidth="2" strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" />
        ))}
        {dots && series[0]!.values.map((v, i) => v !== null && <circle key={i} cx={px(x[i]!)} cy={py(v)} r="4.5" fill={ME} stroke="#16152A" strokeWidth="2" />)}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={px(x[hover]!)} x2={px(x[hover]!)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(248,250,252,0.35)" />
            {series.map((s) => s.values[hover] != null && <circle key={s.name} cx={px(x[hover]!)} cy={py(s.values[hover]!)} r="5" fill={signed ? (s.values[hover]! >= 0 ? '#10B981' : '#EF4444') : s.dashed ? OTHER : ME} stroke="#16152A" strokeWidth="2" />)}
          </g>
        )}
      </svg>
      <figcaption className="mt-1 flex min-h-5 flex-wrap items-center gap-x-4 text-[12px] text-ink-muted">
        {!signed && series.length > 1 && series.map((s) => (
          <span key={s.name} className="flex items-center gap-1.5">
            <span className={cx('w-4 border-t-2', s.dashed ? 'border-dashed border-slate-400' : 'border-brand-accent')} /> {s.name}
          </span>
        ))}
        {signed && <span>{series[0]!.name}</span>}
        {hover !== null && (
          <span className="num ml-auto text-ink-body">
            {xLabel(x[hover]!)}: {series.map((s) => `${series.length > 1 ? `${s.name} ` : ''}${s.values[hover] == null ? '–' : format(s.values[hover]!)}`).join(' · ')}
          </span>
        )}
      </figcaption>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>{x.map((v, i) => <tr key={i}><th>{xLabel(v)}</th>{series.map((s) => <td key={s.name}>{s.values[i] == null ? '–' : format(s.values[i]!)}</td>)}</tr>)}</tbody>
      </table>
    </figure>
  );
}
