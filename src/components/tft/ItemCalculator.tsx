import { useEffect, useState } from 'react';
import { COMPS } from '../../data/tftComps';
import { COMPONENTS, craft, type Component } from '../../data/tftItems';
import { cx } from '../../lib/cx';
import { consumeSearchNav, useSearchNav } from '../../state/searchNav';
import { ComponentChip, ItemChip } from './tftUi';

/** Item Calculator: pick two components to see the result, or browse the full recipe matrix. */
export default function ItemCalculator() {
  const [a, setA] = useState<Component | null>('BF');
  const [b, setB] = useState<Component | null>('GLOVES');
  // Title bar search picked a completed item: show its recipe.
  const search = useSearchNav();
  useEffect(() => {
    if (search.target?.kind !== 'tft-item') return;
    setA(search.target.components[0]);
    setB(search.target.components[1]);
    consumeSearchNav('tft-item');
  }, [search.token]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = a && b ? craft(a, b) : undefined;
  const wantedBy = result ? COMPS.filter((c) => c.units.some((u) => u.items.includes(result.id))) : [];

  const pick = (slot: 'a' | 'b', id: Component) => (slot === 'a' ? setA(id) : setB(id));

  return (
    <div className="grid grid-cols-[1fr_1.4fr] gap-5">
      <div className="rounded-xl border border-line bg-obsidian-card p-4">
        <h2 className="mb-3 font-display text-[15px] font-bold">Combine two components</h2>
        {(['a', 'b'] as const).map((slot) => (
          <div key={slot} className="mb-3 flex flex-wrap gap-1.5">
            {COMPONENTS.map((c) => {
              const on = (slot === 'a' ? a : b) === c.id;
              return (
                <button
                  key={c.id} type="button" aria-pressed={on} onClick={() => pick(slot, c.id)} title={c.name}
                  className={cx('rounded-lg border p-1 transition', on ? 'border-brand-active shadow-glow-accent' : 'border-line hover:border-line-strong')}
                >
                  <ComponentChip id={c.id} size={30} />
                </button>
              );
            })}
          </div>
        ))}
        <div className="mt-4 rounded-lg bg-obsidian-raised p-3">
          {result ? (
            <>
              <div className="flex items-center gap-2"><ItemChip id={result.id} /><p className="text-[15px] font-bold text-ink">{result.name}</p></div>
              <p className="mt-2 text-[12px] text-ink-muted">
                {wantedBy.length ? `Best-in-slot in: ${wantedBy.map((c) => c.name).join(', ')}` : 'Not a BiS item in any tracked comp.'}
              </p>
            </>
          ) : (
            <p className="text-[12px] text-ink-muted">Pick two components.</p>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-obsidian-card p-4">
        <h2 className="mb-3 font-display text-[15px] font-bold">Recipe matrix</h2>
        <table className="w-full border-separate border-spacing-1 text-[10px]">
          <thead>
            <tr><th />{COMPONENTS.map((c) => <th key={c.id}><ComponentChip id={c.id} size={20} /></th>)}</tr>
          </thead>
          <tbody>
            {COMPONENTS.map((row, ri) => (
              <tr key={row.id}>
                <th><ComponentChip id={row.id} size={20} /></th>
                {COMPONENTS.map((col, ci) => {
                  const item = ci >= ri ? craft(row.id, col.id) : undefined;
                  return (
                    <td key={col.id} className={cx('rounded-md px-1 py-1 text-center leading-tight', item ? 'cursor-pointer bg-obsidian-raised text-ink-body hover:bg-brand-primary/20' : '')}
                        onClick={() => { if (item) { setA(row.id); setB(col.id); } }}>
                      {item?.name}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
