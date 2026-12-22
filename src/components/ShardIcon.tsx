import { useEffect, useState } from 'react';
import { STAT_SHARD_SHORT, statShardIconUrls } from '../services/ddragon';
import { cx } from '../lib/cx';

/**
 * Stat-shard icon with fallbacks: CommunityDragon (client files), then Data Dragon, then a short
 * label ("AF", "HP"), so a shard is never drawn as an empty circle.
 */
export default function ShardIcon({ id, size, title, className }: { id: number; size: number; title?: string; className?: string }) {
  const urls = statShardIconUrls(id);
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [id]);
  const src = urls[i];
  return src ? (
    <img src={src} alt={title ?? ''} title={title} width={size} height={size} draggable={false} onError={() => setI((n) => n + 1)} className={cx('object-contain', className)} style={{ width: size, height: size }} />
  ) : (
    <span title={title} className={cx('flex items-center justify-center text-[10.5px] font-bold text-ink-body', className)} style={{ width: size, height: size }}>
      {STAT_SHARD_SHORT[id] ?? '?'}
    </span>
  );
}
