import { useCallback, useEffect, useState } from 'react';
import { CoachApiError, founderChallenge, founderVerify, type FounderChallenge } from './api';
import { emitAccessChanged, onAccessChanged } from './paywall';
import { clearProfileCache } from './profile';
import { onAuthChange, supabase } from './supabase';

/**
 * FOUNDER 100 (v2.7.0): the first 100 players who activate it get 30 days of Premium, the gold
 * FOUNDER badge and the Discord role. Spots are counted and handed out by Supabase
 * (supabase/migrations/20261215_founder100.sql: founder_status()).
 *
 * v2.8.1: a spot is claimed only through the RiftSense server (20261215_founder100_guard.sql), never by
 * the app: the player names their Riot account, sets the starter profile icon the server asks for
 * (proof the account is theirs), then presses Verify. One Riot account = one spot, a confirmed e-mail
 * is required, and the server limits the attempts.
 */
export interface FounderInfo {
  taken: number;
  total: number;
  /** Your founder number (1-100), null when you have none. */
  number: number | null;
  proUntil: string | null;
}

export type FounderState = { status: 'loading' } | { status: 'unavailable' } | ({ status: 'ready' } & FounderInfo);

function parse(v: unknown): FounderInfo | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const taken = Number(r.taken);
  const total = Number(r.total);
  if (!Number.isFinite(taken) || !Number.isFinite(total) || total <= 0) return null;
  const number = Number(r.number);
  return { taken, total, number: Number.isInteger(number) && number > 0 ? number : null, proUntil: typeof r.pro_until === 'string' ? r.pro_until : null };
}

async function rpc(name: 'founder_status'): Promise<FounderInfo | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb.rpc(name);
  if (error) {
    console.warn(`[founder] ${name} failed`, error.code, error.message);
    return null;
  }
  return parse(data);
}

/** Own founder row, for the profile (RLS: own row). Fail-closed: any error = not a founder. */
export async function readFounder(sb: NonNullable<ReturnType<typeof supabase>>, userId: string): Promise<{ number: number; proUntil: string } | null> {
  try {
    const { data, error } = await sb.from('founder_claims').select('number,pro_until').eq('user_id', userId).maybeSingle();
    if (error || !data) return null;
    const row = data as { number?: unknown; pro_until?: unknown };
    return typeof row.number === 'number' && typeof row.pro_until === 'string' ? { number: row.number, proUntil: row.pro_until } : null;
  } catch {
    return null;
  }
}

export function useFounder() {
  const [state, setState] = useState<FounderState>({ status: 'loading' });
  const [claiming, setClaiming] = useState(false);

  const load = useCallback(async () => {
    const info = await rpc('founder_status');
    setState(info ? { status: 'ready', ...info } : { status: 'unavailable' });
  }, []);

  useEffect(() => {
    void load();
    const offAccess = onAccessChanged(() => void load());
    const offAuth = onAuthChange(() => void load());
    return () => {
      offAccess();
      offAuth();
    };
  }, [load]);

  /** Step 1: ask the server for the icon that proves this Riot account is yours. */
  const start = useCallback(async (riotId: string): Promise<{ challenge: FounderChallenge } | { error: string }> => {
    setClaiming(true);
    try {
      return { challenge: await founderChallenge(riotId.trim()) };
    } catch (e) {
      return { error: founderMessage(e) };
    } finally {
      setClaiming(false);
    }
  }, []);

  /** Step 2: the server checks the icon and claims the spot. null = it worked. */
  const verify = useCallback(async (): Promise<string | null> => {
    setClaiming(true);
    try {
      await founderVerify();
      clearProfileCache();
      emitAccessChanged();
      await load();
      return null;
    } catch (e) {
      if (e instanceof CoachApiError && e.detail === 'full') await load();
      return founderMessage(e);
    } finally {
      setClaiming(false);
    }
  }, [load]);

  return { state, claiming, start, verify };
}

/** The reason a step failed, in words for the player (texts are in the i18n phrase book). */
export function founderMessage(e: unknown): string {
  const detail = e instanceof CoachApiError ? e.detail : '';
  switch (detail) {
    case 'bad_riot_id':
      return 'Enter your Riot ID as Name#TAG.';
    case 'riot_not_found':
      return 'No League account with this Riot ID was found.';
    case 'riot_level_low':
      return 'Founder status needs a League account of level 30 or higher.';
    case 'riot_used':
      return 'This Riot account was already used for a Founder spot.';
    case 'icon_not_changed':
      return 'The profile icon isn’t set yet. Set it in the League client, wait a moment and press Verify again.';
    case 'challenge_expired':
      return 'The check expired. Start again.';
    case 'too_many_attempts':
      return 'Too many attempts. Try again in an hour.';
    case 'email_not_confirmed':
      return 'Confirm your e-mail address first (check your inbox), then try again.';
    case 'email_blocked':
      return 'Temporary e-mail addresses can’t get Founder status.';
    case 'banned':
    case 'no_account':
      return 'This account can’t get Founder status.';
    case 'full':
      return 'All 100 spots are taken.';
    case 'riot_busy':
      return 'Riot’s servers are busy. Try again in a minute.';
    case 'missing_token':
    case 'invalid_token':
      return 'Sign in again, then try once more.';
    default:
      return 'Founder status can’t be activated right now. Try again in a minute.';
  }
}
