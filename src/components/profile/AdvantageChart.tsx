import { useState, type MouseEvent } from 'react';
import type { CurvePoint, GoldDiffPoint, MatchAnalysis, TurningPoint } from '../../engine/postMatchEngine';
import { cx } from '../../lib/cx';

type Metric = 'diff' | 'gold' | 'cs';
interface Props {
  analysis: MatchAnalysis;
  selectedTpId: string | null;
  onSelectTp: (id: string) => void;
}

const W = 760;
const H = 250;
const PAD = { l: 52, r: 16, t: 14, b: 28 };

const LABEL: Record<Metric, string> = { diff: 'Gold Diff', gold: 'Gold', cs: 'CS' };

/**
 * Advantage chart. "Gold Diff" (v2.1.1, needs the Match-V5 timeline): your team's gold lead per
 * minute, green above zero and red below, with the turning points on it. "Gold" / "CS": your
 * curve (area) against the rank average (dashed).
 */
export default function AdvantageChart({ analysis, selectedTpId, onSelectTp }: Props) {
  const hasDiff = analysis.goldDiffCurve.length > 1;
  // null = automatic: Gold Diff as soon as the timeline is there, Gold before that.
  const [picked, setPicked] = useState<Metric | null>(null);
  const metric: Metric = picked === 'diff' && !hasDiff ? 'gold' : picked ?? (hasDiff ? 'diff' : 'gold');
  const metrics: Metric[] = hasDiff ? ['diff', 'gold', 'cs'] : ['gold', 'cs'];
  const [hover, setHover] = useState<number | null>(null);

  const data: CurvePoint[] = metric === 'cs' ? analysis.csCurve : analysis.goldCurve;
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
        {metric === 'diff' ? (
          <h2 className="font-display text-[15px] font-bold">Team gold difference per minute</h2>
        ) : (
          <h2 className="font-display text-[15px] font-bold">{metric === 'gold' ? 'Gold' : 'CS / min'} vs {analysis.baselineTier} average</h2>
        )}
        <div className="ml-auto flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="Metric">
          {metrics.map((m) => (
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => { setPicked(m); setHover(null); }}
              className={cx('rounded-md px-3 py-1 text-[12px] font-semibold transition', metric === m ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink')}>
              {LABEL[m]}
            </button>
          ))}
        </div>
      </div>

      {metric === 'diff' ? (
        <GoldDiffView data={analysis.goldDiffCurve} points={analysis.turningPoints} selectedTpId={selectedTpId} onSelectTp={onSelectTp}
                      summary={analysis.goldDiffSummary} />
      ) : (
      <>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img"
           aria-label={`${metric === 'gold' ? 'Cumulative gold' : 'CS per minute'} compared with the rank average`}>
        <defs>
          <linearGradient id="youFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34D399" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#34D399" stopOpacity="0.02" />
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
        <path d={line('you')} fill="none" stroke="#34D399" strokeWidth="2.4" strokeLinejoin="round" />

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
            <circle cx={x(h.minute)} cy={y(h.you)} r="4" fill="#34D399" />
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
      </>
      )}
    </section>
  );
}

const fmtLead = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${(Math.abs(v) / 1000).toFixed(1)}k`;

/** Team gold lead per minute around a zero line, with the turning points (same marks as above). */
function GoldDiffView({ data, points, selectedTpId, onSelectTp, summary }: {
  data: GoldDiffPoint[];
  points: TurningPoint[];
  selectedTpId: string | null;
  onSelectTp: (id: string) => void;
  summary: string[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const maxMin = Math.max(1, data[data.length - 1]?.minute ?? 1);
  const maxAbs = Math.max(1000, ...data.map((d) => Math.abs(d.diff))) * 1.1;
  const x = (min: number) => PAD.l + ((W - PAD.l - PAD.r) * min) / maxMin;
  const y = (v: number) => PAD.t + ((H - PAD.t - PAD.b) * (maxAbs - v)) / (2 * maxAbs);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(d.minute).toFixed(1)},${y(d.diff).toFixed(1)}`).join(' ');
  const area = `${line} L${x(maxMin).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
  const step = maxAbs / 1.1 / 2;
  const yTicks = [-2, -1, 0, 1, 2].map((k) => k * step);
  const xTicks = Array.from({ length: Math.floor(maxMin / 5) + 1 }, (_, i) => i * 5);
  const h = hover !== null ? data[hover] : null;

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const min = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * maxMin);
    setHover(Math.min(data.length - 1, Math.max(0, min)));
  };

  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img"
           aria-label="Team gold difference per minute">
        <defs>
          <clipPath id="gdAbove"><rect x={0} y={0} width={W} height={y(0)} /></clipPath>
          <clipPath id="gdBelow"><rect x={0} y={y(0)} width={W} height={H - y(0)} /></clipPath>
        </defs>

        {yTicks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'rgba(148,163,184,0.45)' : 'rgba(148,163,184,0.14)'} />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#94A3B8">{fmtLead(t)}</text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize="10" fill="#94A3B8">{t}m</text>
        ))}

        <path d={area} fill="#10B981" opacity="0.25" clipPath="url(#gdAbove)" />
        <path d={area} fill="#EF4444" opacity="0.25" clipPath="url(#gdBelow)" />
        <path d={line} fill="none" stroke="#10B981" strokeWidth="2.4" strokeLinejoin="round" clipPath="url(#gdAbove)" />
        <path d={line} fill="none" stroke="#EF4444" strokeWidth="2.4" strokeLinejoin="round" clipPath="url(#gdBelow)" />

        {points.map((p, i) => {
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
            <circle cx={x(h.minute)} cy={y(h.diff)} r="4" fill={h.diff >= 0 ? '#10B981' : '#EF4444'} />
          </g>
        )}
      </svg>

      <div className="mt-1 flex h-5 items-center gap-4 text-[11px] text-ink-muted">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-status-success" /> Your team ahead</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-status-danger" /> Enemy team ahead</span>
        {h && <span className="num ml-auto text-ink-body">{h.minute}:00 · {fmtLead(h.diff)} gold</span>}
      </div>

      {summary.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-x-1 rounded-lg bg-obsidian-raised px-3 py-2 text-[12.5px] leading-snug text-ink-body">
          {summary.map((line) => <span key={line}>{line}</span>)}
        </p>
      )}
    </>
  );
}
