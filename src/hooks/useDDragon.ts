import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  STAT_SHARDS,
  championIconUrl,
  getDDragonState,
  initDDragon,
  itemIconUrl,
  retryDDragon,
  runeIconUrl,
  spellIconUrl,
  statShardIconUrls,
  subscribeDDragon,
} from '../services/ddragon';
import type {
  DDragonData,
  DDragonStatus,
  ResolvedChampion,
  ResolvedItem,
  ResolvedPerk,
  ResolvedSpell,
  ResolvedStyle,
} from '../types/ddragon';

interface PerkIndex {
  perks: Map<number, ResolvedPerk>;
  styles: Map<number, ResolvedStyle>;
}

/** Built once per downloaded dataset, shared by every component. */
const indexCache = new WeakMap<DDragonData, PerkIndex>();

function perkIndex(data: DDragonData): PerkIndex {
  const hit = indexCache.get(data);
  if (hit) return hit;
  const perks = new Map<number, ResolvedPerk>();
  const styles = new Map<number, ResolvedStyle>();
  for (const s of data.styles) {
    styles.set(s.id, { ...s, iconUrl: runeIconUrl(s.icon) });
    for (const slot of s.slots) {
      for (const p of slot) perks.set(p.id, { ...p, styleId: s.id, iconUrl: runeIconUrl(p.icon) });
    }
  }
  const idx = { perks, styles };
  indexCache.set(data, idx);
  return idx;
}

export interface DDragon {
  status: DDragonStatus;
  ready: boolean;
  version: string | null;
  error: string | null;
  retry: () => void;

  /** Numeric champion id (LCU `championId`) -> name, title, tags, icon. Undefined while loading / unknown / 0. */
  champion: (id: number | null | undefined) => ResolvedChampion | undefined;
  item: (id: number | null | undefined) => ResolvedItem | undefined;
  spell: (id: number | null | undefined) => ResolvedSpell | undefined;
  perk: (id: number | null | undefined) => ResolvedPerk | undefined;
  style: (id: number | null | undefined) => ResolvedStyle | undefined;

  /** Look a champion up by its Data Dragon slug ("Galio", "MissFortune"). */
  championBySlug: (slug: string) => ResolvedChampion | undefined;
  /** Every champion in the current patch. */
  allChampions: () => ResolvedChampion[];

  /** Always returns something printable: real name, or "Champion 266" while data is missing. */
  championName: (id: number | null | undefined) => string;
  /** Icon URL for a rune (perk) id OR a stat-shard id (5001...): every selectedPerkIds entry has one. */
  perkIcon: (id: number | null | undefined) => string | undefined;
  /** Name for a stat shard id (5008...) or a perk id. */
  perkName: (id: number) => string;
}

/**
 * Resolve numeric ids from the LCU into names and icons, anywhere in the app:
 *
 *   const dd = useDDragon();
 *   dd.champion(member.championId)?.iconUrl
 *   dd.item(3157)?.name
 *
 * Data is loaded once (cache first, network in the background) and shared by all callers.
 */
export function useDDragon(): DDragon {
  const state = useSyncExternalStore(subscribeDDragon, getDDragonState, getDDragonState);

  useEffect(() => {
    void initDDragon();
  }, []);

  return useMemo<DDragon>(() => {
    const data = state.data;
    const version = data?.version ?? null;

    const champion: DDragon['champion'] = (id) => {
      if (!data || !version || !id) return undefined;
      const c = data.champions[id];
      return c ? { ...c, iconUrl: championIconUrl(version, c.icon) } : undefined;
    };
    let all: ResolvedChampion[] | undefined;
    const allChampions = (): ResolvedChampion[] => {
      if (!data || !version) return [];
      all ??= Object.values(data.champions).map((c) => ({ ...c, iconUrl: championIconUrl(version, c.icon) }));
      return all;
    };
    let bySlug: Map<string, ResolvedChampion> | undefined;
    const championBySlug: DDragon['championBySlug'] = (slug) => {
      bySlug ??= new Map(allChampions().map((c) => [c.id, c]));
      return bySlug.get(slug);
    };
    const item: DDragon['item'] = (id) => {
      if (!data || !version || !id) return undefined;
      const it = data.items[id];
      return it ? { ...it, iconUrl: itemIconUrl(version, it.icon) } : undefined;
    };
    const spell: DDragon['spell'] = (id) => {
      if (!data || !version || !id) return undefined;
      const s = data.spells[id];
      return s ? { ...s, iconUrl: spellIconUrl(version, s.icon) } : undefined;
    };
    const perk: DDragon['perk'] = (id) => (data && id ? perkIndex(data).perks.get(id) : undefined);
    const style: DDragon['style'] = (id) => (data && id ? perkIndex(data).styles.get(id) : undefined);

    return {
      status: state.status,
      ready: state.status === 'ready',
      version,
      error: state.error,
      retry: () => void retryDDragon(),
      champion,
      championBySlug,
      allChampions,
      item,
      spell,
      perk,
      style,
      perkIcon: (id) => (id ? (perk(id)?.iconUrl ?? statShardIconUrls(id)[0]) : undefined),
      championName: (id) => champion(id)?.name ?? (id ? `Champion ${id}` : 'None'),
      perkName: (id) => STAT_SHARDS[id] ?? perk(id)?.name ?? `Rune ${id}`,
    };
  }, [state]);
}
