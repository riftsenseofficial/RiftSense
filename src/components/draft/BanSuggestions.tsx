import { useDDragon } from '../../hooks/useDDragon';
import type { BanSuggestion } from '../../engine/types';
import DdIcon from '../DdIcon';

export default function BanSuggestions({ bans }: { bans: BanSuggestion[] }) {
  const dd = useDDragon();
  return (
    <section aria-label="Smart ban suggestions" className="rounded-xl border border-line bg-obsidian-card p-4">
      <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Smart ban suggestions</h2>
      {bans.length === 0 ? (
        <p className="text-sm text-ink-muted">No ban suggestions for this role yet.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-3">
          {bans.map((b) => (
            <li key={b.championId} className="flex flex-col gap-2 rounded-lg bg-obsidian-raised p-3">
              <div className="flex items-center gap-2.5">
                <DdIcon src={dd.champion(b.championId)?.iconUrl} alt={b.name} size={36} className="grayscale-[40%]" />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold">{b.name}</p>
                  <p className="num text-[12px] font-semibold text-status-danger-text">{b.threat}% threat</p>
                </div>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-obsidian">
                <div className="h-full rounded-full bg-status-danger" style={{ width: `${b.threat}%` }} />
              </div>
              <p className="text-[11.5px] leading-snug text-ink-muted">{b.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
