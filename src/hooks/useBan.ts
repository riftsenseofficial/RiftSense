import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useToast } from '../context/ToastContext';
import { isTauri } from '../lib/tauri';

/**
 * 1-click ban. Live: asks the client (`lcu_ban_champion`) to ban. During YOUR ban turn it is
 * locked (`completed: true`); before it the champion is hovered on your ban slot. The Rust side
 * refuses with a readable message otherwise. `live=false` (simulator / browser preview):
 * nothing is sent, the click is only acknowledged.
 */
export function useBan(live: boolean) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);

  const ban = useCallback(
    async (championId: number, name: string) => {
      if (!live || !isTauri()) {
        toast('info', `Simulation: would ban ${name}`);
        return;
      }
      setBusy(championId);
      try {
        const res = await invoke<{ locked: boolean } | null>('lcu_ban_champion', { championId });
        toast('success', res && !res.locked ? `${name} hovered for your ban (lock it in on your ban turn)` : `Banned ${name}`);
      } catch (e) {
        toast('error', typeof e === 'string' ? e : e instanceof Error ? e.message : 'Ban failed');
      } finally {
        setBusy(null);
      }
    },
    [live, toast],
  );

  return { ban, busy };
}
