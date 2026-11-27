import { useState, type MouseEvent } from 'react';
import type { CurvePoint, MatchAnalysis } from '../../engine/postMatchEngine';
import { cx } from '../../lib/cx';

type Metric = 'gold' | 'cs';
interface Props {
  analysis: MatchAnalysis;
  selectedTpId: string | null;
  onSelectTp: (id: string) => void;
}

const W = 760;
const H = 250;
const PAD = { l: 52, r: 16, t: 14, b: 28 };

/** Gold / CS-per-minute advantage chart: your curve (area) against the rank average (dashed). */
export default function AdvantageChart({ analysis, selectedTpId, onSelectTp }: Props) {
  const [metric, setMetric] = useState<Metric>('gold');
  const [hover, setHover] = useState<number | null>(null);

  const data: CurvePoint[] = metric === 'gold' ? analysis.goldCurve : analysis.csCurve;
  const maxMin = Math.max(1, data[data.length - 1]?.minute ?? 1);
  const maxVal = Math.max(1, ...data.flatMap((d) => [d.you, d.avg])) * 1.08;

  const x = (min: number) => PAD.l + ((W - PAD.l - PAD.r) * min) / maxMin;
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / maxVal);
  const line = (key: 'you' | 'avg') => data.map((d, i) => `${i ? 'L' : 'M'}${x(d.minute).toFixed(1)},${y(d[key]).toFixed(1)}`).join(' ');
  const area = `${line('you')} L${x(maxMin).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;

  const fmt = (v: number) => (metric === 'gold' ? `${(v / 1000).toFixed(1)}k` : v.toFixed(1));
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * (maxVal / 1.08));
  const xTicks = Array.from({ length: Math.floor(maxMin / 5) + 1 }, (_, i) => i * 5);
  const h = hover !== null ? data[hover] : null;

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const min = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * maxMin);
    setHover(Math.min(data.length - 1, Math.max(0, min)));
  };

  return (
    <section className="panel px-5 py-4" aria-label="Advantage chart">
      <div className="mb-3 flex items-center gap-3">
        <h2 className="font-display text-[15px] font-bold">{metric === 'gold' ? 'Gold' : 'CS / min'} vs {analysis.baselineTier} average</h2>
        <div className="ml-auto flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="Metric">
          {(['gold', 'cs'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}
              className={cx('rounded-md px-3 py-1 text-[12px] font-semibold transition', metric === m ? 'bg-brand-primary text-white' : 'text-ink-muted hover:text-ink')}>
              {m === 'gold' ? 'Gold' : 'CS'}
            </button>
          ))}
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img"
           aria-label={`${metric === 'gold' ? 'Cumulative gold' : 'CS per minute'} compared with the rank average`}>
        <defs>
          <linearGradient id="youFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {yTicks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="rgba(148,163,184,0.14)" />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#94A3B8">{fmt(t)}</text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize="10" fill="#94A3B8">{t}m</text>
        ))}

        <path d={area} fill="url(#youFill)" />
        <path d={line('avg')} fill="none" stroke="#94A3B8" strokeWidth="1.6" strokeDasharray="5 4" />
        <path d={line('you')} fill="none" stroke="#38BDF8" strokeWidth="2.4" strokeLinejoin="round" />

        {analysis.turningPoints.map((p, i) => {
          const min = Math.min(maxMin, p.tMs / 60000);
          const on = p.id === selectedTpId;
          const color = p.delta >= 0 ? '#10B981' : '#EF4444';
          return (
            <g key={p.id} onClick={() => onSelectTp(p.id)} className="cursor-pointer" role="button" aria-label={`Turning point ${i + 1} at ${p.clock}`}>
              <line x1={x(min)} x2={x(min)} y1={PAD.t} y2={H - PAD.b} stroke={color} strokeWidth={on ? 2 : 1} strokeDasharray={on ? undefined : '3 3'} opacity={on ? 1 : 0.55} />
              <circle cx={x(min)} cy={PAD.t + 8} r={on ? 11 : 8} fill={color} opacity={on ? 1 : 0.85} style={on ? { filter: `drop-shadow(0 0 6px ${color})` } : undefined} />
              <text x={x(min)} y={PAD.t + 12} textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">{i + 1}</text>
            </g>
          );
        })}

        {h && (
          <g pointerEvents="none">
            <line x1={x(h.minute)} x2={x(h.minute)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(248,250,252,0.35)" />
            <circle cx={x(h.minute)} cy={y(h.you)} r="4" fill="#38BDF8" />
            <circle cx={x(h.minute)} cy={y(h.avg)} r="4" fill="#94A3B8" />
          </g>
        )}
      </svg>

      <div className="mt-1 flex h-5 items-center gap-4 text-[11px] text-ink-muted">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-brand-accent" /> You</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 border-t border-dashed border-ink-muted" /> {analysis.baselineTier} average (approx.)</span>
        {h && <span className="num ml-auto text-ink-body">{h.minute}:00 · you {fmt(h.you)} · avg {fmt(h.avg)}</span>}
      </div>

      <p className="mt-3 rounded-lg bg-obsidian-raised px-3 py-2 text-[12.5px] leading-snug text-ink-body">
        {metric === 'gold' ? analysis.goldSummary : analysis.csSummary}
      </p>
    </section>
  );
}
