import { useEffect, useState } from 'react';
import { RsIcon, type RsIconComponent } from '../components/brand/RsIcons';
import type { GameId, View } from '../types';
import { openValSection, type ValSection } from '../valorant/state';

/**
 * Sidebar entries of each game (v3.0 client design). Every entry opens an existing module of the
 * app: League pages, the VALORANT sections and the TFT Hub tabs. "Overview" is the game's
 * dashboard ('home').
 */

export type TftTab = 'comps' | 'items' | 'tiers' | 'planner' | 'review' | 'video' | 'lab' | 'coach' | 'overlays';
const TFT_TAB_KEY = 'riftsense:tft-tab';
export const TFT_TAB_EVENT = 'riftsense:tft-tab';
/** The TFT Hub announces its tab, so the sidebar highlights the right entry. */
export const TFT_TAB_CHANGED_EVENT = 'riftsense:tft-tab-changed';

/** Open a TFT Hub tab: remembered for the next mount and announced to an open TFT page. */
export function openTftTab(tab: TftTab) {
  try {
    localStorage.setItem(TFT_TAB_KEY, tab);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent<TftTab>(TFT_TAB_EVENT, { detail: tab }));
}

export function currentTftTab(): TftTab | null {
  try {
    return localStorage.getItem(TFT_TAB_KEY) as TftTab | null;
  } catch {
    return null;
  }
}

/** Current TFT Hub tab, kept up to date. */
export function useTftTab(): TftTab | null {
  const [tab, setTab] = useState(currentTftTab);
  useEffect(() => {
    const on = () => setTab(currentTftTab());
    window.addEventListener(TFT_TAB_CHANGED_EVENT, on);
    window.addEventListener(TFT_TAB_EVENT, on);
    return () => {
      window.removeEventListener(TFT_TAB_CHANGED_EVENT, on);
      window.removeEventListener(TFT_TAB_EVENT, on);
    };
  }, []);
  return tab;
}

export interface GameNavItem {
  id: string;
  label: string;
  Icon: RsIconComponent;
  view: View;
  valSection?: ValSection;
  tftTab?: TftTab;
}

export const GAME_NAV: Record<'lol' | 'valorant' | 'tft', GameNavItem[]> = {
  lol: [
    { id: 'overview', label: 'Overview', Icon: RsIcon.grid, view: 'home' },
    { id: 'live', label: 'Live draft', Icon: RsIcon.zap, view: 'live' },
    { id: 'champions', label: 'Tier list & builds', Icon: RsIcon.list, view: 'champions' },
    { id: 'history', label: 'Match history', Icon: RsIcon.clock, view: 'history' },
    { id: 'coach', label: 'Personal coach', Icon: RsIcon.star, view: 'coach' },
    { id: 'overlays', label: 'Overlays & voice', Icon: RsIcon.layers, view: 'overlays' },
  ],
  valorant: [
    { id: 'overview', label: 'Overview', Icon: RsIcon.grid, view: 'home' },
    { id: 'search', label: 'Leaderboard', Icon: RsIcon.target, view: 'valorant', valSection: 'home' },
    { id: 'agents', label: 'Agents', Icon: RsIcon.users, view: 'valorant', valSection: 'agents' },
    { id: 'stats', label: 'Statistics', Icon: RsIcon.trend, view: 'valorant', valSection: 'stats' },
    { id: 'guides', label: 'Maps & lineups', Icon: RsIcon.map, view: 'valorant', valSection: 'guides' },
    { id: 'profile', label: 'Player profile', Icon: RsIcon.user, view: 'valorant', valSection: 'profile' },
  ],
  tft: [
    { id: 'overview', label: 'Overview', Icon: RsIcon.grid, view: 'home' },
    { id: 'comps', label: 'Comps', Icon: RsIcon.layers, view: 'tft', tftTab: 'comps' },
    { id: 'items', label: 'Item calculator', Icon: RsIcon.calc, view: 'tft', tftTab: 'items' },
    { id: 'tiers', label: 'Tier list', Icon: RsIcon.list, view: 'tft', tftTab: 'tiers' },
    { id: 'review', label: 'Post-game Coach', Icon: RsIcon.list, view: 'tft', tftTab: 'review' },
    { id: 'coach', label: 'Personal coach', Icon: RsIcon.star, view: 'tft', tftTab: 'coach' },
    { id: 'video', label: 'Video review', Icon: RsIcon.trend, view: 'tft', tftTab: 'video' },
    { id: 'lab', label: 'Training lab', Icon: RsIcon.target, view: 'tft', tftTab: 'lab' },
    { id: 'planner', label: 'Team planner', Icon: RsIcon.star, view: 'tft', tftTab: 'planner' },
    { id: 'overlays', label: 'In-game overlays', Icon: RsIcon.pkg, view: 'tft', tftTab: 'overlays' },
  ],
};

/** Run a sidebar / dashboard entry. */
export function openNavItem(item: GameNavItem, navigate: (v: View) => void) {
  if (item.valSection) openValSection(item.valSection, item.valSection === 'agents' ? { agentId: null } : {});
  if (item.tftTab) openTftTab(item.tftTab);
  navigate(item.view);
}

/** Which game a page belongs to (pages of one game only). */
export function gameOfView(view: View): GameId | null {
  if (view === 'valorant') return 'valorant';
  if (view === 'tft') return 'tft';
  if (view === 'live' || view === 'lol' || view === 'champions' || view === 'history' || view === 'coach') return 'lol';
  return null;
}
