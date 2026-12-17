import { useEffect, useRef } from 'react';
import { useToast } from '../context/ToastContext';
import { t } from '../i18n';
import { useLcu } from '../context/LcuContext';
import { useHotkeyErrors } from '../overlay/hotkeys';
import { requestCoachInsight } from '../state/coachInsight';
import { notify, useNotifications } from '../state/notifications';
import { openMatchInsight } from '../state/profileFocus';
import type { View } from '../types';
import { checkForUpdates, useUpdateState } from '../updater/updater';
import { useMatchEnded } from './useMatchHistory';

/** Feeds the header bell. Mount once, in App. `navigate` must be stable. */
export function useNotificationFeed(navigate: (v: View) => void): void {
  const { gameflow } = useLcu();
  const update = useUpdateState();
  const { ended } = useMatchEnded();
  const hotkeyErrors = Object.keys(useHotkeyErrors() ?? {}).sort().join(',');

  const newVersion = update.status === 'available' ? update.version : null;
  useEffect(() => {
    if (!newVersion) return;
    // A manual check brings the update card back even after "Later".
    notify({ key: `update:${newVersion}`, title: 'New version available', text: `RiftSense v${newVersion}`, onOpen: () => void checkForUpdates(true) });
  }, [newVersion]);

  useEffect(() => {
    if (!ended) return;
    const { gameId, win } = ended;
    notify({
      key: `match:${gameId ?? Date.now()}`,
      title: win === null ? 'Game finished' : win ? 'Victory' : 'Defeat',
      text: 'Your match review is ready.',
      onOpen: () => {
        openMatchInsight(gameId);
        navigate('history');
        void requestCoachInsight(gameId);
      },
    });
  }, [ended, navigate]);

  useEffect(() => {
    if (gameflow !== 'ChampSelect') return;
    notify({ key: `draft:${Math.floor(Date.now() / 60_000)}`, title: 'Champion select', text: 'Live Draft is following your lobby.', onOpen: () => navigate('live') });
  }, [gameflow, navigate]);

  useEffect(() => {
    if (!hotkeyErrors) return;
    notify({ key: `hotkeys:${hotkeyErrors}`, title: 'A hotkey is not working', text: 'Another app already uses it. Pick a different one in Overlay & Voice.', onOpen: () => navigate('overlays') });
  }, [hotkeyErrors, navigate]);
}

/**
 * Bell entries also pop up (v2.9.2): before, a new notification only raised the counter on the
 * bell, so champion select, a new version or a broken hotkey went unnoticed. Each new entry now
 * shows a short card bottom right with an "Open" button; it stays in the bell list as well.
 * "Match review ready" is skipped here: MatchEndedToast already shows its own card for it.
 * Mount once, in App (inside ToastProvider).
 */
export function useNotificationPopups(): void {
  const items = useNotifications();
  const toast = useToast();
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (seen.current === null) {
      // Whatever was already in the list when the app window loaded is not popped again.
      seen.current = new Set(items.map((i) => i.key));
      return;
    }
    const fresh = items.filter((i) => !i.read && !seen.current!.has(i.key)).reverse();
    for (const n of fresh) {
      seen.current.add(n.key);
      if (n.key.startsWith('match:')) continue;
      toast('info', `${t(n.title)} · ${t(n.text)}`, { label: t('Open'), onClick: n.onOpen });
    }
  }, [items, toast]);
}
