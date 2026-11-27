import DdIcon from '../DdIcon';
import { useDDragon } from '../../hooks/useDDragon';
import { ago } from '../../lib/matchFormat';
import { cx } from '../../lib/cx';
import type { MatchSummary } from '../../types/match';

interface Props {
  matches: MatchSummary[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}

/** Horizontal strip of recent games; click one to analyse it. */
export default function MatchList({ matches, selectedId, onSelect }: Props) {
  const dd = useDDragon();
  return (
    <div className="flex gap-2 overflow-x-auto pb-1" role="listbox" aria-label="Recent matches">
      {matches.map((m) => {
        const on = m.gameId === selectedId;
        return (
          <button
            key={m.gameId} type="button" role="option" aria-selected={on} onClick={() => onSelect(m.gameId)}
            className={cx(
              'flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
              on ? 'border-brand-active bg-brand-primary/15 shadow-glow-accent' : 'border-line bg-obsidian-card hover:border-line-strong',
            )}
          >
            <span className={cx('h-7 w-1 rounded-sm', m.win ? 'bg-status-success-text' : 'bg-status-danger-text')} />
            <DdIcon src={dd.champion(m.championId)?.iconUrl} alt={dd.championName(m.championId)} size={30} />
            <span className="num text-[11.5px] leading-tight">
              <span className="block font-semibold text-ink">{m.kills}/{m.deaths}/{m.assists}</span>
              <span className="block text-ink-muted">{ago(m.createdAt)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
