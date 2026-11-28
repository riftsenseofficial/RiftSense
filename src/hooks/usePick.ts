import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useToast } from '../context/ToastContext';
import { isTauri } from '../lib/tauri';

/**
 * Click on a suggested pick = pick it in the real League client (`lcu_pick_champion`): PATCH on
 * your pick action with `{ championId, completed: false }`, so the champion is selected (hovered)
 * in the client right away. Locking in stays your own click in the client. Outside a live
 * champion select (browser preview) nothing is sent. Resolves when the client has answered.
 */
export function usePick(live: boolean) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);

  const pick = useCallback(
    async (championId: number, name: string): Promise<boolean> => {
      if (!live || !isTauri()) return false;
      setBusy(championId);
      try {
        const res = await invoke<{ locked: boolean }>('lcu_pick_champion', { championId, lock: false });
        toast('success', res.locked ? `Locked in ${name}` : `${name} selected in the client (lock it in when it’s your turn)`);
        return true;
      } catch (e) {
        toast('error', typeof e === 'string' ? e : e instanceof Error ? e.message : 'Pick failed');
        return false;
      } finally {
        setBusy(null);
      }
    },
    [live, toast],
  );

  return { pick, busy };
}
