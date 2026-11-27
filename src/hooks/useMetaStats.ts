import { useEffect, useState } from 'react';
import { loadMeta, sampleMeta, type MetaDataset } from '../services/metaStats';
import { useDDragon } from './useDDragon';

/**
 * Meta dataset for one rank filter. Starts with the instant sample, then swaps in the feed
 * (if one is configured). `reload()` re-reads the feed URL setting.
 */
export function useMetaStats(rankId: string) {
  const dd = useDDragon();
  const [data, setData] = useState<MetaDataset>(() => sampleMeta(rankId));
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const byKey = new Map(dd.allChampions().map((c) => [String(c.key), c.id]));
    const slugs = new Set(dd.allChampions().map((c) => c.id));
    void loadMeta(rankId, (v) => (typeof v === 'number' || /^\d+$/.test(v) ? byKey.get(String(v)) : slugs.has(v) ? v : undefined)).then((d) => {
      if (!alive) return;
      setData(d);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
    // allChampions() identity changes with the dataset; depend on readiness instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rankId, nonce, dd.ready, dd.version]);

  return { data, loading, reload: () => setNonce((n) => n + 1) };
}
