import { toggleLang, useLang } from '../i18n';
import { version as APP_VERSION } from '../../package.json';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Languages, RotateCw, Search, Settings, X } from 'lucide-react';
import { RiftSenseLogo } from './brand/RsEmblem';
import PerfBadge from './PerfBadge';
import SearchResults, { type SearchRow } from './SearchResults';
import SummonerChip from './SummonerChip';
import WindowControls from './WindowControls';
import { cx } from '../lib/cx';
import { openPaywall } from '../coach/paywall';
import { getDDragonState, getTftState, initDDragon, initTftDragon, subscribeDDragon, subscribeTft } from '../services/ddragon';
import { searchGameData } from '../services/searchIndex';
import { clearSearchHistory, rememberSearch, useSearchHistory } from '../state/searchHistory';
import { parseRiotId, type PlayerQuery, type SearchTarget } from '../state/searchNav';

export type SearchSelection = { type: 'player'; player: PlayerQuery } | { type: 'target'; target: SearchTarget };

interface TitleBarProps {
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onHome?: () => void;
  onRefresh?: () => void;
  onSearch?: (query: string) => void;
  /** A result picked from the search dropdown (Enter or click). */
  onSelect?: (selection: SearchSelection) => void;
  version?: string;
}

const ICON_BTN =
  'flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition-colors duration-150 hover:bg-brand-primary/15 hover:text-ink disabled:pointer-events-none disabled:opacity-35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';

/**
 * Custom frameless 40px title bar.
 * Dragging: Tauri v2 only drags when the clicked element itself carries `data-tauri-drag-region`,
 * so the non-interactive children inside a drag region use `pointer-events-none`.
 */
export default function TitleBar({
  canBack,
  canForward,
  onBack,
  onForward,
  onHome,
  onRefresh,
  onSearch,
  onSelect,
  version = `v${APP_VERSION}`,
}: TitleBarProps) {
  const lang = useLang();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dd = useSyncExternalStore(subscribeDDragon, getDDragonState, getDDragonState);
  const tft = useSyncExternalStore(subscribeTft, getTftState, getTftState);
  const history = useSearchHistory();

  // Global Ctrl + K focuses the search input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const q = query.trim();
  const player = parseRiotId(q);
  const rows = useMemo<SearchRow[]>(() => {
    // Empty field: show what was opened before (newest first).
    if (!q) return history.map((e) => ({ ...e, key: `recent:${e.key}`, recent: true }));
    const hits = searchGameData(player ? player.gameName : q, dd.data, tft.data);
    const list: SearchRow[] = hits.map((hit) => ({ type: 'hit', key: hit.key, hit }));
    return player ? [{ type: 'player', key: 'player', player }, ...list] : list;
  }, [q, player?.gameName, player?.tagLine, dd.data, tft.data, history]); // eslint-disable-line react-hooks/exhaustive-deps
  const hint = !q ? undefined : player ? undefined : q.includes('#') ? 'Riot ID looks like Name#Tag (tag: 2-5 letters or digits).' : 'Looking for a player? Type their Riot ID as Name#Tag.';
  const showResults = open && (q.length > 0 || history.length > 0);

  useEffect(() => setActive(0), [q]);

  const focusSearch = () => {
    setOpen(true);
    // TFT names / icons are lazy; start loading them as soon as someone wants to search.
    void initDDragon();
    void initTftDragon();
  };

  const pick = (row: SearchRow | undefined) => {
    if (!row) return;
    if (row.type === 'player') onSelect?.({ type: 'player', player: row.player });
    else if (row.hit.target) onSelect?.({ type: 'target', target: row.hit.target });
    else return; // info-only row (rune, summoner spell): its description is already shown
    rememberSearch(row.type === 'player' ? { type: 'player', key: '', player: row.player } : { type: 'hit', key: '', hit: row.hit });
    // The typed text doesn't stay behind: the field is empty again for the next search.
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q) onSearch?.(q);
    pick(rows[active]);
  };

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (showResults) setOpen(false);
      else inputRef.current?.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (rows.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    }
  };

  // Keep the highlighted row visible while arrowing through a long list.
  useEffect(() => {
    if (!showResults) return;
    // Scroll only the dropdown itself. scrollIntoView would also scroll the page (even with
    // overflow: hidden), shifting the whole window sideways when the dropdown is wider than its anchor.
    const list = document.getElementById('title-search');
    const row = document.getElementById(`title-search-${active}`);
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - 28;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + 6;
  }, [active, showResults]);

  return (
    <header
      data-tauri-drag-region
      className="grid h-titlebar shrink-0 grid-cols-[1fr_auto_1fr] items-center border-b border-line bg-obsidian-bar"
    >
      {/* Left: RiftSense emblem + wordmark, version, performance badge */}
      <div data-tauri-drag-region className="flex items-center gap-2.5 pl-4">
        {/* Clicking the logo always returns to the Home hub. Same markup inside, so it looks identical. */}
        <button type="button" aria-label="Home" onClick={onHome}>
          <span className="pointer-events-none">
            <RiftSenseLogo size={26} />
          </span>
        </button>
        <span className="pointer-events-none text-xs text-ink-muted">{version}</span>
        <span className="pointer-events-none">
          <PerfBadge />
        </span>
      </div>

      {/* Center: history controls + global search */}
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Back" onClick={onBack} disabled={!canBack} className={ICON_BTN}>
          <ChevronLeft size={16} />
        </button>
        <button type="button" aria-label="Forward" onClick={onForward} disabled={!canForward} className={ICON_BTN}>
          <ChevronRight size={16} />
        </button>
        <button type="button" aria-label="Refresh" onClick={onRefresh} className={ICON_BTN}>
          <RotateCw size={15} />
        </button>

        <form
          onSubmit={submit}
          role="search"
          className="relative ml-2 flex h-7 w-[clamp(240px,30vw,540px)] items-center gap-2 rounded-lg border border-brand-primary/20 bg-obsidian pl-2.5 pr-1.5 transition focus-within:border-brand-accent focus-within:shadow-[0_0_0_3px_rgba(56,189,248,0.16)]"
        >
          <Search size={14} className="shrink-0 text-ink-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={focusSearch}
            onBlur={() => setOpen(false)}
            onKeyDown={onInputKey}
            role="combobox"
            aria-expanded={showResults}
            aria-controls="title-search"
            aria-activedescendant={showResults && rows.length ? `title-search-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            aria-label="Search"
            placeholder="Search players (Name#Tag), champions, comps..."
            className="min-w-0 flex-1 bg-transparent text-[12.5px] font-medium text-ink outline-none placeholder:text-ink-muted"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted transition-colors hover:bg-brand-primary/15 hover:text-ink"
            >
              <X size={13} />
            </button>
          )}
          <span className="flex gap-1">
            <kbd className="rounded-[5px] border border-ink-muted/20 bg-obsidian-card px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-muted">
              Ctrl
            </kbd>
            <kbd className="rounded-[5px] border border-ink-muted/20 bg-obsidian-card px-1.5 py-0.5 text-[10.5px] font-semibold text-ink">
              K
            </kbd>
          </span>
          {showResults && (
            <SearchResults
              id="title-search"
              rows={rows}
              active={active}
              hint={hint}
              loading={dd.status === 'loading'}
              query={q}
              onHover={setActive}
              onPick={pick}
              onClearHistory={!q && history.length ? clearSearchHistory : undefined}
            />
          )}
        </form>
      </div>

      {/* Right: Riot Client status, utilities, window controls */}
      <div data-tauri-drag-region className="flex items-center justify-end gap-0.5">
        <span className="pointer-events-none mr-2">
          <SummonerChip />
        </span>
        <button
          type="button"
          aria-label={lang === 'sr' ? 'Language: Srpski. Switch to English' : 'Language: English. Switch to Srpski'}
          title={lang === 'sr' ? 'Srpski · klikni za English' : 'English · click for Srpski'}
          data-tauri-drag-region="false"
          data-no-i18n
          onMouseDown={(e) => e.stopPropagation()}
          onClick={toggleLang}
          className={cx(ICON_BTN, 'h-[30px] w-[30px]')}
        >
          <Languages size={16} />
        </button>
        <button
          type="button"
          aria-label="Settings"
          data-tauri-drag-region="false"
          style={{ position: 'relative', zIndex: 50 }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => void openPaywall('settings')}
          className={cx(ICON_BTN, 'mr-1.5 h-[30px] w-[30px]')}
        >
          <Settings size={16} />
        </button>
        <WindowControls />
      </div>
    </header>
  );
}
