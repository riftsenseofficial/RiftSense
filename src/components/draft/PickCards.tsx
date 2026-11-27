import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import type { Recommendation } from '../../engine/types';
import DdIcon from '../DdIcon';

interface PickCardsProps {
  recommendations: Recommendation[];
  selectedId: number | null;
  onSelect: (championId: number) => void;
  /** Champion the user already locked in: cards become read-only, the build follows the lock. */
  lockedId: number;
}

/** Top 3 AI picks. Clicking one previews it in your slot and loads its matchup-adjusted build. */
export default function PickCards({ recommendations, selectedId, onSelect, lockedId }: PickCardsProps) {
  const dd = useDDragon();
  const locked = lockedId > 0;

  return (
    <section aria-label="AI recommended picks" className="rounded-xl border border-line bg-obsidian-card p-4">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">AI recommended picks</h2>
        <span className="text-[11px] text-ink-muted">Fit and win rate are model estimates, not live match stats</span>
      </div>

      {locked && (
        <p className="mb-3 rounded-lg border border-status-success/30 bg-status-success/10 px-3 py-2 text-xs text-status-success-text">
          You locked {dd.championName(lockedId)}: the build on the right adapts to that pick.
        </p>
      )}

      {recommendations.length === 0 ? (
        <p className="text-sm text-ink-muted">No recommendations for this role yet.</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {recommendations.map((r, i) => {
            const active = locked ? r.championId === lockedId : r.championId === selectedId;
            return (
              <li key={r.championId}>
                <button
                  type="button"
                  aria-pressed={active}
                  disabled={locked}
                  onClick={() => onSelect(r.championId)}
                  className={cx(
                    'flex w-full items-start gap-3.5 rounded-xl border p-3.5 text-left transition',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent',
                    active
                      ? 'border-brand-active bg-brand-primary/10 shadow-glow-accent'
                      : 'border-transparent bg-obsidian-raised hover:border-brand-accent/40',
                    locked && !active && 'opacity-60',
                  )}
                >
                  <DdIcon src={dd.champion(r.championId)?.iconUrl} alt={r.name} size={52} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-display text-[15px] font-bold">{r.name}</span>
                      {i === 0 && <span className="rounded-full bg-brand-primary px-2 py-0.5 text-[10px] font-bold uppercase">Best</span>}
                      <span className="ml-auto flex items-center gap-3">
                        <span className="num text-[14px] font-bold text-brand-accent">{r.fitScore}% Fit</span>
                        <span className="num text-[12px] font-semibold text-ink-muted">{r.estimatedWinrate.toFixed(1)}% est. WR</span>
                      </span>
                    </div>
                    <p className="mt-1.5 text-[12.5px] leading-snug text-ink">{r.explanation}</p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
