import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useLcu } from '../context/LcuContext';
import { recordLocalMatch } from '../lib/localDb';
import { isTauri } from '../lib/tauri';
import type { MatchEnded } from '../types/match';
import { REGION_PLATFORM } from '../flow/flowState';
import { ensureRegistered } from './api';
import { getSession, onAuthChange } from './supabase';
import { SERVER_PLATFORM, loadUserProfile, saveProfileRiotId, syncPendingProfile } from './userProfile';

/** Same name as PaywallApp's OPEN_DASHBOARD_EVENT (kept here so the main window doesn't load the paywall code). */
const OPEN_DASHBOARD_EVENT = 'app:open-dashboard';

/**
 * v2.5.0 account plumbing of the main window (mounted once in App):
 *  - "Personalizuj svoje okruženje" saved in the paywall window -> open the Dashboard here.
 *  - A profile saved offline is sent to Supabase again on start.
 *  - Riot ID: recognised from the running League client and linked to the signed-in account
 *    (local database + user_profiles + profiles), so nobody has to type it.
 *  - Every finished match goes to the local match history (works without any server).
 */
export function useAccountBoot(openDashboard: () => void): void {
  const { status, summoner } = useLcu();
  const open = useRef(openDashboard);
  open.current = openDashboard;

  useEffect(() => {
    void syncPendingProfile();
    if (!isTauri()) return;
    let alive = true;
    const offs: (() => void)[] = [];
    const keep = (p: Promise<() => void>) => void p.then((u) => (alive ? offs.push(u) : u())).catch(() => undefined);
    keep(listen(OPEN_DASHBOARD_EVENT, () => {
      open.current();
      const w = getCurrentWindow();
      void w.show().then(() => w.unminimize()).then(() => w.setFocus()).catch(() => undefined);
    }));
    keep(listen<MatchEnded>('lcu:match-ended', (e) => {
      const m = e.payload;
      if (m.gameId == null) return;
      void recordLocalMatch({
        gameId: m.gameId,
        endedAt: new Date().toISOString(),
        win: m.win,
        gameMode: m.gameMode,
        queueType: m.queueType,
        durationSec: m.durationSec,
        riotId: lastRiotId.current,
      });
    }));
    return () => {
      alive = false;
      offs.forEach((u) => u());
    };
  }, []);

  // Riot ID from the League client -> the signed-in account (once per account + Riot ID).
  const region = summoner?.region;
  const riotId = status === 'connected' && summoner?.gameName && summoner.tagLine ? `${summoner.gameName}#${summoner.tagLine}` : null;
  const lastRiotId = useRef<string | null>(null);
  if (riotId) lastRiotId.current = riotId;
  const linked = useRef<string | null>(null);
  useEffect(() => {
    if (!riotId) return;
    let alive = true;
    const link = async () => {
      const session = await getSession();
      if (!alive || !session) return;
      const key = `${session.user.id}:${riotId}`;
      if (linked.current === key) return;
      linked.current = key;
      await saveProfileRiotId(riotId);
      const profile = await loadUserProfile(session.user).catch(() => null);
      const platform = REGION_PLATFORM[region as keyof typeof REGION_PLATFORM] ?? (profile?.primary_server ? SERVER_PLATFORM[profile.primary_server] : null);
      await ensureRegistered(riotId, platform).catch(() => undefined);
    };
    void link();
    const off = onAuthChange(() => void link());
    return () => {
      alive = false;
      off();
    };
  }, [riotId, region]);
}
