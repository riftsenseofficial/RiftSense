import { useMemo, useState } from 'react';
import { text } from '../../intelligence/lol';
import type { BoardState, Placed } from '../../intelligence/vision';
import { useText } from '../lolcoach/shared';
import { button, primary } from '../theory/parts';
import { mmss } from './bridge';

const HEX = 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)';
/** Units whose hex was seen. The numbers only tell them apart: which champion it is, the picture does not say. */
export const placedOf = (b: BoardState): Placed[] => {
  const seen = new Set<string>();
  return b.units.filter((u) => u.row !== null && u.col !== null && !seen.has(`${u.row}:${u.col}`) && seen.add(`${u.row}:${u.col}`))
    .map((u, i) => ({ key: i + 1, row: u.row!, col: u.col!, stars: u.stars, items: u.items.slice(0, 4) }));
};

export function PlacedGrid({ units, moved, size = 44, label, item, selected, onHex }: { units: Placed[]; moved?: Set<number>; size?: number; label: string; item: (id: string) => string; selected?: number | null; onHex?: (row: number, col: number) => void }) {
  const tx = useText(), h = size * 1.1;
  return (
    <div className="inline-flex flex-col" role="group" aria-label={label} style={{ paddingRight: size / 2 }}>
      {[1, 2, 3, 4].map((row) => (
        <div key={row} className="flex" style={{ marginLeft: row % 2 ? 0 : size / 2, marginTop: row > 1 ? -h * 0.2 : 0, gap: 3 }}>
          {[1, 2, 3, 4, 5, 6, 7].map((col) => {
            const u = units.find((x) => x.row === row && x.col === col);
            const name = `${tx(text('Row', 'Red'))} ${row}, ${tx(text('hex', 'hex'))} ${col}: ${u ? [`${tx(text('unit', 'jedinica'))} ${u.key}`, u.stars && `${u.stars}★`, ...u.items.map((i) => (i ? item(i) : tx(text('unknown item', 'nepoznat item'))))].filter(Boolean).join(', ') : tx(text('empty', 'prazno'))}`;
            const inner = (
              <span className="relative block" style={{ width: size, height: h }}>
                <span className="absolute inset-0" style={{ clipPath: HEX, background: u && selected === u.key ? '#fff' : u && moved?.has(u.key) ? '#F5D76E' : u ? '#8F78F5' : 'rgba(143,120,245,.22)' }} />
                <span className="num absolute flex flex-col items-center justify-center bg-obsidian text-[13px] font-bold leading-none text-ink" style={{ clipPath: HEX, inset: u ? 2 : 1 }}>
                  {u && <>{u.stars !== null && u.stars > 1 && <span className="text-[9px] text-[#F5D76E]">{'★'.repeat(u.stars)}</span>}{u.key}{u.items.length > 0 && <span className="mt-0.5 flex gap-0.5">{u.items.map((_, i) => <i key={i} className="block h-1 w-1 rounded-full bg-ink-muted" />)}</span>}</>}
                </span>
              </span>
            );
            return onHex ? <button key={col} type="button" title={name} aria-label={name} aria-pressed={!!u && selected === u.key} onClick={() => onHex(row, col)} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent">{inner}</button> : <span key={col} title={name}>{inner}</span>;
          })}
        </div>
      ))}
    </div>
  );
}
export const movedKeys = (a: Placed[], b: Placed[]): Set<number> => new Set(b.filter((u) => { const o = a.find((x) => x.key === u.key); return !o || o.row !== u.row || o.col !== u.col; }).map((u) => u.key));

/** What stood on the board, and next to it the same units where the user would put them. */
export default function AltBoard({ board, item, onSave }: { board: BoardState; item: (id: string) => string; onSave: (before: Placed[], after: Placed[]) => void }) {
  const tx = useText(), before = useMemo(() => placedOf(board), [board]);
  const [after, setAfter] = useState(before), [held, setHeld] = useState<number | null>(null);
  const moved = movedKeys(before, after);
  const hex = (row: number, col: number) => {
    const here = after.find((u) => u.row === row && u.col === col);
    if (held === null) return setHeld(here?.key ?? null);
    const from = after.find((u) => u.key === held)!;
    setAfter(after.map((u) => (u.key === held ? { ...u, row, col } : here && u.key === here.key ? { ...u, row: from.row, col: from.col } : u)));
    setHeld(null);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-x-8 gap-y-4">
        <div><p className="mb-1.5 text-[13px] font-semibold text-ink">{tx(text(`Seen at ${mmss(board.timestamp_seconds)}`, `Viđeno u ${mmss(board.timestamp_seconds)}`))}</p><PlacedGrid units={before} item={item} label={tx(text('Board in the recording', 'Tabla sa snimka'))} /></div>
        <div><p className="mb-1.5 text-[13px] font-semibold text-ink">{tx(text('Your other version', 'Tvoja druga verzija'))}</p><PlacedGrid units={after} moved={moved} selected={held} onHex={hex} item={item} label={tx(text('Other version of the board', 'Druga verzija table'))} /></div>
      </div>
      <p className="text-[12.5px] leading-snug text-ink-muted">{tx(text('The front row is on top. Choose a unit, then its new hex. The numbers only tell the units apart; hover to see items. Whether the other version is better, only the game can say.', 'Prvi red je gore. Izaberi jedinicu, pa novi hex. Brojevi samo razlikuju jedinice; iteme vidiš kad pređeš mišem. Da li je druga verzija bolja, može reći samo igra.'))}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={!moved.size} onClick={() => onSave(before, after)}>{tx(text('Save as a note', 'Sačuvaj kao bilješku'))}</button>
        <button type="button" className={button} disabled={!moved.size} onClick={() => { setAfter(before); setHeld(null); }}>{tx(text('Start over', 'Ispočetka'))}</button>
      </div>
    </div>
  );
}
