import type { User } from '@supabase/supabase-js';
import { readLocal, updateLocal } from '../lib/localDb';
import { sendWelcomeEmail } from './api';
import { emitAccessChanged } from './paywall';
import { supabase } from './supabase';

/**
 * v2.5.0 "Personalizuj svoje okruženje": the one-time profile asked right after the first sign-in
 * (replaces the old blocking "2. Poveži Riot nalog" step).
 *
 * Two stores, local first:
 *   1. Local database (src/lib/localDb.ts, collection `profiles`, keyed by Supabase user id) – read
 *      instantly, works offline or while the server sleeps.
 *   2. Supabase `public.user_profiles` (supabase/migrations/20261209_user_profiles.sql, RLS: own row).
 *      A profile saved while offline (or before the table exists) stays `synced: false` and is sent
 *      again on the next start (syncPendingProfile).
 */

export type GameId = 'lol' | 'tft' | 'valorant' | 'cs2';
export type ServerId = 'EUNE' | 'EUW' | 'NA';

export const GAMES: { id: GameId; label: string }[] = [
  { id: 'lol', label: 'League of Legends' },
  { id: 'tft', label: 'Teamfight Tactics' },
  { id: 'valorant', label: 'VALORANT' },
  { id: 'cs2', label: 'CS2' },
];
export const SERVERS: ServerId[] = ['EUNE', 'EUW', 'NA'];
/** Primary server -> Riot platform id used by the rest of the app. */
export const SERVER_PLATFORM: Record<ServerId, string> = { EUNE: 'eun1', EUW: 'euw1', NA: 'na1' };

export interface UserProfile {
  id: string;
  email: string | null;
  full_name: string;
  /** YYYY-MM-DD */
  birth_date: string | null;
  games: GameId[];
  primary_server: ServerId | null;
  promo_code: string | null;
  marketing_opt_in: boolean;
  /** Name#TAG: from the League client automatically, or typed in the header. */
  riot_id: string | null;
  onboarded_at: string | null;
  updated_at: string;
  /** false = not in Supabase yet (offline, or the table is missing). Local only. */
  synced?: boolean;
}

export type ProfileInput = Pick<UserProfile, 'full_name' | 'birth_date' | 'games' | 'primary_server' | 'promo_code' | 'marketing_opt_in'>;

type ProfileMap = Record<string, UserProfile>;
interface Preferences {
  lastUserId?: string;
  games?: GameId[];
  primaryServer?: ServerId | null;
}

const TABLE = 'user_profiles';
const REMOTE_COLUMNS = ['id', 'email', 'full_name', 'birth_date', 'games', 'primary_server', 'promo_code', 'marketing_opt_in', 'riot_id', 'onboarded_at'] as const;

const isGame = (v: unknown): v is GameId => GAMES.some((g) => g.id === v);
const isServer = (v: unknown): v is ServerId => SERVERS.includes(v as ServerId);

function clean(row: Record<string, unknown>, fallback: { id: string; email: string | null }): UserProfile {
  return {
    id: fallback.id,
    email: (row.email as string | null) ?? fallback.email,
    full_name: typeof row.full_name === 'string' ? row.full_name : '',
    birth_date: typeof row.birth_date === 'string' ? row.birth_date.slice(0, 10) : null,
    games: Array.isArray(row.games) ? row.games.filter(isGame) : [],
    primary_server: isServer(row.primary_server) ? row.primary_server : null,
    promo_code: typeof row.promo_code === 'string' && row.promo_code ? row.promo_code : null,
    marketing_opt_in: row.marketing_opt_in === true,
    riot_id: typeof row.riot_id === 'string' && row.riot_id ? row.riot_id : null,
    onboarded_at: typeof row.onboarded_at === 'string' ? row.onboarded_at : null,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
    synced: row.synced === false ? false : true,
  };
}

const remoteRow = (p: UserProfile) => Object.fromEntries(REMOTE_COLUMNS.map((k) => [k, p[k]]));

async function localProfile(userId: string): Promise<UserProfile | null> {
  const all = await readLocal<ProfileMap>('profiles');
  return all && typeof all === 'object' ? (all[userId] ?? null) : null;
}

async function storeLocal(p: UserProfile): Promise<void> {
  await updateLocal<ProfileMap>('profiles', (prev) => ({ ...(prev && typeof prev === 'object' ? prev : {}), [p.id]: p }));
  await updateLocal<Preferences>('preferences', (prev) => ({ ...(prev ?? {}), lastUserId: p.id, games: p.games, primaryServer: p.primary_server }));
}

type RemoteResult = { status: 'ok'; profile: UserProfile | null } | { status: 'missing_table' } | { status: 'error'; message: string };

async function readRemote(user: User): Promise<RemoteResult> {
  const sb = supabase();
  if (!sb) return { status: 'error', message: 'not_configured' };
  try {
    const { data, error } = await sb.from(TABLE).select('*').eq('id', user.id).maybeSingle();
    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01') return { status: 'missing_table' };
      return { status: 'error', message: error.message };
    }
    return { status: 'ok', profile: data ? clean(data as Record<string, unknown>, { id: user.id, email: user.email ?? null }) : null };
  } catch (e) {
    return { status: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}

async function writeRemote(p: UserProfile): Promise<boolean> {
  const sb = supabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from(TABLE).upsert(remoteRow(p), { onConflict: 'id' });
    if (error) console.warn('[profile] user_profiles upsert failed', error.code, error.message);
    return !error;
  } catch (e) {
    console.warn('[profile] user_profiles upsert failed', e);
    return false;
  }
}

/**
 * The signed-in user's profile: local copy first, refreshed from Supabase when reachable (the newer
 * one wins). null = no profile anywhere yet -> show "Personalizuj svoje okruženje".
 */
export async function loadUserProfile(user: User): Promise<UserProfile | null> {
  const local = await localProfile(user.id);
  const remote = await readRemote(user);
  if (remote.status === 'ok' && remote.profile) {
    const newer = !local || local.synced !== false || new Date(remote.profile.updated_at) >= new Date(local.updated_at);
    if (newer) {
      const merged = { ...remote.profile, riot_id: remote.profile.riot_id ?? local?.riot_id ?? null, synced: true };
      await storeLocal(merged);
      return merged;
    }
  }
  return local;
}

export const isOnboarded = (p: UserProfile | null): boolean => Boolean(p?.onboarded_at);

/** Saves the "Personalizuj svoje okruženje" form: local database at once, then Supabase; welcome e-mail the first time. */
export async function saveUserProfile(user: User, input: ProfileInput): Promise<{ profile: UserProfile; synced: boolean }> {
  const prev = await localProfile(user.id);
  const first = !prev?.onboarded_at;
  const now = new Date().toISOString();
  const profile: UserProfile = {
    id: user.id,
    email: user.email ?? prev?.email ?? null,
    full_name: input.full_name.trim().slice(0, 120),
    birth_date: input.birth_date || null,
    games: input.games.filter(isGame),
    primary_server: input.primary_server,
    promo_code: input.promo_code ? input.promo_code.trim().toUpperCase().slice(0, 32) || null : null,
    marketing_opt_in: input.marketing_opt_in,
    riot_id: prev?.riot_id ?? null,
    onboarded_at: prev?.onboarded_at ?? now,
    updated_at: now,
    synced: false,
  };
  await storeLocal(profile);
  const synced = await writeRemote(profile);
  if (synced) await storeLocal({ ...profile, synced: true });
  if (first) void sendWelcomeEmail(profile.full_name).catch(() => undefined);
  emitAccessChanged();
  return { profile: { ...profile, synced }, synced };
}

/** A profile saved while offline: try Supabase again (called once on app start). */
export async function syncPendingProfile(): Promise<void> {
  const sb = supabase();
  if (!sb) return;
  const user = (await sb.auth.getSession().catch(() => null))?.data.session?.user;
  if (!user) return;
  const local = await localProfile(user.id);
  if (local && local.synced === false && (await writeRemote(local))) await storeLocal({ ...local, synced: true });
}

/**
 * Riot ID (Name#TAG) for the signed-in user: from the League client automatically, or typed in the
 * header. Saved locally + in user_profiles. Returns false when nobody is signed in.
 */
export async function saveProfileRiotId(riotId: string): Promise<boolean> {
  const sb = supabase();
  const user = sb ? (await sb.auth.getSession().catch(() => null))?.data.session?.user : null;
  if (!user) return false;
  const id = riotId.trim();
  const prev = await localProfile(user.id);
  if (prev?.riot_id === id) return true;
  const base: UserProfile = prev ?? clean({}, { id: user.id, email: user.email ?? null });
  const next: UserProfile = { ...base, riot_id: id || null, updated_at: new Date().toISOString(), synced: false };
  await storeLocal(next);
  // Only the riot_id column: never create a remote row with an empty profile (onboarding decides that).
  let synced = false;
  try {
    const { data, error } = await sb!.from(TABLE).update({ riot_id: next.riot_id }).eq('id', user.id).select('id');
    synced = !error && Array.isArray(data) && data.length > 0;
  } catch {
    /* offline: kept locally */
  }
  // Not onboarded yet: there is no remote row to update; the onboarding form sends the whole row later.
  // Onboarded but the update failed (offline): stays synced:false and syncPendingProfile retries.
  await storeLocal({ ...next, synced: synced || !next.onboarded_at });
  return true;
}

/** Riot ID saved for this user on this PC (header shows it when the League client is closed). */
export async function savedRiotId(userId: string): Promise<string | null> {
  return (await localProfile(userId))?.riot_id ?? null;
}
