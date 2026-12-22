import { useMemo, useState } from 'react';
import { activeTraits, isSimulated, loadoutProblems, move, patchUnit, place, remove, text, unitAt, type Board, type Hex, type TftSet, type UnitData } from '../../../intelligence/tft';
import { cx } from '../../../lib/cx';
import { useText } from '../../lolcoach/shared';
import { button, input, Toggle } from '../../theory/parts';
import { costColor, HexGrid, ItemSlots, Pic, useIcons } from './ui';

/** Champions to click or drag onto a board. */
export function Palette({ set, held, onHold, simulated }: { set: TftSet; held: string | null; onHold: (id: string | null) => void; simulated?: boolean }) {
  const tx = useText(), icons = useIcons(set);
  const [q, setQ] = useState(''), [only, setOnly] = useState(!!simulated);
  const list = useMemo(() => {
    const k = q.trim().toLowerCase(), fits = (u: UnitData) => u.name.toLowerCase().includes(k) || u.traits.some((t) => set.trait(t)?.name.toLowerCase().includes(k));
    return set.data.units.filter((u) => fits(u) && (!only || isSimulated(u.id))).sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
  }, [set, q, only]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3"><input className={cx(input, 'w-56')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx(text('Champion or trait', 'Šampion ili trait'))} aria-label={tx(text('Champion or trait', 'Šampion ili trait'))} />{simulated && <Toggle on={only} onChange={setOnly} label={text('Only champions that can fight', 'Samo šampioni koji se mogu boriti')} />}
        <p className="text-[12.5px] text-ink-muted">{tx(held ? text('Click a hex to place it.', 'Klikni hex da ga postaviš.') : text('Click a champion, then a hex. Or drag it.', 'Klikni šampiona, pa hex. Ili ga prevuci.'))}</p></div>
      <div className="flex max-h-[132px] flex-wrap gap-1.5 overflow-y-auto pr-1">
        {list.map((u) => <button key={u.id} type="button" draggable aria-pressed={held === u.id} title={`${u.name} · ${u.traits.map((t) => set.trait(t)?.name).filter(Boolean).join(', ')}`} aria-label={u.name} onClick={() => onHold(held === u.id ? null : u.id)} onDragStart={(e) => { e.dataTransfer.setData('text/plain', `unit:${u.id}`); }}
          className={cx('rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent', held === u.id && 'outline outline-2 outline-white')}><Pic src={icons.unit(u.id)} name={u.name} size={38} ring={costColor(u.cost)} /></button>)}
        {!list.length && <p className="text-[13px] text-ink-muted">{tx(text('Nothing found.', 'Nema rezultata.'))}</p>}
      </div>
    </div>
  );
}

/** One editable board: click, drag, stars, items, traits. */
export function BoardEditor({ set, board, onChange, held, onPlaced, label, size, marked, flip, simulated }: { set: TftSet; board: Board; onChange: (b: Board) => void; held: string | null; onPlaced: () => void; label: string; size?: number; marked?: string[]; flip?: boolean; simulated?: boolean }) {
  const tx = useText();
  const [sel, setSel] = useState<string | null>(null);
  const u = board.units.find((x) => x.key === sel) ?? null, d = u && set.unit(u.unitId);
  const hex = (h: Hex) => {
    if (held) { onChange(place(board, held, h)); onPlaced(); setSel(null); return; }
    const at = unitAt(board, h);
    if (u && at?.key !== u.key) { onChange(move(board, u.key, h)); setSel(null); } else setSel(at && at.key !== sel ? at.key : null);
  };
  const drop = (h: Hex, data: string) => {
    if (data.startsWith('unit:') && set.unit(data.slice(5))) onChange(place(board, data.slice(5), h));
    else if (data.startsWith('key:') && board.units.some((x) => x.key === data.slice(4))) onChange(move(board, data.slice(4), h));
    onPlaced();
  };
  const traits = activeTraits(set, board.units);
  return (
    <div className="flex flex-col gap-2.5">
      <HexGrid set={set} board={board} label={label} size={size} selected={sel} marked={marked} flip={flip} onHex={hex} onDrop={drop} />
      {u && d ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-obsidian-raised px-3 py-2">
          <strong className="text-[13.5px] text-ink">{d.name}</strong>
          <select aria-label={tx(text('Stars', 'Zvjezdice'))} className={input} value={u.stars} onChange={(e) => onChange(patchUnit(board, u.key, { stars: Number(e.target.value) }))}>{[1, 2, 3].map((s) => <option key={s} value={s}>{'★'.repeat(s)}</option>)}</select>
          <ItemSlots set={set} items={u.items} simulatedOnly={simulated} onChange={(items) => onChange(patchUnit(board, u.key, { items }))} />
          <button type="button" className={button} onClick={() => { onChange(remove(board, u.key)); setSel(null); }}>{tx(text('Remove', 'Ukloni'))}</button>
          {loadoutProblems(set, d, u.items).map((p, n) => <p key={n} role="alert" className="w-full text-[12.5px] text-status-danger-text">{set.item(p.item)?.name}: {tx(p.reason)}</p>)}
        </div>
      ) : <p className="text-[12.5px] text-ink-muted">{tx(text('Click a champion on the board for stars and items, then another hex to move it.', 'Klikni šampiona na tabli za zvjezdice i iteme, pa drugi hex da ga pomjeriš.'))}</p>}
      <TraitList set={set} traits={traits} />
    </div>
  );
}
export function TraitList({ set, traits }: { set: TftSet; traits: ReturnType<typeof activeTraits> }) {
  const tx = useText();
  if (!traits.length) return null;
  return <ul className="flex flex-wrap gap-1.5" aria-label={tx(text('Traits', 'Traitovi'))}>{traits.map((t) => <li key={t.id} className={cx('num rounded-full border px-2.5 py-0.5 text-[12px] font-semibold', t.level ? 'border-brand-accent bg-brand-primary/25 text-ink' : 'border-line text-ink-muted')}>{set.trait(t.id)?.name ?? t.id} {t.count}{t.next ? `/${t.next}` : ''}</li>)}</ul>;
}
