import { GAME_META, GAME_ORDER, RsIcon } from '../components/brand/RsIcons';
import type { GameId } from '../types';
import FlowChrome from './FlowChrome';

/**
 * Step 2: choose the game. Every game has its own space (tools, statistics, settings); the game
 * can be changed any time from the sidebar. CS2 is shown as coming soon (Steam, not Riot).
 */

const DESC: Record<GameId, string> = {
  lol: 'Live draft, builds and runes, tier list and a review after every match.',
  valorant: 'Agent statistics, maps, leaderboard and your player profile.',
  tft: 'Meta comps, augments, items and rank tracking.',
  cs2: 'Map and weapon statistics. Connects through your Steam account.',
};

const art = (c: string) => `linear-gradient(180deg, ${c} 0%, ${c}55 45%, #16152A 100%)`;

function GameCard({ game, onPick }: { game: GameId; onPick: (g: GameId) => void }) {
  const g = GAME_META[game];
  const ok = g.available;
  const dot = ok ? (g.status === 'Beta' ? '#E8A33C' : '#2BD99F') : '#7E7B9C';
  return (
    <button
      type="button"
      disabled={!ok}
      onClick={() => onPick(game)}
      aria-label={ok ? `Choose ${g.name}` : `${g.name}, coming soon`}
      className="group flex h-[430px] w-[284px] flex-col overflow-hidden rounded-[20px] border border-line bg-obsidian-card text-left text-ink transition duration-200 enabled:hover:-translate-y-1.5 enabled:hover:shadow-[0_24px_48px_-16px_rgba(123,92,250,0.6)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div className="relative h-[236px] shrink-0 overflow-hidden" style={{ background: art(g.accent) }}>
        <span aria-hidden data-no-i18n className="absolute -bottom-[34px] -left-2 text-[128px] font-black tracking-[-0.02em] text-white/10">{g.short}</span>
        <div aria-hidden className="absolute -right-10 top-10 h-[200px] w-[200px] rounded-full border border-white/[0.18]" />
        <div aria-hidden className="absolute right-0 top-20 h-[120px] w-[120px] rounded-full border border-white/[0.12]" />
        <div className="absolute left-[22px] top-[22px] flex h-[60px] w-[60px] items-center justify-center rounded-2xl border border-white/25 bg-[rgba(14,13,25,0.55)]">
          <img src={g.icon} alt="" draggable={false} className="h-8 w-8 object-contain" onError={(e) => (e.currentTarget.style.display = 'none')} />
        </div>
        <span className="absolute right-[18px] top-[22px] flex items-center gap-1.5 rounded-full bg-[rgba(14,13,25,0.6)] px-2.5 py-[5px] text-[11px] font-semibold">
          <i className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />
          {g.status}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-[22px]">
        <span data-no-i18n className="text-[19px] font-bold">{g.name}</span>
        <span className="text-[13px] leading-normal text-ink-muted">{DESC[game]}</span>
        <span className="mt-auto flex items-center justify-between text-[13px] font-bold" style={{ color: ok ? g.accent : '#9A97B8' }}>
          {ok ? 'Choose' : 'Coming soon'}
          <RsIcon.chevronRight className="transition group-enabled:group-hover:translate-x-1" />
        </span>
      </div>
    </button>
  );
}

export default function GameSelectScreen({ user, onPick }: { user: string | null; onPick: (g: GameId) => void }) {
  return (
    <FlowChrome step={2} user={user}>
      <main className="flex min-h-full flex-col items-center gap-9 px-8 pb-10 pt-12">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="text-[12px] font-bold tracking-[0.14em] text-[#B6A6FF]">STEP 2 OF 3</span>
          <h1 className="m-0 text-[40px] font-extrabold tracking-[0.02em]">CHOOSE A GAME</h1>
          <p className="m-0 max-w-[560px] text-[15px] leading-[1.55] text-ink-muted">
            Every game has its own space: its own tools, statistics and settings. You can switch games any time from the sidebar.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-6">
          {GAME_ORDER.map((g) => (
            <GameCard key={g} game={g} onPick={onPick} />
          ))}
        </div>
        <p className="m-0 text-[13px] text-ink-muted">Next step: link the Riot account for the game you choose</p>
      </main>
    </FlowChrome>
  );
}
