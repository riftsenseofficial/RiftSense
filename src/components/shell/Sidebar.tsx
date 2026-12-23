import { openPaywall } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { useLcu } from '../../context/LcuContext';
import { GAME_NAV, openNavItem, useTftTab, type GameNavItem } from '../../flow/gameNav';
import { cx } from '../../lib/cx';
import type { GameId, View } from '../../types';
import overlayArt from '../../assets/gallery/jungle-timers.webp';
import { useValNav } from '../../valorant/state';
import { GAME_META, RIOT_GAMES, RsIcon, RsLogo } from '../brand/RsIcons';

/** Phases where the Live draft entry shows a pulsing dot. */
const IN_GAME = new Set(['GameStart', 'InProgress', 'Reconnect']);

const OVERLAY_TEXT: Partial<Record<GameId, string>> = {
  lol: 'Builds and timers right over the game, no alt-tab.',
  tft: 'Your comp and items on screen while you play.',
};

interface SidebarProps {
  view: View;
  game: GameId;
  onNavigate: (view: View) => void;
  /** Switch game (the flow asks for its Riot link first when needed). */
  onSwitchGame: (game: GameId) => void;
  onSignOut: () => void;
}

/**
 * v3.0 left sidebar of the client design: logo, game switcher (LoL / VAL / TFT), the entries of the
 * chosen game, the overlay card, Settings and Sign out.
 */
export default function Sidebar({ view, game, onNavigate, onSwitchGame, onSignOut }: SidebarProps) {
  const { gameflow } = useLcu();
  const val = useValNav();
  const tftTab = useTftTab();
  const items = GAME_NAV[game === 'valorant' ? 'valorant' : game === 'tft' ? 'tft' : 'lol'];
  const liveTag = IN_GAME.has(gameflow) ? 'LIVE' : gameflow === 'ChampSelect' ? 'DRAFT' : null;
  const current = view === 'lol' ? 'live' : view;

  const isActive = (it: GameNavItem) => {
    if (it.view !== current) return false;
    if (it.valSection) return val.section === it.valSection;
    if (it.tftTab) return (tftTab ?? 'comps') === it.tftTab;
    return true;
  };

  const overlay = OVERLAY_TEXT[game];
  const account = useAccount();
  const badge = account.status === 'ready' ? account.badge : null;

  return (
    <aside aria-label="Main" className="relative z-30 flex w-[248px] shrink-0 flex-col gap-6 border-r border-[#22203D] bg-[#121124] px-5 pb-6 pt-7">
      <button type="button" onClick={() => onNavigate('home')} className="self-start rounded-lg pl-1.5 transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary">
        <RsLogo size={34} />
      </button>

      <div className="flex flex-col gap-2.5">
        <span className="pl-1.5 text-[12px] font-bold tracking-[0.12em] text-ink-muted">GAME</span>
        <div className="flex gap-2" role="radiogroup" aria-label="Game">
          {RIOT_GAMES.map((g) => {
            const m = GAME_META[g];
            const on = g === game;
            return (
              <button
                key={g}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={m.name}
                title={m.name}
                data-no-i18n
                onClick={() => !on && onSwitchGame(g)}
                className="flex h-[62px] flex-1 flex-col items-center justify-center gap-1 rounded-[10px] border text-[13px] font-black transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
                style={{ color: on ? '#FFFFFF' : '#B7B4D0', background: on ? `${m.accent}38` : '#1A1930', borderColor: on ? m.accent : '#2A2847' }}
              >
                <img src={m.icon} alt="" draggable={false} className={cx('h-6 w-6 object-contain', !on && 'opacity-75')} />
                {m.short}
              </button>
            );
          })}
        </div>
      </div>

      <nav className="flex min-h-0 flex-col gap-1 overflow-y-auto" aria-label={GAME_META[game].name}>
        {items.map((it) => {
          const on = isActive(it);
          const tag = it.view === 'live' ? liveTag : null;
          return (
            <button
              key={it.id}
              type="button"
              onClick={() => openNavItem(it, onNavigate)}
              aria-current={on ? 'page' : undefined}
              className={cx(
                'relative flex h-11 shrink-0 items-center gap-3.5 rounded-[10px] px-4 text-left text-[14px] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
                on ? 'bg-brand-primary font-bold text-white shadow-[0_8px_20px_-8px_rgba(123,92,250,0.8)]' : 'font-medium text-ink-muted hover:bg-obsidian-raised hover:text-ink',
              )}
            >
              <it.Icon size={18} />
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {tag && (
                <span className="flex items-center gap-1 text-[11px] font-bold text-status-danger-text">
                  <i className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-status-danger-text" />
                  {tag}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div data-tauri-drag-region className="min-h-2 flex-1" />

      {overlay && (
        <div className="relative flex shrink-0 flex-col gap-2.5 overflow-hidden rounded-2xl border border-[#2E2A5C] bg-rs-promo p-[18px]">
          <img src={overlayArt} alt="" draggable={false} className="-mx-[18px] -mt-[18px] mb-1 h-[84px] w-[calc(100%+36px)] max-w-none object-cover [@media(max-height:960px)]:hidden" />
          <span className="relative text-[14px] font-bold leading-[1.35]">In-game overlay</span>
          <span className="relative text-[13px] leading-[1.45] text-[#DEDCEE]">{overlay}</span>
          <button
            type="button"
            onClick={() => (game === 'tft' ? openNavItem(GAME_NAV.tft.find((i) => i.id === 'overlays')!, onNavigate) : onNavigate('overlays'))}
            className="relative mt-1 self-start rounded-lg bg-white px-3.5 py-2 text-[13px] font-bold text-[#1A1640] transition hover:bg-[#ECE8FF]"
          >
            Set up overlay
          </button>
        </div>
      )}

      <div className="flex flex-col gap-0.5">
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          aria-current={view === 'settings' ? 'page' : undefined}
          className={cx('flex h-10 items-center gap-3.5 rounded-[10px] px-4 text-[14px] font-medium transition hover:text-ink', view === 'settings' ? 'bg-obsidian-raised text-ink' : 'text-ink-muted')}
        >
          <RsIcon.sliders size={18} />
          Settings
        </button>
        <button type="button" onClick={() => void openPaywall('settings')} className="flex h-10 items-center gap-3.5 rounded-[10px] px-4 text-[14px] font-medium text-ink-muted transition hover:text-ink">
          <RsIcon.user size={18} />
          <span className="flex-1 text-left">Account</span>
          {badge && <span data-no-i18n className="rounded-md bg-brand-primary/20 px-1.5 py-0.5 text-[12px] font-bold text-brand-soft">{badge}</span>}
        </button>
        <button type="button" onClick={onSignOut} className="flex h-10 items-center gap-3.5 rounded-[10px] px-4 text-[14px] font-medium text-ink-muted transition hover:text-ink">
          <RsIcon.logout size={18} />
          Sign out
        </button>
      </div>
    </aside>
  );
}
