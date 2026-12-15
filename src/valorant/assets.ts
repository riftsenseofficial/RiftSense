import { useEffect, useState } from 'react';
import type { AbilitySlot } from './types';

/**
 * Agent portraits, ability icons, map art and weapon pictures for the VALORANT module, looked up
 * by name from the public valorant-api.com catalog (Riot's own game assets, like Data Dragon for
 * League). Cached on this PC for a week; every picture has a RiftSense fallback (monogram,
 * gradient), so the module looks complete offline too.
 */
export interface ValAssets {
  agents: Record<string, { icon: string; portrait: string; background?: string; abilities: Partial<Record<AbilitySlot, string>> }>;
  maps: Record<string, { splash: string; list: string; minimap?: string }>;
  weapons: Record<string, { icon: string }>;
}

const KEY = 'riftsense:val-assets:v1';
const TTL = 7 * 24 * 3_600_000;
const BASE = 'https://valorant-api.com/v1';
const empty: ValAssets = { agents: {}, maps: {}, weapons: {} };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const SLOT: Record<string, AbilitySlot> = { Ability1: 'Q', Ability2: 'E', Grenade: 'C', Ultimate: 'X' };

let cache: ValAssets = empty;
let loading: Promise<ValAssets> | null = null;
const listeners = new Set<(a: ValAssets) => void>();

function readSaved(): ValAssets | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { at: number; data: ValAssets } | null;
    return v && Date.now() - v.at < TTL ? v.data : null;
  } catch {
    return null;
  }
}

interface ApiAgent {
  displayName: string;
  displayIcon: string;
  fullPortrait?: string | null;
  background?: string | null;
  abilities: { slot: string; displayIcon: string | null }[];
}
interface ApiMap {
  displayName: string;
  splash: string;
  listViewIcon: string;
  displayIcon?: string | null;
}
interface ApiWeapon {
  displayName: string;
  displayIcon: string;
}

async function fetchAll(): Promise<ValAssets> {
  const get = async <T,>(path: string): Promise<T[]> => {
    const res = await fetch(`${BASE}${path}`);
    if (!res.ok) throw new Error(String(res.status));
    return ((await res.json()) as { data: T[] }).data;
  };
  const [agents, maps, weapons] = await Promise.all([
    get<ApiAgent>('/agents?isPlayableCharacter=true'),
    get<ApiMap>('/maps'),
    get<ApiWeapon>('/weapons'),
  ]);
  const out: ValAssets = { agents: {}, maps: {}, weapons: {} };
  for (const a of agents) {
    const abilities: Partial<Record<AbilitySlot, string>> = {};
    for (const ab of a.abilities) if (SLOT[ab.slot] && ab.displayIcon) abilities[SLOT[ab.slot]] = ab.displayIcon;
    out.agents[norm(a.displayName)] = { icon: a.displayIcon, portrait: a.fullPortrait ?? a.displayIcon, background: a.background ?? undefined, abilities };
  }
  for (const m of maps) if (m.splash) out.maps[norm(m.displayName)] = { splash: m.splash, list: m.listViewIcon, minimap: m.displayIcon ?? undefined };
  for (const w of weapons) out.weapons[norm(w.displayName)] = { icon: w.displayIcon };
  return out;
}

function ensure() {
  if (loading) return;
  const saved = readSaved();
  if (saved) {
    cache = saved;
    loading = Promise.resolve(saved);
    return;
  }
  loading = fetchAll()
    .then((data) => {
      cache = data;
      try {
        localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), data }));
      } catch {
        /* storage full: keep it in memory */
      }
      listeners.forEach((l) => l(data));
      return data;
    })
    .catch(() => {
      loading = null; // offline: fallbacks stay, try again next time a section opens
      return empty;
    });
}

export function useValAssets(): ValAssets {
  ensure();
  const [assets, setAssets] = useState(cache);
  useEffect(() => {
    if (assets !== cache) setAssets(cache);
    listeners.add(setAssets);
    return () => {
      listeners.delete(setAssets);
    };
  }, [assets]);
  return assets;
}
