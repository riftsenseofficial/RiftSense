import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLcu } from '../context/LcuContext';
import { useToast } from '../context/ToastContext';
import { isTauri } from '../lib/tauri';
import { fitRunesToPatch, summarizeReport, toImportInput } from '../lib/buildImport';
import { useDDragon } from './useDDragon';
import type { Build, ImportReport } from '../types/build';

/** Which parts of a build to push. Omitted / true = include. */
export interface ImportParts {
  runes?: boolean;
  spells?: boolean;
  items?: boolean;
}

export interface ImportOutcome {
  ok: boolean;
  message: string;
  at: number;
}

/** Signature of the last build that reached the client (any caller), so auto-import can skip repeats. */
let lastImported: { key: string; at: number } | null = null;
export const importKey = (b: Build, parts: ImportParts = {}) =>
  JSON.stringify([b.championId, b.runes, b.spells, b.items, b.situationalOrder ?? null, parts.runes !== false, parts.spells !== false, parts.items !== false]);
/** Key of the last successful import made at or after `since` (epoch ms), else null. */
export const lastImportedKey = (since: number) => (lastImported && lastImported.at >= since ? lastImported.key : null);

/**
 * Push a Build into the League client (runes + item set, plus spells during champ select).
 * Every call ends in a toast, so callers don't have to handle feedback themselves.
 */
export function useLcuImport() {
  const { status, gameflow } = useLcu();
  const dd = useDDragon();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<ImportOutcome | null>(null);

  const canImport = status === 'connected';

  const importBuild = useCallback(
    async (build: Build, parts: ImportParts = {}): Promise<ImportOutcome> => {
      const finish = (ok: boolean, message: string): ImportOutcome => {
        const outcome = { ok, message, at: Date.now() };
        setLast(outcome);
        toast(ok ? 'success' : 'error', message);
        return outcome;
      };

      if (status !== 'connected') return finish(false, 'League client not connected');

      setBusy(true);
      try {
        // Re-check the rune page against this patch's trees first, so the client never rejects it.
        const fitted = fitRunesToPatch(build, dd);
        const input = toImportInput(fitted.build, { includeSpells: gameflow === 'ChampSelect' && parts.spells !== false });
        if (parts.runes === false) input.runes = undefined;
        if (parts.items === false) input.itemSet = undefined;
        if (!input.runes && !input.spells && !input.itemSet) return finish(false, 'Nothing selected to import (all Live Sync sections are off)');

        let report: ImportReport;
        if (isTauri()) {
          report = await invoke<ImportReport>('import_build', { input });
        } else {
          // Browser preview: fake a successful import so the UI can be tested without Tauri.
          await new Promise((r) => setTimeout(r, 400));
          report = {
            runes: { ok: true, error: null },
            spells: input.spells ? { ok: true, error: null } : null,
            itemSet: { ok: true, error: null },
          };
        }
        const { ok, message } = summarizeReport(report);
        if (ok) lastImported = { key: importKey(build, parts), at: Date.now() };
        const adjusted = report.runes?.ok && fitted.fixes.length ? ` (runes fitted to this patch: ${fitted.fixes.slice(0, 2).join(', ')})` : '';
        return finish(ok, message + adjusted);
      } catch (e) {
        return finish(false, `Import failed: ${typeof e === 'string' ? e : e instanceof Error ? e.message : 'unknown error'}`);
      } finally {
        setBusy(false);
      }
    },
    [status, gameflow, toast, dd],
  );

  return { importBuild, busy, canImport, last };
}
