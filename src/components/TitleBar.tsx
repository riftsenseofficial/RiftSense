import { toggleLang, useLang } from '../i18n';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Languages, RotateCw, Search, X } from 'lucide-react';
import SearchResults, { type SearchRow } from './SearchResults';
import GameSelector from './shell/GameSelector';
import NotificationBell from './shell/NotificationBell';
import RiotIdChip from './shell/RiotIdChip';
import WindowControls from './WindowControls';
import { useLcu } from '../context/LcuContext';
import { cx } from '../lib/cx';
import { getDDragonState, getTftState, initDDragon, initTftDragon, subscribeDDragon, subscribeTft } from '../services/ddragon';
import { searchGameData } from '../services/searchIndex';
import { clearSearchHistory, rememberSearch, useSearchHistory } from '../state/searchHistory';
import { parseRiotId, type PlayerQuery, type SearchTarget } from '../state/searchNav';
import type { View } from '../types';

export type SearchSelection = { type: 'player'; player: PlayerQuery } | { type: 'target'; target: SearchTarget };

interface TitleBarProps {
  view: View;
  onNavigate: (view: View) => void;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onHome?: () => void;
  onRefresh?: () => void;
  onSearch?: (query: string) => void;
  /** A result picked from the search dropdown (Enter or click). */
  onSelect?: (selection: SearchSelection) => void;
}

/** Region next to the search box: a hint for the lookup (the account's real region still wins). */
const REGIONS: [id: string, label: string][] = [
  ['', 'Auto'], ['euw1', 'EUW'], ['eun1', 'EUNE'], ['na1', 'NA'], ['kr', 'KR'], ['br1', 'BR'], ['la1', 'LAN'], ['la2', 'LAS'],
  ['tr1', 'TR'], ['ru', 'RU'], ['me1', 'ME'], ['jp1', 'JP'], ['oc1', 'OCE'], ['ph2', 'PH'], ['sg2', 'SG'], ['th2', 'TH'], ['tw2', 'TW'], ['vn2', 'VN'],
];
const REGION_KEY = 'riftsense:search-region';
const savedRegion = () => {
  try {
    const r = localStorage.getItem(REGION_KEY) ?? '';
    return REGIONS.some(([id]) => id === r) ? r : '';
  } catch {
    return '';
  }
};

const CLIENT_DOT = {
  connected: { dot: 'bg-status-success-text shadow-[0_0_8px_rgba(52,211,153,0.8)]', label: 'LoL client connected' },
  searching: { dot: 'bg-status-warning-text animate-pulse-soft', label: 'Looking for the LoL client…' },
  disconnected: { dot: 'bg-status-danger-text shadow-[0_0_8px_rgba(248,113,113,0.7)]', label: 'LoL client not running' },
} as const;

const ICON_BTN =
  'flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted transition-colors duration-150 hover:bg-brand-primary/15 hover:text-ink disabled:pointer-events-none disabled:opacity-35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';

/**
 * Top header (right of the left rail): history buttons, game selector, player / game-data search
 * with a region picker, LoL client light, Riot ID, language, notifications and the window controls.
 * Dragging: Tauri v2 only drags when the clicked element itself carries `data-tauri-drag-region`,
 * so the non-interactive children inside a drag region use `pointer-events-none`.
 */
export default function TitleBar({
  view,
  onNavigate,
  canBack,
  canForward,
  onBack,
  onForward,
  onRefresh,
  onSearch,
  onSelect,
}: TitleBarProps) {
  const lang = useLang();
  const { status } = useLcu();
  const [region, setRegionState] = useState(savedRegion);
  const setRegion = (r: string) => {
    setRegionState(r);
    try {
      localStorage.setItem(REGION_KEY, r);
    } catch {
      /* ignore */
    }
  };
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
    if (row.type === 'player') onSelect?.({ type: 'player', player: region ? { ...row.player, platform: region } : row.player });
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

  const dot = CLIENT_DOT[status];

  return (
    <header data-tauri-drag-region className="relative z-40 flex h-[60px] shrink-0 items-start">
      <div data-tauri-drag-region className="flex h-full min-w-0 flex-1 items-center gap-1 pl-4 pr-3">
        <button type="button" aria-label="Back" onClick={onBack} disabled={!canBack} className={ICON_BTN}>
          <ChevronLeft size={16} />
        </button>
        <button type="button" aria-label="Forward" onClick={onForward} disabled={!canForward} className={ICON_BTN}>
          <ChevronRight size={16} />
        </button>
        <button type="button" aria-label="Refresh" onClick={onRefresh} className={ICON_BTN}>
          <RotateCw size={15} />
        </button>
        <div className="ml-2">
          <GameSelector view={view} onNavigate={onNavigate} />
        </div>

        <form
          onSubmit={submit}
          role="search"
          className="relative ml-2 flex h-10 min-w-[220px] max-w-[520px] flex-1 items-center gap-2 rounded-xl border border-line bg-obsidian-card pl-3 pr-1.5 transition focus-within:border-brand-accent focus-within:shadow-[0_0_0_3px_rgba(123, 92, 250,0.18)]"
        >
          <Search size={15} className="shrink-0 text-ink-muted" />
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
            placeholder="Search players (Name#TAG), champions, items..."
            className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-ink outline-none placeholder:text-ink-muted"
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
          <select
            aria-label="Region"
            title="Region for player search"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            onMouseDown={(e) => e.stopPropagation()}
            data-no-i18n
            className="h-7 shrink-0 cursor-pointer rounded-lg border border-line bg-obsidian-raised px-1.5 text-[11.5px] font-semibold text-ink-body outline-none transition hover:border-line-strong focus-visible:border-brand-accent"
          >
            {REGIONS.map(([id, label]) => (
              <option key={id || 'auto'} value={id}>
                {label}
              </option>
            ))}
          </select>
          <span className="hidden gap-1 min-[1300px]:flex">
            <kbd className="rounded-[5px] border border-ink-muted/20 bg-obsidian px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-muted">Ctrl</kbd>
            <kbd className="rounded-[5px] border border-ink-muted/20 bg-obsidian px-1.5 py-0.5 text-[10.5px] font-semibold text-ink">K</kbd>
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

      <div data-tauri-drag-region className="flex h-full shrink-0 items-center gap-2 pr-2">
        <span role="status" title={dot.label} aria-label={dot.label} className="pointer-events-none flex items-center gap-2 rounded-lg px-2 text-[11.5px] font-semibold text-ink-muted">
          <span className={cx('h-2.5 w-2.5 rounded-full', dot.dot)} />
          <span className="hidden min-[1120px]:inline">{status === 'connected' ? 'Client' : status === 'searching' ? 'Searching' : 'Offline'}</span>
        </span>
        <RiotIdChip />
        <button
          type="button"
          aria-label={lang === 'sr' ? 'Language: Srpski. Switch to English' : 'Language: English. Switch to Srpski'}
          title={lang === 'sr' ? 'Srpski · klikni za English' : 'English · click for Srpski'}
          data-no-i18n
          onMouseDown={(e) => e.stopPropagation()}
          onClick={toggleLang}
          className={cx(ICON_BTN, 'h-[30px] w-[30px]')}
        >
          <Languages size={16} />
        </button>
        <NotificationBell />
      </div>
      <div className="self-start">
        <WindowControls />
      </div>
    </header>
  );
}
