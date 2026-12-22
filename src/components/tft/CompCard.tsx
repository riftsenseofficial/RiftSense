import { Radar } from 'lucide-react';
import type { ComponentFit } from '../../engine/tftTypes';
import { cx } from '../../lib/cx';
import { SceneArt, carrySlug, splashUrl } from '../brand/SceneArt';
import { ItemChip, TierBadge, UnitTile } from './tftUi';

interface Props {
  fit: ComponentFit;
  /** Other players in the lobby going for this comp (sample data until a real source exists). */
  contested: number;
  tracked: boolean;
  showFit: boolean;
  onToggleTrack: () => void;
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="text-center">
    <p className="num text-[14px] font-bold text-ink">{value}</p>
    <p className="text-[11px] uppercase tracking-wide text-ink-muted">{label}</p>
  </div>
);

export default function CompCard({ fit, contested, tracked, showFit, onToggleTrack }: Props) {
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
        <span className={cx('pill border', contested === 0 ? 'border-status-success/40 bg-status-success/10 text-status-success-text' : 'border-status-warning/40 bg-status-warning/10 text-status-warning-text')}>
          {contested === 0 ? 'Uncontested' : `${contested} Contested`}
        </span>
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
        <div className="flex shrink-0 gap-4 border-l border-line pl-4">
          <Stat label="Avg place" value={c.avgPlace.toFixed(2)} />
          <Stat label="Top 4" value={`${c.top4Rate.toFixed(1)}%`} />
          <Stat label="Win" value={`${c.winRate.toFixed(1)}%`} />
          <Stat label="Flex" value={String(c.flexScore)} />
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
