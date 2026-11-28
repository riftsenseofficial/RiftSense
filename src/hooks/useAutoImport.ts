import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLcu } from '../context/LcuContext';
import type { Build } from '../types/build';
import { importKey, lastImportedKey, useLcuImport, type ImportParts } from './useLcuImport';

const STORAGE_KEY = 'autoImportOnLockIn';
/** Live Draft's persisted settings (useLiveDraftPrefs): which parts Live Sync pushes. */
const PREFS_KEY = 'riftsense:draft:prefs:v1';
/** Wait this long after the draft last changed before re-importing (enemies often lock in a row). */
const REIMPORT_DEBOUNCE_MS = 2500;
/** Safety cap on automatic re-imports in one champion select. */
const MAX_REIMPORTS = 6;

function readFlag(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** The Runes / Spells / Items switches from Live Draft, so auto-import pushes the same parts. */
function readSyncParts(): ImportParts {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const sync = raw ? (JSON.parse(raw) as { sync?: Partial<Record<'runes' | 'spells' | 'items', unknown>> }).sync : undefined;
    return {
      runes: sync?.runes !== false,
      spells: sync?.spells !== false,
      items: sync?.items !== false,
    };
  } catch {
    return {};
  }
}

/** Everything that would change what lands in the client. */
const signature = (b: Build) => JSON.stringify([b.championId, b.runes, b.spells, b.items, b.situationalOrder ?? null]);

/**
 * "Auto-Import on Lock-In": when YOU lock in a champion and a matching build is available,
 * import it automatically. The setting survives restarts (localStorage).
 *
 * After that first import it keeps following the draft until champion select ends: when enemies
 * lock in later (your lane opponent, a second assassin, a healer...) the build adapts and is
 * re-imported once the draft has been quiet for a moment. Only RiftSense's own rune page and item
 * set are replaced (see importer.rs), never the player's.
 */
export function useAutoImport(build: Build | null) {
  const { champSelect } = useLcu();
  const { importBuild } = useLcuImport();
  const [enabled, setEnabledState] = useState<boolean>(readFlag);

  // Latest values in refs: the effect below must fire on draft changes only, not on every render.
  const buildRef = useRef(build);
  const importRef = useRef(importBuild);
  buildRef.current = build;
  importRef.current = importBuild;

  /** What we last imported in this champ select (champion + build signature) and how often. */
  const done = useRef<{ champ: number; sig: string; reimports: number } | null>(null);
  /** When this champion select started: imports from an earlier game don't count as "already in". */
  const csStart = useRef(0);

  const setEnabled = useCallback((value: boolean) => {
    setEnabledState(value);
    try {
      localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
    } catch {
      /* storage unavailable: the setting just won't persist */
    }
  }, []);

  const inChampSelect = Boolean(champSelect);
  const me = champSelect?.myTeam.find((p) => p.isLocal);
  const lockedChampion = me?.locked ? me.championId : 0;
  const sig = useMemo(() => (build ? signature(build) : ''), [build]);

  useEffect(() => {
    if (!inChampSelect) {
      done.current = null; // champ select ended: re-arm for the next game
      csStart.current = 0;
      return;
    }
    if (!csStart.current) csStart.current = Date.now();
    if (!enabled || !lockedChampion) return;

    const b = buildRef.current;
    if (!b || !sig || (b.championId !== 0 && b.championId !== lockedChampion)) return;

    const prev = done.current;
    if (prev && prev.champ === lockedChampion && prev.sig === sig) return;

    const run = () => {
      const reimports = prev && prev.champ === lockedChampion ? prev.reimports + 1 : 0;
      done.current = { champ: lockedChampion, sig, reimports };
      const parts = readSyncParts();
      // Already in the client (e.g. Live Sync imported it when the build was picked by hand).
      if (lastImportedKey(csStart.current) === importKey(b, parts)) return;
      void importRef.current(b, parts);
    };

    // First import on lock-in: right away.
    if (!prev || prev.champ !== lockedChampion) {
      run();
      return;
    }
    // Same champion, the draft changed the build: re-import once things settle.
    if (prev.reimports >= MAX_REIMPORTS) return;
    const t = window.setTimeout(run, REIMPORT_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [inChampSelect, enabled, lockedChampion, sig]);

  return { enabled, setEnabled };
}
