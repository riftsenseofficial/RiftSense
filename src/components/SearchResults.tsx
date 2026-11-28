import { CornerDownLeft, History, UserRound } from 'lucide-react';
import { Fragment } from 'react';
import DdIcon from './DdIcon';
import { cx } from '../lib/cx';
import { GROUP_LABEL, type SearchGroup, type SearchHit } from '../services/searchIndex';
import type { PlayerQuery } from '../state/searchNav';

/** `recent` = an entry from the search history (shown while the field is empty). */
export type SearchRow =
  | { type: 'player'; key: string; player: PlayerQuery; recent?: boolean }
  | { type: 'hit'; key: string; hit: SearchHit; recent?: boolean };

interface Props {
  id: string;
  rows: SearchRow[];
  active: number;
  /** Shown under the rows (e.g. "type Name#Tag to look up a player"). */
  hint?: string;
  loading: boolean;
  query: string;
  onHover: (index: number) => void;
  onPick: (row: SearchRow) => void;
  /** Shown as "Clear search history" under the recent list. */
  onClearHistory?: () => void;
}

const groupOf = (r: SearchRow): SearchGroup | 'player' | 'recent' => (r.recent ? 'recent' : r.type === 'player' ? 'player' : r.hit.group);

/** Results dropdown under the title bar search. Pure view: TitleBar owns the query and keys. */
export default function SearchResults({ id, rows, active, hint, loading, query, onHover, onPick, onClearHistory }: Props) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label="Search results"
      // Keep focus in the input while clicking a row.
      onMouseDown={(e) => e.preventDefault()}
      className="absolute left-0 top-[calc(100%+6px)] z-50 max-h-[min(70vh,560px)] w-full min-w-[420px] overflow-y-auto rounded-xl border border-line-strong bg-obsidian-card p-1.5 shadow-card-hover"
    >
      {rows.length === 0 && (
        <p className="px-3 py-3 text-[12px] text-ink-muted">
          {loading ? 'Loading game data…' : <>No champions, items or comps match “{query}”.</>}
        </p>
      )}

      {rows.map((r, i) => {
        const g = groupOf(r);
        const header = i === 0 || groupOf(rows[i - 1]) !== g;
        const on = i === active;
        return (
          <Fragment key={r.key}>
            {header && (
              <p className={cx('px-2.5 pb-1 text-eyebrow font-semibold uppercase text-ink-muted', i === 0 ? 'pt-1' : 'pt-2.5')}>
                {g === 'recent' ? 'Recently viewed' : g === 'player' ? 'Players' : GROUP_LABEL[g]}
              </p>
            )}
            <button
              type="button"
              role="option"
              id={`${id}-${i}`}
              aria-selected={on}
              onMouseMove={() => !on && onHover(i)}
              onClick={() => onPick(r)}
              className={cx(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors',
                on ? 'bg-brand-primary/15' : 'hover:bg-brand-primary/10',
              )}
            >
              {r.type === 'player' ? (
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-obsidian-raised text-brand-accent">
                  <UserRound size={15} />
                </span>
              ) : (
                <DdIcon src={r.hit.iconUrl} alt={r.hit.title} size={28} rounded={r.hit.group === 'rune' ? 'full' : 'md'} />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-semibold text-ink">
                  {r.type === 'player' ? (
                    <>
                      {r.player.gameName}
                      <span className="font-normal text-ink-muted">#{r.player.tagLine}</span>
                    </>
                  ) : (
                    r.hit.title
                  )}
                </span>
                <span
                  data-i18n={r.type !== 'player' && ['item', 'rune', 'spell'].includes(r.hit.group) ? 'desc' : undefined}
                  className="block truncate text-[11px] text-ink-muted"
                >
                  {r.type === 'player' ? (r.recent ? 'Player' : 'Look up Riot ID: rank and recent matches') : r.recent ? `${GROUP_LABEL[r.hit.group].replace(/s$/, '')} · ${r.hit.subtitle}` : r.hit.subtitle}
                </span>
              </span>
              {on && (r.type === 'player' || r.hit.target) && <CornerDownLeft size={13} className="shrink-0 text-ink-muted" />}
            </button>
          </Fragment>
        );
      })}

      {onClearHistory && (
        <button
          type="button"
          onClick={onClearHistory}
          className="mt-1 flex w-full items-center gap-2 rounded-lg border-t border-line-subtle px-2.5 py-2 text-left text-[11.5px] font-semibold text-ink-muted transition-colors hover:bg-brand-primary/10 hover:text-ink"
        >
          <History size={13} />
          Clear search history
        </button>
      )}

      {hint && <p className="border-t border-line-subtle px-2.5 pb-1 pt-2 mt-1 text-[11px] text-ink-muted">{hint}</p>}
    </div>
  );
}
