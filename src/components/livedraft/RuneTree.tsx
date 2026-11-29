import type { ReactNode } from 'react';
import ShardIcon from '../ShardIcon';
import { useDDragon } from '../../hooks/useDDragon';
import { DEFAULT_SHARD_SLOTS } from '../../engine/buildGenerator';
import { runeIconUrl } from '../../services/ddragon';
import type { Build } from '../../types/build';
import { cx } from '../../lib/cx';
import { stripHtml } from './bits';

const TREE_COLOR: Record<number, string> = { 8000: '#C8AA6E', 8100: '#E04F4F', 8200: '#8B6CF6', 8400: '#4CAF6A', 8300: '#3DB5C4' };

/** Hover text of a rune: its name plus the short description from Data Dragon. */
const runeTip = (p: { name: string; shortDesc?: string }) => (p.shortDesc ? `${p.name}\n${stripHtml(p.shortDesc)}` : p.name);

function Dot({ name, size, on, color, children }: { name: string; size: number; on: boolean; color: string; children: ReactNode }) {
  return (
    <span
      title={name}
      className={cx('relative inline-flex shrink-0 items-center justify-center rounded-full bg-[#20242E] transition', on ? 'opacity-100' : 'opacity-30 grayscale')}
      style={{ width: size, height: size, boxShadow: on ? `0 0 0 2px ${color}, 0 0 12px ${color}88` : 'inset 0 0 0 1px #2A2F3D' }}
    >
      {children}
    </span>
  );
}

function RuneImg({ src, name, size }: { src?: string; name: string; size: number }) {
  return src ? <img src={src} alt={name} width={size} height={size} draggable={false} loading="lazy" className="h-full w-full rounded-full object-cover p-[2px]" /> : null;
}

/**
 * The in-game rune page, drawn: primary tree (keystone row + 3 rows), secondary tree (3 rows,
 * 2 picks) and the 3 stat-shard rows, with the build's choices lit up. Sizes fit the card at every
 * window width (the keystone row never sticks out of the card), shards sit in an even 3-column grid.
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
    <div className="grid grid-cols-2 gap-4 overflow-hidden px-1">
      {/* Primary */}
      <div className="flex min-w-0 flex-col items-center gap-3">
        <div className="flex items-center gap-2 text-[12px] font-semibold" style={{ color: pColor }}>
          {primary && <img src={primary.iconUrl} alt="" width={18} height={18} />}
          {primary?.name ?? 'Primary'}
        </div>
        {primary?.slots.map((row, ri) => (
          <div key={ri} className={cx('flex w-full flex-wrap justify-center', ri === 0 ? 'gap-2' : 'gap-3')}>
            {row.map((p) => {
              const size = ri === 0 ? (row.length >= 4 ? 40 : 46) : 34;
              return (
                <Dot key={p.id} name={runeTip(p)} size={size} on={picked.has(p.id)} color={pColor}>
                  <RuneImg src={runeIconUrl(p.icon)} name={p.name} size={size} />
                </Dot>
              );
            })}
          </div>
        ))}
      </div>

      {/* Secondary + shards */}
      <div className="flex min-w-0 flex-col items-center gap-3">
        <div className="flex items-center gap-2 text-[12px] font-semibold" style={{ color: sColor }}>
          {secondary && <img src={secondary.iconUrl} alt="" width={18} height={18} />}
          {secondary?.name ?? 'Secondary'}
        </div>
        {secondary?.slots.slice(1).map((row, ri) => (
          <div key={ri} className="flex w-full flex-wrap justify-center gap-3">
            {row.map((p) => (
              <Dot key={p.id} name={runeTip(p)} size={32} on={picked.has(p.id)} color={sColor}>
                <RuneImg src={runeIconUrl(p.icon)} name={p.name} size={32} />
              </Dot>
            ))}
          </div>
        ))}
        <div className="mt-2 grid grid-cols-3 justify-items-center gap-x-3 gap-y-2" aria-label="Stat shards">
          {shards.slice(0, 3).flatMap((row, ri) =>
            row.slice(0, 3).map((id, ci) => (
              <Dot key={`${ri}-${ci}-${id}`} name={dd.perkName(id)} size={24} on={perks[6 + ri] === id} color="#10B981">
                <ShardIcon id={id} size={18} title={dd.perkName(id)} />
              </Dot>
            )),
          )}
        </div>
      </div>
    </div>
  );
}
