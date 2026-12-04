import { useEffect, useMemo, useRef } from 'react';
import { useLcu } from '../context/LcuContext';
import { useOverlaySettings } from '../overlay/settings';
import type { Build } from '../types/build';
import { importKey, lastImportedKey, type ImportOutcome, type ImportParts } from './useLcuImport';

/** Wait this long after the build last changed (enemies lock in in a row, the player clicks chips). */
const DEBOUNCE_MS = 2000;
/** Safety cap on automatic item-set imports in one champion select. */
const MAX_IMPORTS = 8;
const ITEMS_ONLY: ImportParts = { runes: false, spells: false, items: true };

/**
 * v2.1.0: the recommended item set goes into the League shop by itself once the player has
 * confirmed a build: when YOU lock in your champion, and again whenever you pick another build
 * variant (or the enemy draft changes the recommended one) during champion select.
 *
 * Only RiftSense's own item set is written (LCU /lol-item-sets, see importer.rs); runes and spells
 * stay manual unless Live Sync is on. Live Sync already imports everything, so this stays quiet
 * then. Follows the "Item set in client" setting of In-Game Overlays (on by default). Nothing is
 * ever bought: the item set is only a page in the shop.
 */
export function useAutoItemSet(
  build: Build | null,
  liveSync: boolean,
  importBuild: (b: Build, parts?: ImportParts) => Promise<ImportOutcome>,
): void {
  const { champSelect, status } = useLcu();
  const { autoItemSet } = useOverlaySettings();
  const me = champSelect?.myTeam.find((p) => p.isLocal);
  const lockedChampion = me?.locked ? me.championId : 0;
  const inChampSelect = Boolean(champSelect);

  const buildRef = useRef(build);
  const importRef = useRef(importBuild);
  buildRef.current = build;
  importRef.current = importBuild;

  const csStart = useRef(0);
  const done = useRef<{ sig: string; count: number } | null>(null);
  const sig = useMemo(() => (build ? importKey(build, ITEMS_ONLY) : ''), [build]);

  useEffect(() => {
    if (!inChampSelect) {
      csStart.current = 0;
      done.current = null;
      return;
    }
    if (!csStart.current) csStart.current = Date.now();
    if (liveSync || !autoItemSet || status !== 'connected' || !lockedChampion || !sig) return;
    const b = buildRef.current;
    if (!b || (b.championId !== 0 && b.championId !== lockedChampion)) return;
    if (done.current?.sig === sig || (done.current?.count ?? 0) >= MAX_IMPORTS) return;

    const first = !done.current;
    const run = () => {
      done.current = { sig, count: (done.current?.count ?? 0) + 1 };
      if (lastImportedKey(csStart.current) === sig) return; // already in the shop
      void importRef.current(b, ITEMS_ONLY);
    };
    if (first) {
      run(); // lock-in: right away
      return;
    }
    const t = window.setTimeout(run, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [inChampSelect, liveSync, autoItemSet, status, lockedChampion, sig]);
}
