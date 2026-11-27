import { useCallback, useEffect, useRef, useState } from 'react';
import { useLcu } from '../context/LcuContext';
import type { Build } from '../types/build';
import { useLcuImport } from './useLcuImport';

const STORAGE_KEY = 'autoImportOnLockIn';

function readFlag(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * "Auto-Import on Lock-In": when YOU lock in a champion and a matching build is available,
 * import it once, automatically. The setting survives restarts (localStorage).
 *
 * `build` is whatever build applies to the current pick: today a demo build, in Step 4 the
 * AI engine's matchup-specific one. Pass null when there isn't one.
 */
export function useAutoImport(build: Build | null) {
  const { champSelect } = useLcu();
  const { importBuild } = useLcuImport();
  const [enabled, setEnabledState] = useState<boolean>(readFlag);

  // Latest values in refs: the effect below must fire on lock-in only, not on every re-render.
  const buildRef = useRef(build);
  const importRef = useRef(importBuild);
  buildRef.current = build;
  importRef.current = importBuild;

  /** Champion we already auto-imported for in this champ select (prevents double imports). */
  const doneFor = useRef<number | null>(null);

  const setEnabled = useCallback((value: boolean) => {
    setEnabledState(value);
    try {
      localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
    } catch {
      /* storage unavailable: the setting just won't persist */
    }
  }, []);

  const me = champSelect?.myTeam.find((p) => p.isLocal);
  const lockedChampion = me?.locked ? me.championId : 0;

  useEffect(() => {
    if (!champSelect) {
      doneFor.current = null; // champ select ended: re-arm for the next game
      return;
    }
    if (!enabled || !lockedChampion || doneFor.current === lockedChampion) return;

    const b = buildRef.current;
    if (!b || (b.championId !== 0 && b.championId !== lockedChampion)) return;

    doneFor.current = lockedChampion;
    void importRef.current(b);
  }, [champSelect, enabled, lockedChampion]);

  return { enabled, setEnabled };
}
