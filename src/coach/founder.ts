import { useCallback, useEffect, useState } from 'react';
import { emitAccessChanged, onAccessChanged } from './paywall';
import { clearProfileCache } from './profile';
import { onAuthChange, supabase } from './supabase';

/**
 * FOUNDER 100 (v2.7.0): the first 100 players who activate it get 30 days of Premium, the gold
 * FOUNDER badge and the Discord role. Spots are counted and handed out by Supabase
 * (supabase/migrations/20261215_founder100.sql: founder_status() / claim_founder()).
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

async function rpc(name: 'founder_status' | 'claim_founder'): Promise<FounderInfo | null> {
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

  /** null = it worked or you already had a spot; otherwise the reason to show. */
  const claim = useCallback(async (): Promise<string | null> => {
    setClaiming(true);
    try {
      const info = await rpc('claim_founder');
      if (!info) return 'Founder status can’t be activated right now. Try again in a minute.';
      setState({ status: 'ready', ...info });
      if (!info.number) return 'All 100 spots are taken.';
      clearProfileCache();
      emitAccessChanged();
      return null;
    } finally {
      setClaiming(false);
    }
  }, []);

  return { state, claiming, claim };
}
