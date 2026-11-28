import { Sparkles } from 'lucide-react';
import { useDDragon } from '../../hooks/useDDragon';
import type { Build } from '../../types/build';

/** Runes of the build locked in Live Draft (keystone first), for the "Live Build & Runes" module. */
export default function RunesStrip({ build }: { build: Build | null }) {
  const dd = useDDragon();
  if (!build) return null;
  const perks = build.runes.selectedPerkIds.slice(0, 6);
  const primary = dd.style(build.runes.primaryStyleId)?.name;
  const secondary = dd.style(build.runes.subStyleId)?.name;
  return (
    <div className="glass-hud w-[320px] rounded-xl p-3">
      <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-brand-soft">
        <span className="flex items-center gap-1.5"><Sparkles size={12} /> Runes</span>
        <span className="truncate normal-case text-ink-muted">{[primary, secondary].filter(Boolean).join(' + ') || build.label}</span>
      </div>
      <div className="flex items-center gap-1.5">
        {perks.map((id, i) => {
          const icon = dd.perkIcon(id);
          return icon ? (
            <img key={`${id}-${i}`} src={icon} alt={dd.perkName(id)} title={dd.perkName(id)} className={i === 0 ? 'h-9 w-9 rounded-full border border-brand-accent' : 'h-7 w-7 rounded-full border border-line-strong'} />
          ) : (
            <span key={`${id}-${i}`} className="h-7 w-7 rounded-full border border-line-strong bg-white/5" />
          );
        })}
      </div>
    </div>
  );
}
