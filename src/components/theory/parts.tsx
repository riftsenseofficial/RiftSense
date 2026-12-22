import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import DdIcon from '../DdIcon';
import { useDDragon } from '../../hooks/useDDragon';
import { itemMechanic, text, type PatchData, type RunePage, type Text, type Trust } from '../../intelligence/theory';
import { useText } from '../lolcoach/shared';
import { cx } from '../../lib/cx';

export const COLORS = ['#8F78F5', '#D98A1F', '#1FA08F'];
export const NAMES = ['A', 'B', 'C'];
export const input = 'h-9 rounded-lg border border-line bg-obsidian-bar px-2.5 text-[13.5px] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
export const button = 'h-9 rounded-lg border border-line bg-obsidian-slate px-3.5 text-[13.5px] font-semibold text-ink transition hover:border-brand-accent disabled:cursor-default disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
export const primary = 'h-9 rounded-lg bg-brand-primary px-4 text-[13.5px] font-semibold text-white transition hover:bg-brand-primary-hover disabled:cursor-default disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
export const fmt = (v: number, digits = 0) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function Field({ label, children, className }: { label: Text; children: ReactNode; className?: string }) {
  const tx = useText();
  return <label className={cx('flex flex-col gap-1 text-[12.5px] text-ink-muted', className)}>{tx(label)}{children}</label>;
}
/** Keeps what the user types until it is a usable number. */
export function NumberInput({ value, onChange, min, max, step = 1, placeholder, className, label }: { value: number | null; onChange: (v: number | null) => void; min: number; max: number; step?: number; placeholder?: string; className?: string; label?: string }) {
  const [raw, setRaw] = useState(value === null ? '' : String(value));
  useEffect(() => { setRaw((r) => (r.trim() !== '' && Number(r) === value ? r : value === null ? '' : String(value))); }, [value]);
  const n = Number(raw);
  const bad = raw.trim() !== '' && !(Number.isFinite(n) && n >= min && n <= max);
  return (
    <input type="number" inputMode="decimal" min={min} max={max} step={step} value={raw} placeholder={placeholder} aria-label={label} aria-invalid={bad} title={bad ? `${min}–${max}` : undefined}
      onChange={(e) => { setRaw(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() === '') { if (placeholder !== undefined) onChange(null); } else if (Number.isFinite(v) && v >= min && v <= max) onChange(v); }}
      onBlur={() => setRaw(value === null ? '' : String(value))}
      className={cx(input, 'num w-full', bad && 'border-status-danger', className)} />
  );
}
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: Text }) {
  const tx = useText();
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-body">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[#7B5CFA]" /> {tx(label)}
    </label>
  );
}

const TRUST: Record<Trust, { t: Text; c: string }> = {
  verified: { t: text('Verified', 'Provjereno'), c: 'text-status-success-text' },
  assumed: { t: text('With an assumption', 'Uz pretpostavku'), c: 'text-status-warning-text' },
  unsupported: { t: text('Not simulated', 'Ne simulira se'), c: 'text-status-danger-text' },
};
export function TrustTag({ trust }: { trust: Trust }) {
  const tx = useText();
  return <span className={cx('shrink-0 text-[12px] font-semibold', TRUST[trust].c)}>{tx(TRUST[trust].t)}</span>;
}

/** Closes on Escape and on a click outside. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const down = (e: globalThis.MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    document.addEventListener('keydown', key);
    document.addEventListener('mousedown', down);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', down); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

export interface PickRow { id: string; name: string; icon?: string; note?: ReactNode; aside?: ReactNode; group: number }
export function Picker({ label, rows, onPick, groups, children, triggerClass }: { label: string; rows: PickRow[]; onPick: (id: string) => void; groups: Text[]; children: ReactNode; triggerClass: string }) {
  const tx = useText();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useDismiss(open, () => setOpen(false));
  // Same order as on screen, names that start with the text first: Enter picks the first one ("vi" is Vi, not Anivia).
  const found = useMemo(() => {
    const k = q.trim().toLowerCase();
    const late = (r: PickRow) => (r.name.toLowerCase().startsWith(k) ? 0 : 1);
    return rows.filter((r) => r.name.toLowerCase().includes(k)).sort((a, b) => a.group - b.group || late(a) - late(b));
  }, [rows, q]);
  const [right, setRight] = useState(false);
  const toggle = () => { const x = ref.current?.getBoundingClientRect().left ?? 0; setRight(x + 336 > window.innerWidth); setOpen(!open); };
  const pick = (id: string) => { onPick(id); setOpen(false); setQ(''); };
  return (
    <div className="relative" ref={ref}>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={label} title={label} onClick={toggle} className={triggerClass}>{children}</button>
      {open && (
        <div className={cx(right ? 'right-0' : 'left-0', 'absolute top-full z-40 mt-1.5 w-[320px] rounded-xl border border-line-strong bg-obsidian-card p-2 shadow-xl')}>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) pick(found[0].id); }} placeholder={tx(text('Search', 'Traži'))} aria-label={label} className={cx(input, 'w-full')} />
          <div role="listbox" aria-label={label} className="mt-2 max-h-[320px] overflow-y-auto">
            {groups.map((g, i) => {
              const list = found.filter((r) => r.group === i);
              if (!list.length) return null;
              return (
                <div key={i}>
                  <p className="px-2 pb-1 pt-2 text-[12px] font-semibold text-ink-muted">{tx(g)}</p>
                  {list.map((r) => (
                    <button key={r.id} type="button" role="option" aria-selected={false} onClick={() => pick(r.id)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-obsidian-raised focus-visible:bg-obsidian-raised">
                      {r.icon !== undefined && <DdIcon src={r.icon} alt="" size={28} />}
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] text-ink">{r.name}</span>{r.note && <span className="block text-[12px] leading-snug text-ink-muted">{r.note}</span>}</span>
                      {r.aside}
                    </button>
                  ))}
                </div>
              );
            })}
            {!found.length && <p className="px-2 py-3 text-[13px] text-ink-muted">{tx(text('Nothing found.', 'Nema rezultata.'))}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function ChampionPicker({ patch, value, onPick, label }: { patch: PatchData; value: string; onPick: (id: string) => void; label: Text }) {
  const tx = useText();
  const dd = useDDragon();
  const rows = useMemo(() => Object.entries(patch.champions).map(([id, c]): PickRow => ({ id, name: c.name, icon: dd.champion(c.key)?.iconUrl ?? '', group: patch.kits[id] ? 0 : 1 })).sort((a, b) => a.name.localeCompare(b.name)), [patch, dd]);
  const c = patch.champions[value];
  return (
    <Picker label={`${tx(label)}: ${c?.name ?? value}`} rows={rows} onPick={onPick} groups={[text('Abilities simulated', 'Sposobnosti se simuliraju'), text('Basic attacks only', 'Samo osnovni napadi')]}
      triggerClass="flex h-14 w-full items-center gap-3 rounded-lg border border-line bg-obsidian-raised px-3 text-left transition hover:border-brand-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent">
      <DdIcon src={dd.champion(c?.key)?.iconUrl} alt="" size={38} />
      <span className="min-w-0"><span className="block truncate font-display text-[16px] font-bold text-ink">{c?.name ?? value}</span><span className="block text-[12px] text-ink-muted">{tx(patch.kits[value] ? text('Abilities simulated', 'Sposobnosti se simuliraju') : text('Basic attacks only', 'Samo osnovni napadi'))}</span></span>
    </Picker>
  );
}

export function ItemSlots({ patch, items, pool, onChange, size = 42, slots = 6, name }: { patch: PatchData; items: number[]; pool: number[]; onChange: (items: number[]) => void; size?: number; slots?: number; name: string }) {
  const tx = useText();
  const dd = useDDragon();
  const rows = useMemo(() => pool.map((id): PickRow => {
    const it = patch.items[id]!;
    const m = itemMechanic(patch, id);
    return { id: String(id), name: it.name, icon: dd.item(id)?.iconUrl ?? '', group: it.boots ? 1 : m.trust === 'unsupported' ? 2 : 0, aside: <span className="num text-[12.5px] text-ink-muted">{fmt(it.total)}</span>, note: m.trust === 'unsupported' ? tx(m.note ?? text('Only the stats count.', 'Računaju se samo statovi.')) : undefined };
  }).sort((a, b) => a.name.localeCompare(b.name)), [patch, pool, dd]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = [text('Items', 'Itemi'), text('Boots', 'Čizme'), text('Effect not simulated', 'Efekat se ne simulira')];
  const cell = 'flex items-center justify-center rounded-lg border transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
  return (
    <div className="flex flex-wrap gap-1.5">
      {Array.from({ length: slots }, (_, i) => {
        const id = items[i];
        if (id !== undefined) {
          const it = patch.items[id];
          const label = tx(text(`${name}: remove ${it?.name ?? id}`, `${name}: ukloni ${it?.name ?? id}`));
          return <button key={i} type="button" aria-label={label} title={label} onClick={() => onChange(items.filter((_x, k) => k !== i))} className={cx(cell, 'border-transparent hover:border-status-danger hover:opacity-70')}><DdIcon src={dd.item(id)?.iconUrl} alt={it?.name ?? String(id)} size={size} /></button>;
        }
        if (i > items.length) return <span key={i} className="rounded-lg border border-dashed border-line" style={{ width: size, height: size }} />;
        return (
          <Picker key={i} label={tx(text(`${name}: add an item`, `${name}: dodaj item`))} rows={rows} groups={groups} onPick={(x) => onChange([...items, Number(x)])} triggerClass={cx(cell, 'border-line-strong bg-obsidian-raised text-[20px] text-ink-muted hover:border-brand-accent hover:text-ink')}>
            <span className="flex items-center justify-center" style={{ width: size - 2, height: size - 2 }}>+</span>
          </Picker>
        );
      })}
    </div>
  );
}

export function RuneEditor({ patch, value, onChange }: { patch: PatchData; value: RunePage | null; onChange: (r: RunePage | null) => void }) {
  const tx = useText();
  const dd = useDDragon();
  const name = (id: number) => patch.runes[id]?.name ?? String(id);
  const style = (id: number) => patch.styles.find((s) => s.id === id);
  const sorted = [...patch.styles].sort((a, b) => a.id - b.id);
  const fresh = (primary: number): RunePage => { const s = style(primary)!; const other = sorted.find((x) => x.id !== primary)!; return { primary, keystone: s.keystones[0]!, minors: [], secondary: value && value.secondary !== primary ? value.secondary : other.id, secondaryMinors: value && value.secondary !== primary ? value.secondaryMinors : [], shards: value?.shards ?? [] }; };
  const icon = (id: number, on: boolean, click: () => void, small = false) => (
    <button key={id} type="button" aria-pressed={on} aria-label={name(id)} title={name(id)} onClick={click} className={cx('rounded-full border-2 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent', on ? 'border-brand-accent' : 'border-transparent opacity-40 hover:opacity-80')}>
      <DdIcon src={dd.perkIcon(id)} alt={name(id)} size={small ? 22 : 28} rounded="full" />
    </button>
  );
  if (!value) return <button type="button" className={button} onClick={() => onChange(fresh(8000))}>{tx(text('Add runes', 'Dodaj rune'))}</button>;
  const p = style(value.primary);
  const s = style(value.secondary);
  const swap = (list: number[], row: number[], id: number) => { const rest = list.filter((x) => !row.includes(x)); return list.includes(id) ? rest : [...rest, id]; };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={text('Main tree', 'Glavno stablo')}><select className={input} value={value.primary} onChange={(e) => onChange(fresh(Number(e.target.value)))}>{sorted.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label={text('Second tree', 'Drugo stablo')}><select className={input} value={value.secondary} onChange={(e) => onChange({ ...value, secondary: Number(e.target.value), secondaryMinors: [] })}>{sorted.filter((x) => x.id !== value.primary).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <button type="button" className={button} onClick={() => onChange(null)}>{tx(text('Without runes', 'Bez runa'))}</button>
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-1">{p?.keystones.map((k) => icon(k, value.keystone === k, () => onChange({ ...value, keystone: k })))}</div>
          {p?.rows.map((row, i) => <div key={i} className="flex gap-1">{row.map((r) => icon(r, value.minors.includes(r), () => onChange({ ...value, minors: swap(value.minors, row, r) })))}</div>)}
        </div>
        <div className="flex flex-col gap-1.5">
          {s?.rows.map((row, i) => <div key={i} className="flex gap-1">{row.map((r) => icon(r, value.secondaryMinors.includes(r), () => { const n = swap(value.secondaryMinors, row, r); onChange({ ...value, secondaryMinors: n.slice(-2) }); }))}</div>)}
        </div>
        <div className="flex flex-col gap-1.5">
          {patch.shards.map((row, i) => <div key={i} className="flex gap-1">{row.map((r) => icon(r, value.shards[i] === r, () => { const n = patch.shards.map((x, k) => value.shards[k] ?? x[0]!); n[i] = r; onChange({ ...value, shards: n }); }, true))}</div>)}
        </div>
      </div>
      <p className="text-[12.5px] leading-snug text-ink-muted">{[name(value.keystone), ...value.minors.map(name), ...value.secondaryMinors.map(name)].join(', ')}</p>
    </div>
  );
}

// ------------------------------------------------------------------ charts

export interface Line { name: string; color: string; points: [number, number][] }
const W = 640;
const H = 220;
const PAD = { l: 52, r: 34, t: 12, b: 26 };
const at = (pts: [number, number][], t: number) => { let v = 0; for (const [x, y] of pts) { if (x > t + 1e-9) break; v = y; } return v; };
/** Totals over time, one line per build. */
export function TotalsChart({ title, lines, seconds }: { title: string; lines: Line[]; seconds: number }) {
  const tx = useText();
  const [hover, setHover] = useState<number | null>(null);
  const n = 60;
  const xs = useMemo(() => Array.from({ length: n + 1 }, (_, i) => (i * seconds) / n), [seconds]);
  const rows = useMemo(() => lines.map((l) => xs.map((t) => at(l.points, t))), [lines, xs]);
  const top = Math.max(1, ...rows.flat()) * 1.06;
  const px = (t: number) => PAD.l + ((W - PAD.l - PAD.r) * t) / seconds;
  const py = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / top);
  const raw = top / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * pow).find((f) => f >= raw)!;
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const xt = Array.from({ length: 6 }, (_, i) => (i * seconds) / 5);
  const move = (e: MouseEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); const x = ((e.clientX - b.left) / b.width) * W; setHover(Math.max(0, Math.min(n, Math.round(((x - PAD.l) / (W - PAD.l - PAD.r)) * n)))); };
  // Labels at the line ends, moved apart when they would touch.
  const ends = lines.map((l, i) => ({ l, y: py(rows[i]![n]!) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i && e.y - ends[i - 1]!.y < 13) e.y = ends[i - 1]!.y + 13; });
  return (
    <figure>
      <figcaption className="mb-1 flex min-h-5 flex-wrap items-center gap-x-4 text-[12.5px] text-ink-muted">
        <span className="font-semibold text-ink-body">{title}</span>
        {lines.map((l) => <span key={l.name} className="flex items-center gap-1.5"><span className="h-0.5 w-4" style={{ background: l.color }} /> {l.name}</span>)}
        {hover !== null && <span className="num ml-auto text-ink-body">{xs[hover]!.toFixed(1)}s: {lines.map((l, i) => `${l.name} ${fmt(rows[i]![hover]!)}`).join(' · ')}</span>}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={title} onMouseMove={move} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => <g key={t}><line x1={PAD.l} x2={W - PAD.r} y1={py(t)} y2={py(t)} stroke="rgba(148,163,184,0.14)" /><text x={PAD.l - 8} y={py(t) + 4} textAnchor="end" fontSize="11" fill="#B7B4D0">{fmt(t)}</text></g>)}
        {xt.map((t) => <text key={t} x={px(t)} y={H - 6} textAnchor="middle" fontSize="11" fill="#B7B4D0">{Number(t.toFixed(1))}s</text>)}
        {lines.map((l, i) => <path key={l.name} d={rows[i]!.map((v, k) => `${k ? 'L' : 'M'}${px(xs[k]!).toFixed(1)},${py(v).toFixed(1)}`).join('')} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" />)}
        {ends.map((e) => <text key={e.l.name} x={W - PAD.r + 8} y={e.y + 4} fontSize="12" fontWeight="700" fill="#E9E7F5">{e.l.name}</text>)}
        {hover !== null && <g pointerEvents="none"><line x1={px(xs[hover]!)} x2={px(xs[hover]!)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(248,250,252,0.35)" />{lines.map((l, i) => <circle key={l.name} cx={px(xs[hover]!)} cy={py(rows[i]![hover]!)} r="4.5" fill={l.color} stroke="#16152A" strokeWidth="2" />)}</g>}
      </svg>
      <table className="sr-only"><caption>{title}</caption><thead><tr><th>{tx(text('Second', 'Sekunda'))}</th>{lines.map((l) => <th key={l.name}>{l.name}</th>)}</tr></thead><tbody>{xs.filter((_, i) => i % 6 === 0).map((t, k) => <tr key={t}><th>{t.toFixed(1)}</th>{rows.map((r, i) => <td key={i}>{fmt(r[k * 6]!)}</td>)}</tr>)}</tbody></table>
    </figure>
  );
}
/** One bar per build under each label. */
export function Bars({ title, rows, digits = 0, unit = '', missing }: { title: string; rows: { name: string; color: string; value: number | null }[]; digits?: number; unit?: string; missing?: string }) {
  const top = Math.max(1e-9, ...rows.map((r) => r.value ?? 0));
  return (
    <div>
      <h3 className="text-[12.5px] font-semibold text-ink-body">{title}</h3>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-2.5 text-[13px]" title={`${r.name}: ${r.value === null ? missing : fmt(r.value, digits) + unit}`}>
            <span className="w-3 font-semibold text-ink-body">{r.name}</span>
            <span className="h-3 flex-1"><span className="block h-3 rounded-r" style={{ width: `${((r.value ?? 0) / top) * 100}%`, background: r.color }} /></span>
            <span className="num min-w-[58px] text-right text-ink">{r.value === null ? missing : `${fmt(r.value, digits)}${unit}`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
