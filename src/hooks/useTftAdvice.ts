import { useMemo } from 'react';
import { compById } from '../data/tftComps';
import { getEconomyAdvice, suggestPivot } from '../engine/tftEngine';
import type { EconomyAdvice, PivotSuggestion, TftComp } from '../engine/tftTypes';
import type { TftState } from '../overlay/tftState';

export interface TftAdvice {
  pivots: PivotSuggestion[];
  /** Comp the board/economy advice is built around: the tracked one, else the best pivot. */
  focus: TftComp | null;
  economy: EconomyAdvice;
}

/** One memoised bundle of everything the TFT hub and the overlay show. */
export function useTftAdvice(s: TftState): TftAdvice {
  return useMemo(() => {
    const pivots = suggestPivot(s.ownedUnits, s.components);
    const focus = compById(s.trackedCompId) ?? pivots[0]?.comp ?? null;
    const economy = getEconomyAdvice(s.stage, s.round, s.gold, s.hp, { playstyle: focus?.playstyle, level: s.level });
    return { pivots, focus, economy };
  }, [s.ownedUnits, s.components, s.trackedCompId, s.stage, s.round, s.gold, s.hp, s.level]);
}
