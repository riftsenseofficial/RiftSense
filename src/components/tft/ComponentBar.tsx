import { Minus } from 'lucide-react';
import { COMPONENTS, type Component } from '../../data/tftItems';
import { cx } from '../../lib/cx';
import { ComponentChip } from './tftUi';

interface Props {
  selected: Component[];
  onChange: (next: Component[]) => void;
  rank: string;
  onRank: (r: string) => void;
  playstyle: string;
  onPlaystyle: (p: string) => void;
  playstyles: string[];
}

export const RANKS = ['All ranks', 'Emerald+', 'Diamond+', 'Master+'];

/** "What can I build?": click a component to add it (max 10); the comps below re-rank instantly. */
export default function ComponentBar({ selected, onChange, rank, onRank, playstyle, onPlaystyle, playstyles }: Props) {
  const count = (id: Component) => selected.filter((c) => c === id).length;
  const add = (id: Component) => selected.length < 10 && onChange([...selected, id]);
  const remove = (id: Component) => {
    const i = selected.lastIndexOf(id);
    if (i >= 0) onChange(selected.filter((_, j) => j !== i));
  };
  const sel = 'h-8 rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink';

  return (
    <div className="rounded-xl border border-line bg-obsidian-card p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-[15px] font-bold">What can I build?</h2>
        <span className="text-[12px] text-ink-muted">Click your item components. Comps are ranked by BiS items you can craft.</span>
        <div className="ml-auto flex items-center gap-2">
          <select aria-label="Rank" className={sel} value={rank} onChange={(e) => onRank(e.target.value)} title="Sample data is not split by rank yet">
            {RANKS.map((r) => <option key={r}>{r}</option>)}
          </select>
          <select aria-label="Playstyle" className={sel} value={playstyle} onChange={(e) => onPlaystyle(e.target.value)}>
            {['All playstyles', ...playstyles].map((p) => <option key={p}>{p}</option>)}
          </select>
          {selected.length > 0 && (
            <button type="button" onClick={() => onChange([])} className="text-[12px] font-semibold text-ink-muted hover:text-ink">Clear</button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-8 gap-2">
        {COMPONENTS.map((c) => {
          const n = count(c.id);
          return (
            <div key={c.id} className="relative">
              <button
                type="button"
                onClick={() => add(c.id)}
                title={`${c.name} · ${c.stat}`}
                className={cx(
                  'flex w-full flex-col items-center gap-1 rounded-lg border bg-obsidian-raised py-2 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
                  n ? 'border-brand-active shadow-glow-accent' : 'border-line hover:border-line-strong',
                )}
              >
                <ComponentChip id={c.id} size={34} />
                <span className="text-[10px] leading-none text-ink-muted">{c.stat}</span>
              </button>
              {n > 0 && (
                <>
                  <span className="num absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-primary px-1 text-[10px] font-bold text-obsidian">{n}</span>
                  <button type="button" aria-label={`Remove one ${c.name}`} onClick={() => remove(c.id)} className="absolute -left-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-obsidian-slate text-ink-muted hover:text-ink">
                    <Minus size={10} />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
