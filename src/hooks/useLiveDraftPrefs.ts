import { useCallback, useState } from 'react';

const KEY = 'riftsense:draft:prefs:v1';

interface Prefs {
  /** Champion ids (LCU keys), max 4. */
  favorites: number[];
  queue: string;
  /** Which parts "Live Sync" / Import pushes to the client. */
  sync: { runes: boolean; spells: boolean; items: boolean };
  /** Live Draft layout: scouting grid + builds on one page, or separate Scouting | Builds tabs. */
  layout: 'combined' | 'tabs';
}
const DEFAULTS: Prefs = { favorites: [], queue: 'ranked-solo', sync: { runes: true, spells: true, items: true }, layout: 'combined' };

function read(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<Prefs>;
    return {
      favorites: Array.isArray(p.favorites) ? p.favorites.filter((n) => typeof n === 'number').slice(0, 4) : [],
      queue: typeof p.queue === 'string' ? p.queue : DEFAULTS.queue,
      sync: { ...DEFAULTS.sync, ...(p.sync ?? {}) },
      layout: p.layout === 'tabs' ? 'tabs' : 'combined',
    };
  } catch {
    return DEFAULTS;
  }
}

/** Live Draft preferences, persisted locally (storage failures just mean they reset next launch). */
export function useLiveDraftPrefs() {
  const [prefs, setPrefs] = useState<Prefs>(read);

  const update = useCallback((fn: (p: Prefs) => Prefs) => {
    setPrefs((prev) => {
      const next = fn(prev);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  return {
    prefs,
    toggleFavorite: (id: number) =>
      update((p) => ({ ...p, favorites: p.favorites.includes(id) ? p.favorites.filter((x) => x !== id) : [...p.favorites, id].slice(-4) })),
    setQueue: (queue: string) => update((p) => ({ ...p, queue })),
    setLayout: (layout: Prefs['layout']) => update((p) => ({ ...p, layout })),
    setSync: (part: 'runes' | 'spells' | 'items', on: boolean) => update((p) => ({ ...p, sync: { ...p.sync, [part]: on } })),
  };
}
