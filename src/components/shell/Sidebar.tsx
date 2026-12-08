import { BarChart3, Hexagon, History, House, Layers, Radio, Settings, type LucideIcon } from 'lucide-react';
import { version as APP_VERSION } from '../../../package.json';
import { useLcu } from '../../context/LcuContext';
import { cx } from '../../lib/cx';
import type { View } from '../../types';
import { RsEmblem } from '../brand/RsEmblem';
import PerfBadge from '../PerfBadge';

interface NavItem {
  view: View;
  label: string;
  Icon: LucideIcon;
}

/** v2.3.0 main navigation (top to bottom). */
const MAIN: NavItem[] = [
  { view: 'home', label: 'Home', Icon: House },
  { view: 'live', label: 'Live Game', Icon: Radio },
  { view: 'champions', label: 'Tier List & Champions', Icon: BarChart3 },
  { view: 'history', label: 'Match History', Icon: History },
  { view: 'overlays', label: 'Overlay & Voice', Icon: Layers },
];
const OTHER: NavItem[] = [{ view: 'tft', label: 'Teamfight Tactics', Icon: Hexagon }];

/** Phases where the Live Game entry shows a pulsing LIVE / DRAFT tag. */
const IN_GAME = new Set(['GameStart', 'InProgress', 'Reconnect']);

interface SidebarProps {
  view: View;
  onNavigate: (view: View) => void;
}

/**
 * Left navigation rail. Full labels from 1150 px; narrower windows show icons only (labels stay
 * as tooltips and aria-labels). The logo area is a window drag region.
 */
export default function Sidebar({ view, onNavigate }: SidebarProps) {
  const { gameflow } = useLcu();
  const liveTag = IN_GAME.has(gameflow) ? 'LIVE' : gameflow === 'ChampSelect' ? 'DRAFT' : null;
  // Search results / the player page belong to no entry; the old 'lol' page maps to Live Game.
  const current = view === 'lol' ? 'live' : view;

  const item = ({ view: id, label, Icon }: NavItem) => {
    const active = current === id;
    return (
      <li key={id}>
        <button
          type="button"
          onClick={() => onNavigate(id)}
          aria-current={active ? 'page' : undefined}
          aria-label={label}
          title={label}
          className={cx(
            'group relative flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[13px] font-semibold transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
            active ? 'bg-brand-primary/20 text-ink' : 'text-ink-muted hover:bg-white/[0.04] hover:text-ink',
          )}
        >
          {active && <span aria-hidden className="absolute left-0 top-2 h-6 w-[3px] rounded-r-full bg-brand-accent shadow-glow-accent" />}
          <Icon size={18} className={cx('shrink-0', active ? 'text-brand-accent' : 'text-ink-muted group-hover:text-ink')} />
          <span className="hidden truncate min-[1150px]:inline">{label}</span>
          {id === 'live' && liveTag && (
            <span className="ml-auto hidden items-center gap-1 rounded-full bg-status-danger/20 px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-status-danger-text min-[1150px]:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-status-danger-text animate-pulse-soft" />
              {liveTag}
            </span>
          )}
          {id === 'live' && liveTag && (
            <span aria-hidden className="absolute right-2 top-2 h-2 w-2 rounded-full bg-status-danger-text animate-pulse-soft min-[1150px]:hidden" />
          )}
        </button>
      </li>
    );
  };

  return (
    <nav aria-label="Main" className="flex h-full w-[68px] shrink-0 flex-col border-r border-line bg-obsidian-bar min-[1150px]:w-[228px]">
      <div data-tauri-drag-region className="flex h-[56px] shrink-0 items-center gap-2.5 px-4">
        <button type="button" aria-label="Home" onClick={() => onNavigate('home')} className="flex items-center gap-2.5">
          <span className="pointer-events-none">
            <RsEmblem size={30} />
          </span>
          <span className="pointer-events-none hidden font-display text-[17px] font-bold tracking-tight text-ink min-[1150px]:inline" data-no-i18n>
            Rift<span className="text-brand-accent">Sense</span>
          </span>
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pb-3 pt-2">
        <ul className="flex flex-col gap-1">{MAIN.map(item)}</ul>

        <p className="mb-1.5 mt-5 hidden px-3 text-eyebrow font-semibold uppercase text-ink-muted/70 min-[1150px]:block">Other games</p>
        <div className="mx-3 my-3 h-px bg-line min-[1150px]:hidden" />
        <ul className="flex flex-col gap-1">{OTHER.map(item)}</ul>

        <ul className="mt-auto flex flex-col gap-1 pt-4">{item({ view: 'settings', label: 'Settings', Icon: Settings })}</ul>
      </div>

      <div className="hidden shrink-0 flex-col gap-2 border-t border-line px-4 py-3 min-[1150px]:flex">
        <PerfBadge />
        <span className="text-[11px] text-ink-muted" data-no-i18n>
          RiftSense v{APP_VERSION}
        </span>
      </div>
    </nav>
  );
}
