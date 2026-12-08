import { useSyncExternalStore } from 'react';
import type { Component } from '../data/tftItems';

/**
 * "Open this search result": set by the title bar search, consumed by the page that shows it.
 * `token` changes on every request so picking the same result twice still re-opens it. A consumer
 * calls `consumeSearchNav` once it has acted, so revisiting a tab later doesn't replay the jump.
 */
export type SearchTarget =
  | { kind: 'champion'; slug: string }
  | { kind: 'lol-item'; name: string }
  | { kind: 'tft-comp'; id: string }
  | { kind: 'tft-unit'; name: string }
  | { kind: 'tft-item'; components: [Component, Component] }
  | { kind: 'tft-tiers' };

export interface PlayerQuery {
  gameName: string;
  tagLine: string;
  /** v2.3.0: region picked next to the search box (euw1, na1...). Only a hint: the account's real region wins. */
  platform?: string;
}

export interface SearchNav {
  target: SearchTarget | null;
  token: number;
  /** The last player looked up: what the Player view shows (also on Back / Forward). */
  player: PlayerQuery | null;
  playerToken: number;
}

const PLAYER_KEY = 'riftsense:player';
function savedPlayer(): PlayerQuery | null {
  try {
    const raw = localStorage.getItem(PLAYER_KEY);
    const p = raw ? (JSON.parse(raw) as Partial<PlayerQuery>) : null;
    return p && typeof p.gameName === 'string' && typeof p.tagLine === 'string'
      ? { gameName: p.gameName, tagLine: p.tagLine, ...(typeof p.platform === 'string' ? { platform: p.platform } : {}) }
      : null;
  } catch {
    return null;
  }
}

// The last looked-up player survives a reload, so the Player page can reopen it.
let current: SearchNav = { target: null, token: 0, player: savedPlayer(), playerToken: 0 };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const useSearchNav = (): SearchNav =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );

export function openSearchTarget(target: SearchTarget): void {
  current = { ...current, target, token: current.token + 1 };
  emit();
}

/** Called by the page that handled `target`, so it isn't replayed when the page mounts again. */
export function consumeSearchNav(kind: SearchTarget['kind'] | SearchTarget['kind'][]): void {
  const kinds = Array.isArray(kind) ? kind : [kind];
  if (current.target && kinds.includes(current.target.kind)) {
    current = { ...current, target: null };
    emit();
  }
}

export function openPlayer(player: PlayerQuery): void {
  current = { ...current, player, playerToken: current.playerToken + 1 };
  try {
    localStorage.setItem(PLAYER_KEY, JSON.stringify(player));
  } catch {
    /* ignore */
  }
  emit();
}

/** "Name#Tag" (also "Name #Tag", "Name# Tag") -> parts. null when it isn't a Riot ID. */
export function parseRiotId(raw: string): PlayerQuery | null {
  const i = raw.lastIndexOf('#');
  if (i <= 0) return null;
  const gameName = raw.slice(0, i).trim();
  const tagLine = raw.slice(i + 1).trim();
  // Riot ID rules: game name 3-16 chars, tag 3-5 alphanumerics. Be lenient on the name length.
  if (!gameName || gameName.length > 16 || !/^[\p{L}\p{N}]{2,5}$/u.test(tagLine)) return null;
  return { gameName, tagLine };
}
