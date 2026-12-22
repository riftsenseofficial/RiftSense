import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cx } from '../../lib/cx';
import type { GameId, View } from '../../types';

interface Game {
  id: GameId;
  name: string;
  short: string;
  color: string;
  view?: View;
  note?: string;
}

const GAMES: Game[] = [
  { id: 'lol', name: 'League of Legends', short: 'LoL', color: '#7B5CFA', view: 'home' },
  // The TFT tools of v2.5.0 stay reachable while full TFT support is on its way.
  { id: 'tft', name: 'Teamfight Tactics', short: 'TFT', color: '#94A3B8', view: 'tft', note: 'Comps and items already work' },
  // v2.8.0: the VALORANT module (statistics, agents, lineups, player profiles).
  { id: 'valorant', name: 'VALORANT', short: 'VAL', color: '#7B5CFA', view: 'valorant', note: 'Stats, agents, lineups and profiles' },
  { id: 'cs2', name: 'CS2', short: 'CS2', color: '#94A3B8' },
];

const ICONS: Record<GameId, string> = {
  lol: '/games/icons/lol.png',
  tft: '/games/icons/tft.png',
  valorant: '/games/icons/val.png',
  cs2: '/games/icons/cs2-mark.png',
};

/** The game's own emblem in a small round glass badge (the short name only if the image fails). */
function Mark({ game }: { game: Game }) {
  const [broken, setBroken] = useState(false);
  return (
    <span
      data-no-i18n
      title={game.name}
      className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]"
      style={{ borderColor: `${game.color}80` }}
    >
      {broken ? (
        <span className="text-[10.5px] font-extrabold" style={{ color: game.color }}>
          {game.short}
        </span>
      ) : (
        <img src={ICONS[game.id]} alt="" draggable={false} onError={() => setBroken(true)} className="h-[18px] w-[18px] object-contain" />
      )}
    </span>
  );
}

/** Header game picker (v2.6.0): League of Legends and VALORANT (v2.8.0) are live, the other games are marked as coming soon. */
export default function GameSelector({ view, onNavigate }: { view: View; onNavigate: (v: View) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const current = view === 'tft' ? GAMES[1] : view === 'valorant' ? GAMES[2] : GAMES[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label="Choose a game"
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 items-center gap-2 rounded-xl border border-line bg-obsidian-card pl-2 pr-2.5 text-[13.5px] font-semibold text-ink transition hover:border-line-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
      >
        <Mark game={current} />
        <span className="hidden min-[1340px]:inline" data-no-i18n>
          {current.name}
        </span>
        <ChevronDown size={14} className={cx('text-ink-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-[284px] rounded-xl border border-line-strong bg-obsidian-card p-1.5 shadow-card-hover">
          {GAMES.map((g) => (
            <button
              key={g.id}
              type="button"
              disabled={!g.view}
              onClick={() => {
                setOpen(false);
                if (g.view) onNavigate(g.view);
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition enabled:hover:bg-obsidian-raised disabled:cursor-default disabled:opacity-60"
            >
              <Mark game={g} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold text-ink" data-no-i18n>
                  {g.name}
                </span>
                {g.note && <span className="block text-[12px] text-ink-muted">{g.note}</span>}
              </span>
              {g.id === 'lol' || g.id === 'valorant' ? (
                current.id === g.id && <Check size={15} className="text-brand-primary" />
              ) : (
                <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[12px] font-semibold text-ink-muted">Soon</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
