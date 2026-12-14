import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import DdIcon from '../DdIcon';
import ChampionDetail from './ChampionDetail';
import ItemBrowser from './ItemBrowser';
import { RoleChips } from './ui';
import { rolesOf } from '../../engine/championGuide';
import type { Role } from '../../engine/types';
import { useDDragon } from '../../hooks/useDDragon';
import { getAllChampions } from '../../services/ddragon';
import { cx } from '../../lib/cx';
import { consumeSearchNav, useSearchNav } from '../../state/searchNav';

/** Searchable grid of every champion (+ an item browser), each opening the full detail page. */
export default function ChampionsTab() {
  const dd = useDDragon();
  const [view, setView] = useState<'champions' | 'items'>('champions');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<Role | null>(null);
  const [open, setOpen] = useState<{ slug: string; role?: Role } | null>(null);

  // Title bar search picked a champion (open its page) or an item (item browser, filtered to it).
  const search = useSearchNav();
  useEffect(() => {
    const t = search.target;
    if (t?.kind === 'champion') {
      setOpen({ slug: t.slug });
    } else if (t?.kind === 'lol-item') {
      setOpen(null);
      setView('items');
      setQuery(t.name);
    } else return;
    consumeSearchNav(['champion', 'lol-item']);
  }, [search.token]); // eslint-disable-line react-hooks/exhaustive-deps

  const champions = useMemo(
    () => getAllChampions(),
    // getAllChampions memoises per dataset; re-read when Data Dragon (re)loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dd.ready, dd.version],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return champions.filter(
      (c) => (!q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)) && (role === null || rolesOf(c.id, c.tags).includes(role)),
    );
  }, [champions, query, role]);

  if (open) {
    return <ChampionDetail slug={open.slug} role={open.role} onBack={() => setOpen(null)} onOpenChampion={(slug) => setOpen({ slug })} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="tablist" aria-label="Browse">
          {(['champions', 'items'] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cx('rounded-md px-3 py-1 text-[12px] font-semibold capitalize transition', view === v ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink')}
            >
              {v}
            </button>
          ))}
        </div>
        {view === 'champions' && <RoleChips value={role} onChange={setRole} />}
        <label className="ml-auto flex h-8 w-[clamp(220px,28vw,340px)] items-center gap-2 rounded-lg border border-line bg-obsidian px-2.5 focus-within:border-brand-accent">
          <Search size={14} className="shrink-0 text-ink-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={view === 'champions' ? 'Search champions' : 'Search items'}
            placeholder={view === 'champions' ? `Search ${champions.length || ''} champions…` : 'Search items…'}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-ink-muted"
          />
        </label>
      </div>

      {!dd.ready ? (
        <div className="rounded-xl border border-line bg-obsidian-card p-6 text-sm text-ink-muted">Loading champion data…</div>
      ) : view === 'items' ? (
        <ItemBrowser query={query} />
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-line bg-obsidian-card p-6 text-sm text-ink-muted">No champion matches “{query}”.</div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-3">
          {shown.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setOpen({ slug: c.id, role: role ?? undefined })}
                className="group flex w-full flex-col items-center gap-1.5 rounded-xl border border-transparent bg-obsidian-card p-2.5 transition hover:-translate-y-0.5 hover:border-brand-accent/50 hover:shadow-card-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
              >
                <DdIcon src={c.iconUrl} alt={c.name} size={64} />
                <span className="w-full truncate text-center text-[12px] font-semibold">{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
