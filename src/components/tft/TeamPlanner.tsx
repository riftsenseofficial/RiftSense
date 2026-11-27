import { COMPS, compById } from '../../data/tftComps';
import { patchTft, type TftState } from '../../overlay/tftState';
import HexBoard from './HexBoard';
import { ItemChip, UnitTile } from './tftUi';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Team Planner: full-size hex board for one comp, with what you still need. */
export default function TeamPlanner({ state, focusId }: { state: TftState; focusId: string }) {
  const comp = compById(focusId) ?? COMPS[0];
  const owned = new Set(state.ownedUnits.map(norm));
  const missing = comp.units.filter((u) => !owned.has(norm(u.id)));

  return (
    <div className="grid grid-cols-[auto_1fr] gap-6 rounded-xl border border-line bg-obsidian-card p-5">
      <div>
        <select
          aria-label="Comp to plan"
          value={comp.id}
          onChange={(e) => patchTft({ trackedCompId: e.target.value })}
          className="mb-4 h-9 rounded-md border border-line bg-obsidian px-2 text-[13px] text-ink"
        >
          {COMPS.map((c) => <option key={c.id} value={c.id}>{c.tier} · {c.name}</option>)}
        </select>
        <div className="block"><HexBoard units={comp.units} owned={owned} size={58} /></div>
      </div>

      <div className="flex flex-col gap-4">
        <div>
          <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-ink-muted">Lineup (target level {comp.level})</h3>
          <ul className="flex flex-col gap-1.5">
            {comp.units.map((u) => (
              <li key={u.id} className="flex items-center gap-3 rounded-lg bg-obsidian-raised px-3 py-1.5">
                <UnitTile name={u.name} cost={u.cost} starLevel={u.stars} size={32} owned={owned.has(norm(u.id))} />
                <span className="w-24 text-[13px] font-semibold text-ink">{u.name}{u.carry && <span className="ml-1 text-[10px] text-brand-soft">carry</span>}</span>
                <span className="flex gap-1">{u.items.map((i, k) => <ItemChip key={`${i}-${k}`} id={i} />)}</span>
                <span className="num ml-auto text-[11px] text-ink-muted">row {u.row + 1} · col {u.col + 1}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[12px] text-ink-muted">
          {missing.length ? <>Still need: <span className="font-semibold text-ink-body">{missing.map((u) => u.name).join(', ')}</span></> : 'You have every unit.'}
        </p>
        <ul className="list-inside list-disc text-[12px] text-ink-muted">{comp.tips.map((t) => <li key={t}>{t}</li>)}</ul>
      </div>
    </div>
  );
}
