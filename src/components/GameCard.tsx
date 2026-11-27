import { useState } from 'react';
import type { GameId, GameMeta } from '../types';
import { cx } from '../lib/cx';
import { GameArt } from './brand/GameArt';

const ICON_FILES: Record<GameId, string> = {
  lol: '/games/icons/lol.png',
  tft: '/games/icons/tft.png',
  valorant: '/games/icons/val.png',
  cs2: '/games/icons/cs2.png',
};

function GameBadgeIcon({ id }: { id: GameId }) {
  const [err, setErr] = useState(false);

  if (!err) {
    return (
      <img
        src={ICON_FILES[id]}
        alt={id}
        onLoad={(e) => { if (e.currentTarget.naturalWidth === 0) setErr(true); }}
        onError={() => setErr(true)}
        className="h-[22px] w-[22px] rounded-md object-contain"
      />
    );
  }

  return (
    <span className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-white/15 bg-white/5 text-[10px] font-bold uppercase text-ink">
      {id.slice(0, 2)}
    </span>
  );
}

interface GameCardProps {
  game: GameMeta;
  active: boolean;
  rank?: string;
  clientDetected?: boolean;
  onActivate: (id: GameId) => void;
  onOpen: (game: GameMeta) => void;
}

export default function GameCard({ game, active, rank, clientDetected = false, onActivate, onOpen }: GameCardProps) {
  const playable = Boolean(game.view);

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        aria-label={playable ? `Open ${game.name}` : `${game.name} (not available yet)`}
        aria-disabled={!playable}
        onMouseEnter={() => onActivate(game.id)}
        onFocus={() => onActivate(game.id)}
        onClick={() => playable && onOpen(game)}
        className={cx(
          'group relative block aspect-[3/4] w-full overflow-hidden rounded-xl border bg-obsidian-card text-left',
          'transition duration-300 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-accent',
          playable ? 'cursor-pointer' : 'cursor-not-allowed',
          active
            ? '-translate-y-1.5 border-brand-active shadow-glow-primary'
            : 'border-line hover:-translate-y-1.5 hover:border-brand-accent/55 hover:shadow-card-hover',
        )}
      >
        <GameArt
          id={game.id}
          className={cx(
            'absolute inset-0 h-full w-full transition-transform duration-500 ease-out group-hover:scale-105',
            active && 'scale-105',
          )}
        />
        <span className="absolute inset-0 bg-gradient-to-t from-obsidian/80 via-transparent via-[30%] to-transparent" />

        {game.status !== 'available' && (
          <span className="glass pill absolute right-3 top-3 py-[5px] text-[11px] text-ink">
            <span
              className={cx('h-1.5 w-1.5 rounded-full', game.status === 'beta' ? 'bg-brand-accent' : 'bg-ink-muted')}
            />
            {game.status === 'beta' ? 'Beta' : 'Coming Soon'}
          </span>
        )}

        {rank && (
          <span className="absolute inset-x-0 bottom-0 flex flex-col gap-2.5 p-4">
            <span className="glass flex items-center justify-between gap-2 rounded-[10px] px-3 py-[9px]">
              <span className="num text-[13px] font-semibold text-ink">{rank}</span>
              {clientDetected && (
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-brand-soft">
                  <span className="h-[7px] w-[7px] rounded-full bg-brand-active shadow-[0_0_8px_#38BDF8] animate-pulse-soft" />
                  Client Detected
                </span>
              )}
            </span>
          </span>
        )}
      </button>

      <div
        className={cx(
          'flex h-7 items-center gap-2.5 pl-0.5 text-sm font-semibold transition-colors duration-200',
          active ? 'text-brand-accent' : 'text-ink',
        )}
      >
        <GameBadgeIcon id={game.id} />
        <span>{game.name}</span>
      </div>
    </div>
  );
}