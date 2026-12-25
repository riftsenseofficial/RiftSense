import { useEffect, useState, useSyncExternalStore } from 'react';
import type { User } from '@supabase/supabase-js';
import { coachConfigured } from '../coach/config';
import { emitAccessChanged } from '../coach/paywall';
import { clearProfileCache, saveRiotId } from '../coach/profile';
import { getSession, onAuthChange, supabase } from '../coach/supabase';
import type { GameId } from '../types';

/**
 * v3.0 client flow: Login -> pick a game -> link the Riot account for that game -> that game's
 * dashboard. The same for every game: each game keeps its own Riot link, so switching to a game
 * that isn't linked yet shows the link step for it first.
 *
 * Login is the existing Supabase Auth session (src/coach/supabase.ts). The chosen game and the
 * per-game Riot links are remembered on this PC (localStorage, keyed by the Supabase user id), so
 * the next start opens straight on the dashboard.
 */

// ------------------------------------------------------------------ session

export type SessionState = { status: 'loading' } | { status: 'signed_out' } | { status: 'signed_in'; user: User | null };

/** Supabase session of this window. Without a configured Supabase the client opens without login. */
export function useSessionState(): SessionState {
  const [state, setState] = useState<SessionState>(() =>
    coachConfigured ? { status: 'loading' } : { status: 'signed_in', user: null },
  );
  useEffect(() => {
    if (!coachConfigured) return;
    let alive = true;
    void getSession().then((s) => {
      if (alive) setState(s ? { status: 'signed_in', user: s.user } : { status: 'signed_out' });
    });
    const off = onAuthChange((s) => setState(s ? { status: 'signed_in', user: s.user } : { status: 'signed_out' }));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return state;
}

/** Sign out of RiftSense in every window; the client returns to the login screen. */
export async function signOutClient(): Promise<void> {
  const sb = supabase();
  if (sb) await sb.auth.signOut().catch(() => undefined);
  clearProfileCache();
  emitAccessChanged();
}

// ------------------------------------------------------------------ tiny persisted store

const GAME_KEY = 'riftsense:active-game';
const LINKS_KEY = 'riftsense:riot-links';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === GAME_KEY || e.key === LINKS_KEY) l();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage disabled: the choice lasts until the window closes */
  }
  notify();
}

// ------------------------------------------------------------------ active game

const PLAYABLE: GameId[] = ['lol', 'valorant', 'tft'];
const isPlayable = (v: unknown): v is GameId => PLAYABLE.includes(v as GameId);

let memoryGame: GameId | null = null;
function currentGame(): GameId | null {
  const v = read(GAME_KEY);
  return isPlayable(v) ? v : memoryGame;
}

export function useActiveGame(): GameId | null {
  return useSyncExternalStore(subscribe, currentGame, () => null);
}

/** Pick the game (null = back to the game picker). */
export function setActiveGame(game: GameId | null) {
  memoryGame = game;
  write(GAME_KEY, game);
}

// ------------------------------------------------------------------ per-game Riot links

export type Region = 'EUNE' | 'EUW' | 'NA' | 'EU' | 'TR' | 'KR';

export interface RiotLink {
  riotId: string;
  region: Region;
  /** 'client' = read from the running League client, 'manual' = typed Name#TAG. */
  source: 'client' | 'manual';
  at: string;
}

type LinkMap = Record<string, Partial<Record<GameId, RiotLink>>>;
/** Signed out / no Supabase: links are kept under this key. */
const LOCAL_USER = 'local';

let linksRaw: string | null = null;
let linksCache: LinkMap = {};
function allLinks(): LinkMap {
  const raw = read(LINKS_KEY);
  if (raw !== linksRaw) {
    linksRaw = raw;
    try {
      const parsed = raw ? (JSON.parse(raw) as unknown) : {};
      linksCache = parsed && typeof parsed === 'object' ? (parsed as LinkMap) : {};
    } catch {
      linksCache = {};
    }
  }
  return linksCache;
}

export function getRiotLink(userId: string | null | undefined, game: GameId): RiotLink | null {
  return allLinks()[userId ?? LOCAL_USER]?.[game] ?? null;
}

export function useRiotLink(userId: string | null | undefined, game: GameId | null): RiotLink | null {
  const links = useSyncExternalStore(subscribe, allLinks, () => ({}) as LinkMap);
  return game ? (links[userId ?? LOCAL_USER]?.[game] ?? null) : null;
}

/** Riot ID typed as "Name#TAG" (3-16 character name, 2-5 character tag). */
export const RIOT_ID_RE = /^[^#]{3,16}#[A-Za-z0-9]{2,5}$/;
export const normRiotId = (v: string) => v.trim().replace(/\s*#\s*/, '#');

export const REGION_PLATFORM: Partial<Record<Region, string>> = { EUNE: 'eun1', EUW: 'euw1', NA: 'na1', TR: 'tr1', KR: 'kr' };

/**
 * Link a Riot account to one game. Saved on this PC at once; for League of Legends and TFT (same
 * League account) the Riot ID also goes to the RiftSense profile in Supabase, like the automatic
 * link from the League client does (src/coach/useAccountBoot.ts). A failed upload never blocks.
 */
export async function linkRiotAccount(userId: string | null | undefined, game: GameId, riotId: string, region: Region, source: RiotLink['source']): Promise<RiotLink> {
  const link: RiotLink = { riotId: normRiotId(riotId), region, source, at: new Date().toISOString() };
  const map = { ...allLinks() };
  const key = userId ?? LOCAL_USER;
  map[key] = { ...(map[key] ?? {}), [game]: link };
  write(LINKS_KEY, JSON.stringify(map));
  if (userId && (game === 'lol' || game === 'tft')) {
    await saveRiotId(link.riotId, REGION_PLATFORM[region] ?? null).catch(() => undefined);
  }
  return link;
}

/** Remove the link of one game (Settings > "Disconnect"); the game asks for it again next time. */
export function unlinkRiotAccount(userId: string | null | undefined, game: GameId) {
  const map = { ...allLinks() };
  const key = userId ?? LOCAL_USER;
  if (!map[key]?.[game]) return;
  const next = { ...map[key] };
  delete next[game];
  map[key] = next;
  write(LINKS_KEY, JSON.stringify(map));
}

/** Regions offered per game (VALORANT uses its own shards). */
export const REGIONS: Record<'lol' | 'valorant' | 'tft', Region[]> = {
  lol: ['EUNE', 'EUW', 'NA', 'TR', 'KR'],
  tft: ['EUNE', 'EUW', 'NA', 'TR', 'KR'],
  valorant: ['EU', 'NA', 'KR'],
};
