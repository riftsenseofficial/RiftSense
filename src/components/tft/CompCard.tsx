import { Radar } from 'lucide-react';
import type { ComponentFit } from '../../engine/tftTypes';
import { cx } from '../../lib/cx';
import { SceneArt, carrySlug, splashUrl } from '../brand/SceneArt';
import { ItemChip, TierBadge, UnitTile } from './tftUi';

interface Props {
  fit: ComponentFit;
  tracked: boolean;
  showFit: boolean;
  onToggleTrack: () => void;
}

export default function CompCard({ fit, tracked, showFit, onToggleTrack }: Props) {
  const c = fit.comp;
  const carryItems = c.units.filter((u) => u.items.length).flatMap((u) => u.items).slice(0, 6);
  return (
    <article className={cx('relative isolate flex flex-col gap-3 overflow-hidden rounded-xl border bg-obsidian-card p-4 transition', tracked ? 'border-brand-active shadow-glow-accent' : 'border-line hover:border-line-strong')}>
      <div aria-hidden className="absolute right-0 top-0 -z-10 h-[84px] w-[46%] opacity-70 [mask-image:linear-gradient(90deg,transparent,#000_70%),linear-gradient(#000_55%,transparent)] [mask-composite:intersect]">
        <SceneArt wide game="tft" src={splashUrl(carrySlug(c.units))} />
      </div>
      <div className="flex items-center gap-3">
        <TierBadge tier={c.tier} />
        <h3 className="font-display text-[15px] font-bold text-ink">{c.name}</h3>
        <span className="pill border border-line bg-obsidian-raised text-ink-body">{c.playstyle}</span>
        <span className="pill border border-line bg-obsidian-raised text-ink-muted">Example</span>
        {showFit && (
          <span className="pill ml-auto border border-brand-active/60 bg-obsidian/90 text-brand-soft" title={fit.craftable.join(', ') || 'Nothing craftable'}>
            {fit.craftable.length}/{fit.totalBis} BiS craftable · {fit.score}%
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="flex min-w-[260px] flex-1 flex-wrap gap-1.5">
          {[...c.units].sort((a, b) => Number(b.carry) - Number(a.carry) || b.cost - a.cost).map((u) => (
            <UnitTile key={u.id} name={u.name} cost={u.cost} starLevel={u.stars} size={46} caption />
          ))}
        </div>
        <div className="flex max-w-[170px] flex-wrap gap-1" aria-label="Core items">
          {carryItems.map((id, i) => <ItemChip key={`${id}-${i}`} id={id} />)}
        </div>
        <button
          type="button"
          onClick={onToggleTrack}
          aria-pressed={tracked}
          className={cx(
            'flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
            tracked ? 'bg-status-success text-obsidian' : 'bg-brand-primary text-white hover:brightness-110',
          )}
        >
          <Radar size={13} /> {tracked ? 'Tracked' : 'Track in Overlay'}
        </button>
      </div>
    </article>
  );
}
