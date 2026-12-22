import { Play } from 'lucide-react';
import { COMPS } from '../../data/tftComps';
import { useTftAdvice } from '../../hooks/useTftAdvice';
import { cx } from '../../lib/cx';
import { useLcu } from '../../context/LcuContext';
import { patchTft, type TftState } from '../../overlay/tftState';
import EconomyCard from './EconomyCard';
import PivotCopilot from './PivotCopilot';
import { PLAYING } from './lab/TftLab';

const ALL_UNITS = [...new Set(COMPS.flatMap((c) => c.units.map((u) => u.name)))].sort();

const Num = ({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) => (
  <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-ink-muted">
    {label}
    <input
      type="number" min={min} max={max} value={value}
      onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))}
      className="num h-8 w-full rounded-md border border-line bg-obsidian px-2 text-[14px] normal-case text-ink"
    />
  </label>
);

interface Props {
  state: TftState;
  previewing: boolean;
  onPreview: () => void;
}

/** Right column: advice for a hand-typed example, only between matches. */
export default function SimulatorPanel({ state, previewing, onPreview }: Props) {
  const advice = useTftAdvice(state);
  const lcu = useLcu();
  const toggleUnit = (u: string) =>
    patchTft({ ownedUnits: state.ownedUnits.includes(u) ? state.ownedUnits.filter((x) => x !== u) : [...state.ownedUnits, u] });

  if (PLAYING.has(lcu.gameflow)) {
    return <aside className="rounded-xl border border-line bg-obsidian-card p-4 text-[13px] leading-snug text-ink-muted">This simulator is closed during a match. Riot does not allow advice from a running TFT game.</aside>;
  }
  return (
    <aside className="flex flex-col gap-4">
      <div className="rounded-xl border border-line bg-obsidian-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-[15px] font-bold">Overlay preview &amp; simulator</h2>
          <span className="pill border border-line bg-obsidian-raised text-ink-muted">Manual input</span>
        </div>

        <div className="flex flex-col gap-3">
          <div className="glass-hud rounded-xl p-3"><PivotCopilot advice={advice} state={state} boardSize={30} /></div>
          <div className="glass-hud rounded-xl p-3"><EconomyCard advice={advice} state={state} /></div>
        </div>

        <button
          type="button"
          onClick={onPreview}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 py-2.5 text-[14px] font-semibold text-white transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
        >
          <Play size={14} /> {previewing ? 'Stop TFT Overlay Preview' : 'Preview TFT Overlay HUD'}
        </button>
        <p className="mt-2 text-[12px] leading-snug text-ink-muted">
          The advice above is for the example you type below, before or after a match. The overlay shows only the comp you track and a fixed table.
        </p>
      </div>

      <div className="rounded-xl border border-line bg-obsidian-card p-4">
        <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-ink-muted">Game state</h3>
        <div className="grid grid-cols-5 gap-2">
          <Num label="Stage" value={state.stage} min={1} max={9} onChange={(stage) => patchTft({ stage })} />
          <Num label="Round" value={state.round} min={1} max={7} onChange={(round) => patchTft({ round })} />
          <Num label="Gold" value={state.gold} min={0} max={200} onChange={(gold) => patchTft({ gold })} />
          <Num label="HP" value={state.hp} min={1} max={100} onChange={(hp) => patchTft({ hp })} />
          <Num label="Level" value={state.level} min={1} max={10} onChange={(level) => patchTft({ level })} />
        </div>

        <h3 className="mb-2 mt-4 text-[13px] font-semibold uppercase tracking-wide text-ink-muted">Units on board / bench</h3>
        <div className="flex flex-wrap gap-1.5">
          {ALL_UNITS.map((u) => {
            const on = state.ownedUnits.includes(u);
            return (
              <button
                key={u} type="button" aria-pressed={on} onClick={() => toggleUnit(u)}
                className={cx('rounded-md border px-2 py-1 text-[12px] font-semibold transition', on ? 'border-brand-active bg-brand-primary/20 text-brand-soft' : 'border-line text-ink-muted hover:text-ink')}
              >
                {u}
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[12px] text-ink-muted">Components come from the "What can I build?" bar.</p>
      </div>
    </aside>
  );
}
