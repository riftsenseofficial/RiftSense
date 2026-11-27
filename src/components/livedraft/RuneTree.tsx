import { useDDragon } from '../../hooks/useDDragon';
import { DEFAULT_SHARD_SLOTS } from '../../engine/buildGenerator';
import { runeIconUrl, statShardIconUrl } from '../../services/ddragon';
import type { Build } from '../../types/build';
import { cx } from '../../lib/cx';

const TREE_COLOR: Record<number, string> = { 8000: '#C8AA6E', 8100: '#E04F4F', 8200: '#8B6CF6', 8400: '#4CAF6A', 8300: '#3DB5C4' };

function Dot({ src, name, size, on, color }: { src?: string; name: string; size: number; on: boolean; color: string }) {
  return (
    <span
      title={name}
      className={cx('relative inline-flex shrink-0 items-center justify-center rounded-full bg-[#20242E] transition', on ? 'opacity-100' : 'opacity-30 grayscale')}
      style={{ width: size, height: size, boxShadow: on ? `0 0 0 2px ${color}, 0 0 16px ${color}88` : 'inset 0 0 0 1px #2A2F3D' }}
    >
      {src && <img src={src} alt={name} width={size} height={size} draggable={false} loading="lazy" className="h-full w-full rounded-full object-cover p-[2px]" />}
    </span>
  );
}

/**
 * The in-game rune page, drawn: primary tree (keystone row + 3 rows), secondary tree (3 rows,
 * 2 picks) and the 3 stat-shard rows, with the build's choices lit up. Official Data Dragon art.
 */
export default function RuneTree({ build, shardSlots }: { build: Build; shardSlots: number[][] | null }) {
  const dd = useDDragon();
  const perks = build.runes.selectedPerkIds;
  const primary = dd.style(build.runes.primaryStyleId);
  const secondary = dd.style(build.runes.subStyleId);
  const pColor = TREE_COLOR[build.runes.primaryStyleId] ?? '#10B981';
  const sColor = TREE_COLOR[build.runes.subStyleId] ?? '#10B981';
  const picked = new Set(perks.slice(0, 6));
  const shards = shardSlots && shardSlots.length >= 3 ? shardSlots : DEFAULT_SHARD_SLOTS;

  return (
    <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-6">
      {/* Primary */}
      <div className="flex flex-col items-center gap-3.5">
        <div className="flex items-center gap-2 text-[12px] font-semibold" style={{ color: pColor }}>
          {primary && <img src={primary.iconUrl} alt="" width={18} height={18} />}
          {primary?.name ?? 'Primary'}
        </div>
        {primary?.slots.map((row, ri) => (
          <div key={ri} className="flex justify-center gap-4">
            {row.map((p) => (
              <Dot key={p.id} src={runeIconUrl(p.icon)} name={p.name} size={ri === 0 ? 54 : 38} on={picked.has(p.id)} color={pColor} />
            ))}
          </div>
        ))}
      </div>

      {/* Secondary + shards */}
      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-2 text-[12px] font-semibold" style={{ color: sColor }}>
          {secondary && <img src={secondary.iconUrl} alt="" width={18} height={18} />}
          {secondary?.name ?? 'Secondary'}
        </div>
        {secondary?.slots.slice(1).map((row, ri) => (
          <div key={ri} className="flex justify-center gap-3.5">
            {row.map((p) => (
              <Dot key={p.id} src={runeIconUrl(p.icon)} name={p.name} size={34} on={picked.has(p.id)} color={sColor} />
            ))}
          </div>
        ))}
        <div className="mt-2 flex flex-col items-center gap-2" aria-label="Stat shards">
          {shards.slice(0, 3).map((row, ri) => (
            <div key={ri} className="flex justify-center gap-3">
              {row.map((id) => (
                <Dot key={id} src={statShardIconUrl(id)} name={dd.perkName(id)} size={22} on={perks[6 + ri] === id} color="#10B981" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
