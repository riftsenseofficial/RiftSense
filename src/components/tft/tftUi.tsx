import { useState } from 'react';
import { COMPONENTS, ITEM_BY_ID, type Component } from '../../data/tftItems';
import type { Cost, Tier } from '../../engine/tftTypes';
import { useTftDragon } from '../../hooks/useTftDragon';
import { cx } from '../../lib/cx';

export const COST_COLOR: Record<Cost, string> = { 1: '#9CA3AF', 2: '#22C55E', 3: '#3B82F6', 4: '#A855F7', 5: '#F59E0B' };
const TIER_STYLE: Record<Tier, string> = {
  S: 'bg-[#F59E0B]/20 text-[#FBBF24] border-[#F59E0B]/50',
  A: 'bg-brand-primary/20 text-brand-soft border-brand-active/50',
  B: 'bg-white/10 text-ink-muted border-line',
};

export const TierBadge = ({ tier }: { tier: Tier }) => (
  <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border font-display text-[15px] font-extrabold', TIER_STYLE[tier])}>{tier}</span>
);

/**
 * Official Data Dragon image with a plain tinted tile underneath. The tile is all you ever see
 * while the image loads, offline, or for a name the current TFT set doesn't have: never letters.
 */
function TftImg({ src, alt, size, tint, frame, rounded = 'rounded-md', className }: { src?: string; alt: string; size: number; tint?: string; frame?: string; rounded?: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const show = src && failed !== src;
  return (
    <span
      title={alt}
      className={cx('relative inline-block shrink-0 overflow-hidden bg-obsidian-raised', rounded, className)}
      style={{ width: size, height: size, background: show ? undefined : tint ? `${tint}33` : undefined, borderColor: frame }}
    >
      {show && (
        <img
          src={src}
          alt={alt}
          width={size}
          height={size}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(src)}
          className="h-full w-full object-cover"
        />
      )}
    </span>
  );
}

/** Basic component (B.F. Sword, Chain Vest ...) with its official icon. */
export const ComponentChip = ({ id, size = 22 }: { id: Component; size?: number }) => {
  const tft = useTftDragon();
  const c = COMPONENTS.find((x) => x.id === id)!;
  return <TftImg src={tft.componentIcon(id)} alt={c.name} size={size} tint={c.color} />;
};

/** Completed item: its official icon. Falls back to the two component icons it is built from. */
export const ItemChip = ({ id, size = 26 }: { id: string; size?: number }) => {
  const tft = useTftDragon();
  const item = ITEM_BY_ID[id];
  if (!item) return null;
  const title = `${item.name} (${item.components[0]} + ${item.components[1]})`;
  const icon = tft.itemIcon(id);
  if (icon) return <TftImg src={icon} alt={title} size={size} className="border border-line" />;
  return (
    <span title={title} className="inline-flex gap-px rounded-md border border-line bg-obsidian-raised p-0.5">
      <ComponentChip id={item.components[0]} size={Math.round(size / 2) - 2} />
      <ComponentChip id={item.components[1]} size={Math.round(size / 2) - 2} />
    </span>
  );
};

export const stars = (n: number) => '★'.repeat(n);

/** Unit portrait with a cost-colored frame, star row and (optionally) a name caption. */
export function UnitTile({ name, cost, starLevel, owned, size = 44, caption }: { name: string; cost: Cost; starLevel: number; owned?: boolean; size?: number; caption?: boolean }) {
  const tft = useTftDragon();
  return (
    <div className={cx('flex flex-col items-center', owned === false && 'opacity-45')} title={`${name} (${cost}g)`}>
      <span className="text-[9px] leading-none text-[#FBBF24]">{stars(starLevel)}</span>
      <TftImg
        src={tft.unitIcon(name)}
        alt={name}
        size={size}
        tint={COST_COLOR[cost]}
        frame={COST_COLOR[cost]}
        rounded="rounded-lg"
        className="mt-0.5 border-2"
      />
      {caption && <span className="mt-0.5 max-w-[56px] truncate text-[9.5px] text-ink-muted">{name}</span>}
    </div>
  );
}
