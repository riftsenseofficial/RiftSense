import { useMemo, useState } from 'react';
import DdIcon from '../DdIcon';
import { useDDragon } from '../../hooks/useDDragon';
import { getAllItems } from '../../services/ddragon';
import { cx } from '../../lib/cx';

type Kind = 'legendary' | 'epic' | 'basic' | 'all';

/** Every Summoner's Rift shop item with its official icon, searchable by name or stat text. */
export default function ItemBrowser({ query }: { query: string }) {
  const dd = useDDragon();
  const [kind, setKind] = useState<Kind>('legendary');
  const items = useMemo(
    () => getAllItems(),
    // getAllItems memoises per dataset; re-read when Data Dragon (re)loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dd.ready, dd.version],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (q) return i.name.toLowerCase().includes(q) || i.plaintext.toLowerCase().includes(q);
      if (i.consumable) return kind === 'all';
      if (kind === 'legendary') return i.depth >= 3 && i.into.length === 0;
      if (kind === 'epic') return i.depth === 2 && i.into.length > 0;
      if (kind === 'basic') return i.depth <= 1;
      return true;
    });
  }, [items, query, kind]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="Item type">
          {(['legendary', 'epic', 'basic', 'all'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cx('rounded-md px-3 py-1 text-[12px] font-semibold capitalize transition', kind === k ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink')}>
              {k}
            </button>
          ))}
        </div>
        <span className="text-[11.5px] text-ink-muted">{shown.length} items · Summoner's Rift shop{query ? ' (search ignores the type filter)' : ''}</span>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-2.5">
        {shown.map((i) => (
          <li key={i.id} className="flex items-start gap-3 rounded-xl bg-obsidian-card p-3">
            <DdIcon src={i.iconUrl} alt={i.name} size={44} />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold">{i.name}</p>
              <p className="num text-[12px] font-semibold text-[#FBBF24]">{i.gold}g</p>
              {i.plaintext && <p data-i18n="desc" className="line-clamp-2 text-[11px] leading-snug text-ink-muted">{i.plaintext}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
