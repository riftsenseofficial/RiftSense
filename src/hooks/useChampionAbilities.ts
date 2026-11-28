import { useEffect, useState } from 'react';
import { getChampionDetail, passiveIconUrl, spellIconUrl } from '../services/ddragon';
import type { DdChampionDetail } from '../types/ddragon';
import { useDDragon } from './useDDragon';

/** Official ability icons (Q/W/E/R + passive) for a champion slug. `icon(slot)` is undefined until loaded / offline. */
export function useChampionAbilities(slug: string | undefined) {
  const dd = useDDragon();
  const [detail, setDetail] = useState<DdChampionDetail | null>(null);

  useEffect(() => {
    let alive = true;
    setDetail(null);
    if (slug && dd.ready) void getChampionDetail(slug).then((d) => alive && setDetail(d));
    return () => {
      alive = false;
    };
  }, [slug, dd.ready, dd.version]);

  const find = (slot: string) => detail?.abilities.find((a) => a.slot === slot);
  return {
    loaded: detail !== null,
    name: (slot: string) => find(slot)?.name,
    /** Data Dragon max rank of Q/W/E/R; undefined until loaded. */
    maxRank: (slot: string) => find(slot)?.maxRank,
    icon: (slot: string) => {
      const a = find(slot);
      if (!a || !dd.version) return undefined;
      return slot === 'P' ? passiveIconUrl(dd.version, a.icon) : spellIconUrl(dd.version, a.icon);
    },
  };
}
