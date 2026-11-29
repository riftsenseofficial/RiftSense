import DdIcon from '../DdIcon';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';

/** Damage colors used on every damage split: physical red, magic blue, true white / grey. */
export const DMG_COLOR = { ad: '#EF4444', ap: '#3B82F6', tru: '#E5E7EB' } as const;

export const stripHtml = (html: string | undefined) =>
  (html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*/g, '\n').trim();

/**
 * Segmented AD / AP / True bar with % labels. `split` is [physical, magic, true] in percent;
 * all zeros (nobody picked yet) shows an empty track.
 */
export function DamageBar({ split, compact, className }: { split: [number, number, number]; compact?: boolean; className?: string }) {
  const [ad, ap, tru] = split;
  const total = ad + ap + tru;
  const segs = [
    { key: 'AD', label: 'Physical', v: ad, color: DMG_COLOR.ad },
    { key: 'AP', label: 'Magic', v: ap, color: DMG_COLOR.ap },
    { key: 'True', label: 'True', v: tru, color: DMG_COLOR.tru },
  ];
  const title = total ? segs.map((s) => `${s.label} ${Math.round(s.v)}%`).join(' · ') : 'No champions yet';
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)} title={title}>
      <div className={cx('flex w-full overflow-hidden rounded-full bg-[#2A2F3D]', compact ? 'h-1.5' : 'h-2')}>
        {total > 0 && segs.map((s) => (s.v > 0 ? <span key={s.key} style={{ width: `${(s.v / total) * 100}%`, background: s.color }} /> : null))}
      </div>
      {!compact && (
        <div className="num flex gap-2.5 text-[10.5px] font-semibold">
          {segs.map((s) => (
            <span key={s.key} className="flex items-center gap-1 text-ink-muted">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
              <span style={{ color: s.color === DMG_COLOR.tru ? undefined : s.color }}>{total ? `${Math.round(s.v)}%` : '–'}</span> {s.key}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Item icon whose tooltip carries the item name, short text and full description. */
export function ItemIcon({ id, size = 36, why }: { id: number; size?: number; why?: string }) {
  const dd = useDDragon();
  const it = dd.item(id);
  const name = it?.name ?? `Item ${id}`;
  const tip = [name, it?.plaintext, it && it.gold > 0 ? `${it.gold} gold` : '', why].filter(Boolean).join('\n');
  return (
    <span title={tip} className="inline-flex">
      <DdIcon src={it?.iconUrl} alt={tip} size={size} className="rounded-lg" />
    </span>
  );
}
