import { useEffect, useRef } from 'react';
import type { SavedSimulation } from '../intelligence/theory';

/**
 * "Open this part of that page": set together with the navigation, taken once by the page when it is
 * mounted (or at once when it is already open). Only these places exist.
 */
export interface DeepViews {
  champions: { tab: 'tiers' | 'champions' | 'lab' };
  buildLab: { view: 'results' | 'saved'; compare?: [SavedSimulation, SavedSimulation] };
  tftLab: { view: 'comps' | 'boards' | 'shop' | 'economy' | 'items' };
  coach: { section?: 'chat' | 'progress' | 'goals' | 'exercises' | 'memory' | 'voice'; days?: 7 | 30; spot?: { matchId: string; tMs: number | null; round: string | null }; conversationId?: string };
}
const pending: Partial<DeepViews> = {};
const listeners = new Set<() => void>();
export function openDeep<K extends keyof DeepViews>(page: K, view: DeepViews[K]): void {
  pending[page] = view;
  listeners.forEach((l) => l());
}
export function useDeepView<K extends keyof DeepViews>(page: K, take: (v: DeepViews[K]) => void): void {
  const now = useRef(take);
  now.current = take;
  useEffect(() => {
    const run = () => { const v = pending[page]; if (v) { delete pending[page]; now.current(v); } };
    run();
    listeners.add(run);
    return () => { listeners.delete(run); };
  }, [page]);
}
