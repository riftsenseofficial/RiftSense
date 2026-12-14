import { BarChart3, ClipboardList, House, Layers, Radio, Settings, type LucideIcon } from 'lucide-react';
import { useLcu } from '../../context/LcuContext';
import { cx } from '../../lib/cx';
import type { View } from '../../types';
import { RsEmblem } from '../brand/RsEmblem';
import MiniProfile from './MiniProfile';
import RailTip from './RailTip';

interface NavItem {
  view: View;
  label: string;
  Icon: LucideIcon;
}

/** v2.6.0 launcher rail, top to bottom. TFT opens from the game selector in the header. */
const MAIN: NavItem[] = [
  { view: 'home', label: 'Home', Icon: House },
  { view: 'live', label: 'Live Game', Icon: Radio },
  { view: 'champions', label: 'Tier List & Builds', Icon: BarChart3 },
  { view: 'overlays', label: 'Overlay & Voice', Icon: Layers },
  { view: 'history', label: 'Post-match review', Icon: ClipboardList },
];

/** Phases where the Live Game entry shows a pulsing dot. */
const IN_GAME = new Set(['GameStart', 'InProgress', 'Reconnect']);

interface SidebarProps {
  view: View;
  onNavigate: (view: View) => void;
}

/** Left icon rail (68 px): emblem, five sections, settings and the profile. Names are tooltips + aria-labels. */
export default function Sidebar({ view, onNavigate }: SidebarProps) {
  const { gameflow } = useLcu();
  const liveTag = IN_GAME.has(gameflow) ? 'LIVE' : gameflow === 'ChampSelect' ? 'DRAFT' : null;
  // Search results / the player page belong to no entry; the old 'lol' page maps to Live Game.
  const current = view === 'lol' ? 'live' : view;

  const item = ({ view: id, label, Icon }: NavItem) => {
    const active = current === id;
    const tag = id === 'live' ? liveTag : null;
    return (
      <li key={id}>
        <button
          type="button"
          onClick={() => onNavigate(id)}
          aria-current={active ? 'page' : undefined}
          aria-label={label}
          className={cx(
            'group relative flex h-11 w-11 items-center justify-center rounded-[14px] transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary',
            active ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:bg-obsidian-raised hover:text-ink',
          )}
        >
          <Icon size={20} strokeWidth={active ? 2.4 : 2} />
          {tag && <span aria-hidden className="absolute right-1.5 top-1.5 h-2 w-2 animate-pulse-soft rounded-full bg-status-danger-text ring-2 ring-obsidian-card" />}
          <RailTip side="right">
            <span>{label}</span>
            {tag && <span className="text-[10.5px] text-status-danger-text">{tag}</span>}
          </RailTip>
        </button>
      </li>
    );
  };

  return (
    <nav aria-label="Main" className="relative z-30 my-2.5 ml-2.5 flex w-[68px] shrink-0 flex-col items-center rounded-[22px] border border-line bg-obsidian-card py-4">
      <button
        type="button"
        aria-label="RiftSense"
        onClick={() => onNavigate('home')}
        className="rounded-lg p-1 transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
      >
        <RsEmblem size={28} />
      </button>
      {/* The empty rail area drags the window, like the header. */}
      <div data-tauri-drag-region className="min-h-4 w-full flex-1" />
      <ul className="flex flex-col gap-2.5">{MAIN.map(item)}</ul>
      <div data-tauri-drag-region className="min-h-4 w-full flex-1" />
      <ul className="flex flex-col items-center gap-2.5">
        {item({ view: 'settings', label: 'Settings', Icon: Settings })}
        <li>
          <MiniProfile />
        </li>
      </ul>
    </nav>
  );
}
