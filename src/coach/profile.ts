import type { Tier } from './api';
import { readFounder } from './founder';
import { supabase } from './supabase';

/**
 * The player's RiftSense profile, read straight from Supabase (table `public.profiles`, one row
 * per auth user, protected by RLS: a user can read only their own row). Package (basic /
 * standard / premium) and is_admin are written only by the server (Paddle webhook / admin), never
 * by the app. Schema: supabase/migrations/20261128_profiles.sql.
 *
 * No local server is involved: login, registration and the package check work from any PC.
 */
export interface Profile {
  id: string;
  email: string | null;
  riot_id: string | null;
  riot_platform: string | null;
  subscription_tier: Tier;
  subscription_expires_at: string | null;
  is_admin: boolean;
  /** VIP / Tester flag the site admin sets (table user_flags): every Premium feature (v2.1.1). */
  is_vip: boolean;
  /** FOUNDER 100 number (1-100) and the end of its free Premium month (v2.7.0). */
  founder_number: number | null;
  founder_until: string | null;
}

export class ProfileError extends Error {
  constructor(public code: 'signed_out' | 'not_configured' | 'table_missing' | 'failed', message: string) {
    super(message);
  }
}

const TIERS: Tier[] = ['free', 'basic', 'standard', 'premium'];
const asTier = (v: unknown): Tier => (TIERS.includes(v as Tier) ? (v as Tier) : 'free');

/** Package still running (no end date = until cancelled). Admins and VIP / Tester always count as Premium. */
const founderActive = (p: Profile) => Boolean(p.founder_until && new Date(p.founder_until).getTime() > Date.now());
export const isActive = (p: Profile) =>
  p.is_admin || p.is_vip || founderActive(p) ||
  (p.subscription_tier !== 'free' && (!p.subscription_expires_at || new Date(p.subscription_expires_at).getTime() > Date.now()));
export const effectiveTier = (p: Profile): Tier => (p.is_admin || p.is_vip || (founderActive(p) && p.subscription_tier !== 'premium') ? 'premium' : isActive(p) ? p.subscription_tier : 'free');

/**
 * VIP / Tester flag (public.user_flags, RLS: a user reads only their own row). Fail-closed: any
 * error (table missing, network) means no flag.
 */
async function readVipFlag(sb: NonNullable<ReturnType<typeof supabase>>, userId: string): Promise<boolean> {
  try {
    const { data, error } = await sb.from('user_flags').select('vip,tester').eq('user_id', userId).maybeSingle();
    if (error || !data) return false;
    const row = data as { vip?: unknown; tester?: unknown };
    return row.vip === true || row.tester === true;
  } catch {
    return false;
  }
}

let cache: { userId: string; at: number; profile: Profile } | null = null;
export const clearProfileCache = () => {
  cache = null;
};

/** Own profile row. Creates it when the sign-up trigger hasn't (older accounts). */
export async function getProfile(force = false): Promise<Profile> {
  const sb = supabase();
  if (!sb) throw new ProfileError('not_configured', 'Supabase is not configured');
  const { data: auth } = await sb.auth.getSession();
  const user = auth.session?.user;
  if (!user) throw new ProfileError('signed_out', 'Not signed in');
  if (!force && cache && cache.userId === user.id && Date.now() - cache.at < 30_000) return cache.profile;

  let { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (!error && !data) {
    // No row yet: insert our own (RLS allows exactly this row; tier / admin keep their defaults).
    const ins = await sb.from('profiles').insert({ id: user.id, email: user.email ?? null }).select('*').maybeSingle();
    data = ins.data;
    error = ins.error;
  }
  if (error) {
    const missing = error.code === 'PGRST205' || error.code === '42P01';
    throw new ProfileError(missing ? 'table_missing' : 'failed', error.message);
  }
  const row = (data ?? {}) as Record<string, unknown>;
  const [isVip, founder] = await Promise.all([readVipFlag(sb, user.id), readFounder(sb, user.id)]);
  const profile: Profile = {
    id: user.id,
    email: (row.email as string | null) ?? user.email ?? null,
    riot_id: (row.riot_id as string | null) ?? null,
    riot_platform: (row.riot_platform as string | null) ?? null,
    subscription_tier: asTier(row.subscription_tier),
    subscription_expires_at: (row.subscription_expires_at as string | null) ?? null,
    is_admin: row.is_admin === true,
    is_vip: isVip,
    founder_number: founder?.number ?? null,
    founder_until: founder?.proUntil ?? null,
  };
  cache = { userId: user.id, at: Date.now(), profile };
  return profile;
}

/** Link the Riot ID to the profile (the only columns the app may change). */
export async function saveRiotId(riotId: string, platform: string | null): Promise<Profile> {
  const sb = supabase();
  if (!sb) throw new ProfileError('not_configured', 'Supabase is not configured');
  const { data: auth } = await sb.auth.getSession();
  const user = auth.session?.user;
  if (!user) throw new ProfileError('signed_out', 'Not signed in');
  // A link that does not know the server must not wipe the saved one, unless it is another Riot account.
  const old = platform === null ? (await getProfile(true)).riot_id?.toLowerCase() : null;
  const keep = platform === null && (!old || old === riotId.toLowerCase());
  const { error } = await sb.from('profiles').update(keep ? { riot_id: riotId } : { riot_id: riotId, riot_platform: platform }).eq('id', user.id);
  if (error) throw new ProfileError(error.code === 'PGRST205' ? 'table_missing' : 'failed', error.message);
  cache = null;
  return getProfile(true);
}
