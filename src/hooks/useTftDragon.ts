import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { COMPONENTS, ITEM_BY_ID, type Component } from '../data/tftItems';
import { getTftState, initTftDragon, subscribeTft, tftChampionIconUrl, tftItemIconUrl } from '../services/ddragon';
import type { DdTftData } from '../types/ddragon';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface Index {
  unitsByName: Map<string, { name: string; iconUrl: string }>;
  itemsByName: Map<string, { name: string; iconUrl: string }>;
}
const cache = new WeakMap<DdTftData, Index>();

function indexOf(data: DdTftData): Index {
  const hit = cache.get(data);
  if (hit) return hit;
  const unitsByName = new Map<string, { name: string; iconUrl: string }>();
  for (const u of Object.values(data.units)) {
    unitsByName.set(norm(u.name), { name: u.name, iconUrl: tftChampionIconUrl(data.version, u.icon) });
  }
  const itemsByName = new Map<string, { name: string; iconUrl: string }>();
  for (const i of Object.values(data.items)) {
    itemsByName.set(norm(i.name), { name: i.name, iconUrl: tftItemIconUrl(data.version, i.icon) });
  }
  const idx = { unitsByName, itemsByName };
  cache.set(data, idx);
  return idx;
}

export interface TftDragon {
  ready: boolean;
  /** Official portrait URL for a unit name ("Jinx"), undefined when the current set has no such unit. */
  unitIcon: (name: string) => string | undefined;
  /** Icon for a completed item by OUR item id ("infinity-edge"). */
  itemIcon: (id: string) => string | undefined;
  /** Icon for a basic component ("BF", "ROD"...). */
  componentIcon: (id: Component) => string | undefined;
}

/**
 * Official Data Dragon TFT icons. Units and items are matched by (normalized) name, because
 * Riot's ids carry the set number and change every set. Anything unmatched returns undefined and
 * the UI shows a neutral tile instead of a made-up image.
 */
export function useTftDragon(): TftDragon {
  const state = useSyncExternalStore(subscribeTft, getTftState, getTftState);
  useEffect(() => {
    void initTftDragon();
  }, []);

  return useMemo<TftDragon>(() => {
    const data = state.data;
    if (!data) return { ready: false, unitIcon: () => undefined, itemIcon: () => undefined, componentIcon: () => undefined };
    const idx = indexOf(data);
    return {
      ready: true,
      unitIcon: (name) => idx.unitsByName.get(norm(name))?.iconUrl,
      itemIcon: (id) => {
        const item = ITEM_BY_ID[id];
        return item ? idx.itemsByName.get(norm(item.name))?.iconUrl : undefined;
      },
      componentIcon: (id) => {
        const c = COMPONENTS.find((x) => x.id === id);
        return c ? idx.itemsByName.get(norm(c.name))?.iconUrl : undefined;
      },
    };
  }, [state]);
}
