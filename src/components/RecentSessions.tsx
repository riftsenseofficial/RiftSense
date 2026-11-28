import { Sparkles } from 'lucide-react';
import type { Session } from '../types';
import { useDDragon } from '../hooks/useDDragon';
import { useTftDragon } from '../hooks/useTftDragon';
import { cx } from '../lib/cx';
import DdIcon from './DdIcon';

interface RecentSessionsProps {
  sessions: Session[];
  /** Opens the post-match analysis for that game. */
  onInsight?: (session: Session) => void;
}

export default function RecentSessions({ sessions, onInsight }: RecentSessionsProps) {
  const dd = useDDragon();
  const tft = useTftDragon();

  return (
    <section aria-labelledby="sessions-title" className="panel flex min-w-0 flex-col gap-3 px-[18px] py-4">
      <div className="flex h-7 items-center justify-between">
        <h2 id="sessions-title" className="font-display text-base font-semibold">
          Your Recent Sessions
        </h2>
      </div>
      <ul className="flex flex-col gap-2.5">
        {sessions.length === 0 && (
          <li className="row-surface flex h-[58px] items-center px-3 text-[12.5px] text-ink-muted">No recent games yet. Start League of Legends and your games appear here.</li>
        )}
        {sessions.map((s) => {
          const win = s.result === 'win';
          // Official portrait: the LoL champion played, or the TFT carry unit.
          const portrait = s.game === 'lol' ? dd.champion(s.championId)?.iconUrl : s.unitName ? tft.unitIcon(s.unitName) : undefined;
          const who = s.game === 'lol' ? dd.championName(s.championId) : (s.unitName ?? 'Teamfight Tactics');
          return (
            <li key={s.id} className="row-surface flex h-[58px] items-center gap-3.5 px-3">
              <span aria-hidden className={cx('h-[34px] w-1 rounded-sm', win ? 'bg-status-success-text' : 'bg-status-danger-text')} />
              <DdIcon src={portrait} alt={who} size={38} className={cx('ring-2', win ? 'ring-status-success/60' : 'ring-status-danger/60')} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13.5px] font-semibold">{s.title}</span>
                <span className="text-xs text-ink-muted">{s.subtitle}</span>
              </span>
              <span className="flex w-[84px] flex-col gap-0.5">
                <span className="num text-sm font-semibold">{s.score}</span>
                <span className="text-micro text-ink-muted">{s.scoreLabel}</span>
              </span>
              <span className={cx('num w-[66px] text-right text-[15px] font-bold', win ? 'text-status-success-text' : 'text-status-danger-text')}>
                {s.lp === undefined ? (win ? 'Win' : 'Loss') : `${s.lp > 0 ? '+' : '−'}${Math.abs(s.lp)} LP`}
              </span>
              <button
                type="button"
                onClick={() => onInsight?.(s)}
                className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-brand-accent/35 bg-brand-primary/20 px-3 text-xs font-semibold text-brand-soft transition-colors duration-150 hover:border-brand-primary hover:bg-brand-primary hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent"
              >
                <Sparkles size={13} />
                Match Insight
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
