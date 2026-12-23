import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getTftState, initTftDragon, subscribeTft, tftChampionIconUrl, tftItemIconUrl } from '../../../services/ddragon';
import { effectOf, isSimulated, loadSet, rulesOf, text, TftStore, unitAt, type Board, type Hex, type Interval, type SetRules, type Text, type TftFile, type TftSet } from '../../../intelligence/tft';
import { useGameData } from '../../../intelligence/app/useGameData';
import { appStorage } from '../../../intelligence/app/storage';
import { cx } from '../../../lib/cx';
import { useText } from '../../lolcoach/shared';
import { Picker, type PickRow } from '../../theory/parts';

export const COST = ['#9CA3AF', '#22C55E', '#3B82F6', '#A855F7', '#F59E0B', '#F59E0B', '#EF6FB0'];
export const costColor = (cost: number): string => COST[cost - 1] ?? COST[0]!;
export const pct = (x: number, digits = 1): string => `${(x * 100).toFixed(digits)}%`;
export const range = (i: Interval, f: (x: number) => string = (x) => pct(x)): string => `${f(i.low)} – ${f(i.high)}`;

export interface Lab { set: TftSet; rules: SetRules }
/** `patch`: for a match, the definitions of its own patch when the app has them. */
export function useLab(n: number, patch?: string | null): { lab: Lab | null; failed: boolean } {
  const [lab, setLab] = useState<Lab | null>(null);
  const [failed, setFailed] = useState(false), data = useGameData();
  useEffect(() => {
    let live = true;
    setFailed(false);
    loadSet(n, patch).then((set) => { const rules = rulesOf(n); if (live) { if (rules) setLab({ set, rules }); else setFailed(true); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [n, patch, data]);
  return { lab: lab?.set.set === n ? lab : null, failed };
}

const store = new TftStore(appStorage);
const listeners = new Set<(f: TftFile) => void>();
export interface Saved { file: TftFile | null; error: Text | null; run: (f: (s: TftStore) => Promise<TftFile>) => Promise<boolean> }
/** The user's own boards, compositions and logs. A failed save is always said. */
export function useSaved(): Saved {
  const [file, setFile] = useState<TftFile | null>(null);
  const [error, setError] = useState<Text | null>(null);
  useEffect(() => {
    listeners.add(setFile);
    store.read().then(setFile, () => setError(text('Your saved TFT data could not be read. Nothing was changed.', 'Sačuvani TFT podaci se ne mogu pročitati. Ništa nije promijenjeno.')));
    return () => void listeners.delete(setFile);
  }, []);
  const run = useCallback(async (f: (s: TftStore) => Promise<TftFile>) => {
    try { const next = await f(store); listeners.forEach((l) => l(next)); setError(null); return true; }
    catch (e) {
      setError(e instanceof Error && e.message === 'full' ? text('The list is full. Delete something first.', 'Lista je puna. Prvo nešto obriši.') : text('Could not save. Nothing was changed.', 'Čuvanje nije uspjelo. Ništa nije promijenjeno.'));
      return false;
    }
  }, []);
  return { file, error, run };
}

// ------------------------------------------------------------------ pictures

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Official portraits by name. An older set brings its own file names; without a picture the name is written. */
export function useIcons(set: TftSet): { unit: (id: string) => string | undefined; item: (id: string) => string | undefined } {
  const state = useSyncExternalStore(subscribeTft, getTftState, getTftState);
  useEffect(() => { void initTftDragon(); }, []);
  return useMemo(() => {
    const d = state.data, old = set.data.icons;
    const units = new Map(Object.values(d?.units ?? {}).map((u) => [norm(u.name), u.icon])), items = new Map(Object.values(d?.items ?? {}).map((u) => [norm(u.name), u.icon]));
    return {
      unit: (id) => { if (old) return old.units[id] && tftChampionIconUrl(old.version, old.units[id]!); const f = units.get(norm(set.unit(id)?.name ?? '')); return f && d ? tftChampionIconUrl(d.version, f) : undefined; },
      item: (id) => { const f = items.get(norm(set.item(id)?.name ?? '')); return f && d ? tftItemIconUrl(d.version, f) : undefined; },
    };
  }, [state, set]);
}
export function Pic({ src, name, size = 28, ring }: { src?: string; name: string; size?: number; ring?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span title={name} className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-obsidian-raised text-[10px] font-bold text-ink-muted" style={{ width: size, height: size, boxShadow: ring ? `inset 0 0 0 2px ${ring}` : undefined }}>
      {src && failed !== src ? <img src={src} alt={name} loading="lazy" draggable={false} onError={() => setFailed(src)} className="h-full w-full object-cover" /> : <span aria-label={name}>{name.replace(/[^A-Za-z]/g, '').slice(0, 3)}</span>}
      {ring && <span className="pointer-events-none absolute inset-0 rounded-md" style={{ boxShadow: `inset 0 0 0 2px ${ring}` }} />}
    </span>
  );
}
export function UnitTag({ set, id, note }: { set: TftSet; id: string; note?: ReactNode }) {
  const icons = useIcons(set), u = set.unit(id);
  return <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-body"><Pic src={icons.unit(id)} name={u?.name ?? id} size={26} ring={costColor(u?.cost ?? 1)} />{u?.name ?? id}{note}</span>;
}
export function ItemTag({ set, id, name = true }: { set: TftSet; id: string; name?: boolean }) {
  const icons = useIcons(set), i = set.item(id);
  return <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-body"><Pic src={icons.item(id)} name={i?.name ?? id} size={24} />{name && (i?.name ?? id)}</span>;
}

// ------------------------------------------------------------------ choosing

const COST_GROUPS = [1, 2, 3, 4, 5, 6, 7].map((c) => text(`Cost ${c}`, `Cijena ${c}`));
const trigger = 'flex h-11 w-full items-center gap-2.5 rounded-lg border border-line bg-obsidian-raised px-2.5 text-left text-[13.5px] text-ink transition hover:border-brand-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
export function UnitPicker({ set, value, onPick, label, simulatedOnly }: { set: TftSet; value: string | null; onPick: (id: string) => void; label: Text; simulatedOnly?: boolean }) {
  const tx = useText(), icons = useIcons(set);
  const rows = useMemo(() => set.data.units.filter((u) => !simulatedOnly || isSimulated(u.id)).map((u): PickRow => ({ id: u.id, name: u.name, icon: icons.unit(u.id) ?? '', group: u.cost - 1, note: u.traits.map((t) => set.trait(t)?.name ?? '').filter((n) => n).join(', ') })).sort((a, b) => a.name.localeCompare(b.name)), [set, icons, simulatedOnly]);
  const u = value ? set.unit(value) : null;
  return <Picker label={`${tx(label)}${u ? `: ${u.name}` : ''}`} rows={rows} groups={COST_GROUPS} onPick={onPick} triggerClass={trigger}>{u ? <><Pic src={icons.unit(u.id)} name={u.name} size={30} ring={costColor(u.cost)} /><span className="truncate font-semibold">{u.name}</span></> : <span className="text-ink-muted">{tx(label)}</span>}</Picker>;
}
const ITEM_GROUPS = [text('Completed', 'Gotovi'), text('Components', 'Komponente'), text('Emblems', 'Emblemi'), text('Radiant, artifacts and others', 'Radiant, artefakti i ostalo')];
const groupOf = (k: string) => (k === 'completed' ? 0 : k === 'component' ? 1 : k === 'emblem' ? 2 : 3);
export function ItemSlots({ set, items, onChange, simulatedOnly }: { set: TftSet; items: string[]; onChange: (items: string[]) => void; simulatedOnly?: boolean }) {
  const tx = useText(), icons = useIcons(set);
  const rows = useMemo(() => set.data.items.filter((i) => { const e = effectOf(i); return i.kind !== 'other' && (!simulatedOnly || (e && e.trust !== 'unsupported')); }).map((i): PickRow => ({ id: i.id, name: i.name, icon: icons.item(i.id) ?? '', group: groupOf(i.kind) })).sort((a, b) => a.name.localeCompare(b.name)), [set, icons, simulatedOnly]);
  const slot = 'relative flex h-10 w-10 items-center justify-center rounded-md border border-line bg-obsidian-raised text-[17px] text-ink-muted transition hover:border-brand-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
  return (
    <div className="flex items-center gap-1.5">
      {items.map((id, n) => <button key={n} type="button" className={slot} title={`${set.item(id)?.name ?? id}: ${tx(text('remove', 'ukloni'))}`} aria-label={`${set.item(id)?.name ?? id}: ${tx(text('remove', 'ukloni'))}`} onClick={() => onChange(items.filter((_, i) => i !== n))}><Pic src={icons.item(id)} name={set.item(id)?.name ?? id} size={36} /></button>)}
      {items.length < 3 && <Picker label={tx(text('Add an item', 'Dodaj item'))} rows={rows} groups={ITEM_GROUPS} onPick={(id) => onChange([...items, id])} triggerClass={slot}>+</Picker>}
    </div>
  );
}

// ------------------------------------------------------------------ hex board

const HEX = 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)';
export interface GridProps { set: TftSet; board: Pick<Board, 'rows' | 'cols' | 'units'>; size?: number; selected?: string | null; marked?: string[]; flip?: boolean; label: string; onHex?: (h: Hex) => void; onDrop?: (h: Hex, data: string) => void }
/** Front row on top (`flip` shows it at the bottom, as the other side of the field). Works by drag, click and keyboard. */
export function HexGrid({ set, board, size = 52, selected, marked, flip, label, onHex, onDrop }: GridProps) {
  const tx = useText(), icons = useIcons(set), h = size * 1.1;
  const [over, setOver] = useState('');
  const rows = Array.from({ length: board.rows }, (_, r) => (flip ? board.rows - 1 - r : r)), cols = Array.from({ length: board.cols }, (_, c) => (flip ? board.cols - 1 - c : c));
  return (
    <div className="inline-flex flex-col" role="group" aria-label={label} style={{ paddingRight: size / 2 }}>
      {rows.map((row, n) => (
        <div key={row} className="flex" style={{ marginLeft: (row % 2 ? 1 : 0) !== (flip ? 1 : 0) ? size / 2 : 0, marginTop: n ? -h * 0.2 : 0, gap: 3 }}>
          {cols.map((col) => {
            const u = unitAt(board as Board, { row, col }), d = u && set.unit(u.unitId), k = `${row}:${col}`, on = u && selected === u.key;
            const name = `${tx(text('Row', 'Red'))} ${row + 1}, ${tx(text('hex', 'hex'))} ${col + 1}: ${u ? `${d?.name ?? u.unitId} ${u.stars}★` : tx(text('empty', 'prazno'))}`;
            const inner = (
              <span className="relative block" style={{ width: size, height: h }}>
                <span className="absolute inset-0" style={{ clipPath: HEX, background: on ? '#fff' : over === k ? '#8F78F5' : d ? costColor(d.cost) : 'rgba(143,120,245,.22)' }} />
                <span className="absolute flex items-center justify-center overflow-hidden bg-obsidian text-[11px] font-bold text-ink" style={{ clipPath: HEX, inset: on ? 3 : d ? 2 : 1 }}>
                  {d && u && (icons.unit(u.unitId) ? <img src={icons.unit(u.unitId)} alt="" draggable={false} className="h-full w-full object-cover" /> : d.name.slice(0, 4))}
                </span>
                {u && u.stars > 1 && <span className="absolute inset-x-0 top-0 text-center text-[10px] font-bold leading-none text-[#F5D76E]" style={{ textShadow: '0 0 3px #000' }}>{'★'.repeat(u.stars)}</span>}
                {u && u.items.length > 0 && <span className="absolute inset-x-0 bottom-0 flex justify-center gap-px">{u.items.map((i, x) => <Pic key={x} src={icons.item(i)} name={set.item(i)?.name ?? i} size={Math.round(size * 0.29)} />)}</span>}
                {u && marked?.includes(u.key) && <span className="absolute right-0 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-status-warning text-[11px] font-bold text-black">!</span>}
              </span>
            );
            if (!onHex) return <span key={col} title={name}>{inner}</span>;
            return (
              <button key={col} type="button" aria-label={name} title={d?.name} aria-pressed={!!on} draggable={!!u} onClick={() => onHex({ row, col })} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
                onDragStart={(e) => { if (u) { e.dataTransfer.setData('text/plain', `key:${u.key}`); e.dataTransfer.effectAllowed = 'move'; } }}
                onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver('')} onDrop={(e) => { e.preventDefault(); setOver(''); onDrop?.({ row, col }, e.dataTransfer.getData('text/plain')); }}>{inner}</button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ small pieces

export const Stat = ({ label, value, note }: { label: Text; value: ReactNode; note?: ReactNode }) => {
  const tx = useText();
  return <div className="rounded-lg bg-obsidian-raised px-4 py-3"><p className="text-[12.5px] leading-snug text-ink-muted">{tx(label)}</p><p className="num mt-0.5 text-[21px] font-extrabold text-ink">{value}</p>{note && <p className="num text-[12px] leading-snug text-ink-muted">{note}</p>}</div>;
};
export const Notes = ({ title, items }: { title: Text; items: Text[] }) => {
  const tx = useText();
  if (!items.length) return null;
  return <details className="text-[13px] text-ink-muted"><summary className="cursor-pointer font-semibold text-ink-body">{tx(title)} ({items.length})</summary><ul className="mt-1.5 list-disc space-y-1 pl-5 leading-snug">{items.map((i) => <li key={i.en}>{tx(i)}</li>)}</ul></details>;
};
export const cell = 'px-2.5 py-1.5 text-left align-top';
export const Table = ({ head, children, label }: { head: (string | null)[]; children: ReactNode; label: string }) => (
  <div className="overflow-x-auto"><table className="num w-full text-[13px] text-ink-body" aria-label={label}><thead><tr className="text-[12px] text-ink-muted">{head.map((h, i) => <th key={i} scope="col" className={cx(cell, 'font-semibold')}>{h}</th>)}</tr></thead><tbody className="[&>tr]:border-t [&>tr]:border-line">{children}</tbody></table></div>
);
/** Bars for a distribution, with the numbers written. */
export function Bars({ rows, label }: { rows: { name: string; value: number; note?: string }[]; label: string }) {
  const max = Math.max(...rows.map((r) => r.value), 1e-9);
  return (
    <div role="img" aria-label={`${label}: ${rows.map((r) => `${r.name} ${r.note ?? r.value}`).join(', ')}`} className="flex flex-col gap-1">
      {rows.map((r) => <div key={r.name} className="num flex items-center gap-2 text-[12.5px]" title={`${r.name}: ${r.note ?? r.value}`}><span className="w-14 shrink-0 text-right text-ink-muted">{r.name}</span><span className="h-3.5 flex-1"><span className="block h-full rounded-r bg-brand-primary" style={{ width: `${(r.value / max) * 100}%`, minWidth: r.value ? 2 : 0 }} /></span><span className="w-16 shrink-0 text-ink">{r.note ?? r.value}</span></div>)}
    </div>
  );
}
