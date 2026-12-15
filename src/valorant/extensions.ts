import { useSyncExternalStore, type ComponentType } from 'react';
import type { Lineup, Side } from './types';

/**
 * Extension point of the VALORANT module for the next step: the Tactical Advisor and the Lineup
 * Overlay plug in here without touching the five sections.
 *
 *   registerValorantExtension({
 *     id: 'tactical-advisor',
 *     slot: 'tactical',
 *     title: 'Tactical Advisor',
 *     Panel: TacticalAdvisorPanel,
 *   });
 *
 * Slots:
 *   'tactical'        panel on VALORANT Home and on the agent detail (gets the selected agent / map)
 *   'lineup-overlay'  panel in Guides; `openLineup` receives the lineup the player picks so the
 *                     in-game overlay can show it (the overlay window lives in src/overlay)
 *
 * Until something registers, the sections show a "coming next" card in the same place.
 */
export type ValorantSlot = 'tactical' | 'lineup-overlay';

export interface ValorantContext {
  agentId?: string;
  mapId?: string;
  side?: Side;
}

export interface ValorantExtension {
  id: string;
  slot: ValorantSlot;
  title: string;
  Panel: ComponentType<{ context: ValorantContext }>;
  /** 'lineup-overlay' only: show this lineup in game. */
  openLineup?: (lineup: Lineup) => void | Promise<void>;
}

let list: ValorantExtension[] = [];
const listeners = new Set<() => void>();

export function registerValorantExtension(ext: ValorantExtension): () => void {
  list = [...list.filter((e) => e.id !== ext.id), ext];
  listeners.forEach((l) => l());
  return () => {
    list = list.filter((e) => e !== ext);
    listeners.forEach((l) => l());
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => list;

export function useValorantExtensions(slot: ValorantSlot): ValorantExtension[] {
  return useSyncExternalStore(subscribe, snapshot).filter((e) => e.slot === slot);
}
