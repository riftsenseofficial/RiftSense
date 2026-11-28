import { useSyncExternalStore } from 'react';
import { CoachApiError, getMe, isOffline, postGame, type CoachUser, type PostGameReport } from '../coach/api';
import { coachConfigured } from '../coach/config';
import { onAccessChanged, openPaywall } from '../coach/paywall';
import { getAccessToken } from '../coach/supabase';

/**
 * RiftSense Coach post-game reviews, one per LCU gameId. Filled by `requestCoachInsight` (Match Insight
 * button, match-ended toast, the post-match screen) and read by CoachInsightPanel.
 * When the coach isn't configured nothing here runs, so the app behaves as before.
 */
export type InsightStatus = 'idle' | 'loading' | 'ready' | 'error' | 'locked';

export interface InsightEntry {
  status: InsightStatus;
  report?: PostGameReport;
  /** backend `detail`, e.g. match_not_found, backend_unreachable */
  error?: string;
}

const IDLE: InsightEntry = { status: 'idle' };
let entries = new Map<number, InsightEntry>();
/** Bumped when access may have changed (login, logout, purchase): panels ask again. */
let version = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useCoachInsight = (gameId: number | null): InsightEntry =>
  useSyncExternalStore(subscribe, () => (gameId === null ? IDLE : (entries.get(gameId) ?? IDLE)), () => IDLE);

export const useCoachAccessVersion = (): number => useSyncExternalStore(subscribe, () => version, () => version);

function set(gameId: number, e: InsightEntry) {
  entries = new Map(entries).set(gameId, e);
  notify();
}

// Cached /users/me for a short while, so switching games doesn't ask the backend every time.
let me: { user: CoachUser; at: number } | null = null;
async function currentUser(): Promise<CoachUser> {
  if (me && Date.now() - me.at < 30_000) return me.user;
  const user = await getMe();
  me = { user, at: Date.now() };
  return user;
}

if (coachConfigured && typeof window !== 'undefined') {
  onAccessChanged(() => {
    me = null;
    // Locked / failed games get another try; finished reviews stay.
    entries = new Map([...entries].filter(([, e]) => e.status === 'ready' || e.status === 'loading'));
    version += 1;
    notify();
  });
}

/**
 * Ask the RiftSense Coach for the review of one game. Never throws, never blocks navigation.
 * `paywall` = open the paywall window when the user has no login / package (button clicks only).
 */
export async function requestCoachInsight(gameId: number | null, opts: { paywall?: boolean } = {}): Promise<void> {
  if (!coachConfigured || gameId === null) return;
  const paywall = opts.paywall ?? true;
  const cur = entries.get(gameId);
  if (cur?.status === 'loading' || cur?.status === 'ready') return;

  const locked = (reason: string) => {
    set(gameId, { status: 'locked', error: reason });
    if (paywall) void openPaywall('insight');
  };

  if (!(await getAccessToken())) return locked('missing_token');

  let user: CoachUser;
  try {
    user = await currentUser();
  } catch (e) {
    if (isOffline(e)) return set(gameId, { status: 'error', error: 'backend_unreachable' });
    return locked(e instanceof CoachApiError ? e.detail : 'user_not_registered');
  }
  if (!user.has_active_subscription) return locked('subscription_required');

  set(gameId, { status: 'loading' });
  try {
    const report = await postGame(gameId, user.riot_platform);
    set(gameId, { status: 'ready', report });
  } catch (e) {
    if (e instanceof CoachApiError && (e.status === 401 || e.status === 402 || e.detail === 'user_not_registered')) {
      me = null;
      return locked(e.detail);
    }
    set(gameId, { status: 'error', error: e instanceof CoachApiError ? e.detail : 'unknown' });
  }
}
