import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LifeBuoy, MonitorPlay, Radio, Settings, Square, UserRound, Crown } from 'lucide-react';
import { openPaywall } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { DDRAGON_CDN } from '../../services/ddragon';
import type { ResolvedChampion } from '../../types/ddragon';
import type { View } from '../../types';
import { RiftSenseLogo } from '../brand/RsEmblem';
import { sendFeedback } from '../shell/SquadRail';

const TABS: { view: View; label: string }[] = [
  { view: 'home', label: 'Home' },
  { view: 'live', label: 'Live Game' },
  { view: 'champions', label: 'Tier List' },
  { view: 'overlays', label: 'Overlay & Voice' },
  { view: 'history', label: 'Match Review' },
];

interface Game {
  id: string;
  name: string;
  /** index of the card that shows this game */
  card: number;
}
const GAMES: Game[] = [
  { id: 'lol', name: 'LEAGUE OF LEGENDS', card: 0 },
  { id: 'tft', name: 'TEAMFIGHT TACTICS', card: 1 },
  { id: 'valorant', name: 'VALORANT', card: 2 },
  { id: 'cs2', name: 'CS2', card: 2 },
];

interface CardDef {
  title: string;
  art: string[];
  live: boolean;
  /** Page the card opens; TFT tools from v2.5.0 still work while full support is coming. */
  view?: View;
}
const CARDS: CardDef[] = [
  { title: 'League of Legends', art: ['/games/lol.jpg'], live: true, view: 'live' },
  { title: 'Teamfight Tactics', art: ['/games/tft.jpg'], live: false, view: 'tft' },
  { title: 'VALORANT / CS2', art: ['/games/val.jpg', '/games/cs2.jpg'], live: false },
];

const PILL = 'flex h-12 items-center gap-2 rounded-full px-7 text-[13px] font-extrabold tracking-wide transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary';

/** Avatar on top of the edge bar: who is signed in, with Account & package and Settings. */
function AvatarMenu({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { status, summoner } = useLcu();
  const dd = useDDragon();
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const icon = status === 'connected' && summoner && dd.version ? `${DDRAGON_CDN}/cdn/${dd.version}/img/profileicon/${summoner.profileIconId}.png` : null;
  const paid = account.status === 'ready' && account.tier !== 'free';

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const item = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[12.5px] font-semibold text-ink transition hover:bg-obsidian-raised';
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="RiftSense account"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-obsidian ring-2 ring-offset-2 ring-offset-[#04261C] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
          paid ? 'ring-gold' : 'ring-brand-primary/70 hover:ring-brand-primary',
        )}
      >
        {icon ? <img src={icon} alt="" className="h-full w-full object-cover" draggable={false} /> : <UserRound size={18} className="text-ink-muted" />}
      </button>
      {open && (
        <div className="absolute right-0 top-[calc(100%+10px)] z-50 w-[220px] rounded-xl border border-line-strong bg-obsidian-card p-1.5 shadow-card-hover">
          <p className="truncate px-3 pb-1.5 pt-1 text-[12px] text-ink-muted" data-no-i18n={summoner ? true : undefined}>
            {status === 'connected' && summoner ? `${summoner.gameName}#${summoner.tagLine}` : account.status === 'ready' ? account.badge : 'RiftSense account'}
          </p>
          <button type="button" className={item} onClick={() => (setOpen(false), void openPaywall('settings'))}>
            <Crown size={15} className={paid ? 'text-gold' : 'text-brand-primary'} />
            {account.status === 'signed_out' ? 'Sign in' : 'Profile & package'}
          </button>
          <button type="button" className={item} onClick={() => (setOpen(false), onNavigate('settings'))}>
            <Settings size={15} className="text-ink-muted" />
            Settings
          </button>
        </div>
      )}
    </div>
  );
}

/** Thin emerald edge bar: account, League client state, the two overlay shortcuts, support. */
function EdgeBar({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { status } = useLcu();
  const on = status === 'connected';
  const text = on ? 'LOL CLIENT • CONNECTED' : status === 'searching' ? 'LOL CLIENT • SEARCHING' : 'LOL CLIENT • OFFLINE';
  return (
    <aside className="relative z-20 flex w-14 shrink-0 flex-col items-center justify-between rounded-r-[22px] border-l border-brand-primary/30 bg-gradient-to-b from-[#065F46] via-[#04261C] to-[#065F46] py-4">
      <AvatarMenu onNavigate={onNavigate} />
      <div className="flex flex-col items-center gap-5">
        <span role="status" className="flex flex-col items-center gap-3">
          <span className={cx('h-2.5 w-2.5 rounded-full', on ? 'bg-brand-primary shadow-[0_0_10px_#10B981]' : status === 'searching' ? 'animate-pulse-soft bg-status-warning-text' : 'bg-status-danger-text')} />
          <span className="text-[10.5px] font-bold tracking-[0.12em] text-ink-body [writing-mode:vertical-rl]">{text}</span>
        </span>
        <span className="h-px w-6 bg-brand-primary/40" />
        <span className="flex flex-col items-center gap-1.5" data-no-i18n title="F9 · Alt+Shift+O">
          {['F9', 'Alt', 'Shift', 'O'].map((k, i) => (
            <span key={k} className="flex flex-col items-center gap-1.5">
              {i === 1 && <span className="h-2" />}
              <kbd className="min-w-[30px] rounded-md border border-brand-primary/40 bg-black/30 px-1 py-0.5 text-center text-[9.5px] font-bold text-ink">{k}</kbd>
            </span>
          ))}
        </span>
      </div>
      <button
        type="button"
        aria-label="Send feedback"
        title="Send feedback"
        onClick={() => void sendFeedback()}
        className="flex h-10 w-10 items-center justify-center rounded-full text-ink-body transition hover:bg-black/30 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
      >
        <LifeBuoy size={18} />
      </button>
    </aside>
  );
}

function GameCard({ card, selected, onSelect }: { card: CardDef; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className="group relative flex h-full min-h-[210px] flex-1 flex-col justify-end text-left focus-visible:outline-none"
    >
      {/* Card body */}
      <span
        className={cx(
          'absolute inset-0 overflow-hidden rounded-b-2xl rounded-t-[32px] border bg-obsidian-card transition duration-300',
          selected ? 'border-brand-primary shadow-[0_0_0_1px_#10B981,0_18px_50px_rgba(16,185,129,0.28)]' : 'border-white/10 group-hover:border-brand-primary/50',
          'group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-brand-primary',
        )}
      />
      {/* Art: clipped at the sides and the bottom only, so it rises out of the top on hover */}
      <span className="absolute inset-0 overflow-visible [clip-path:inset(-48px_0_0_0_round_32px_32px_16px_16px)]">
        <span className="absolute inset-0 flex transition duration-300 ease-out group-hover:-translate-y-6 group-hover:scale-[1.06] motion-reduce:transform-none">
          {card.art.map((src) => (
            <img
              key={src}
              src={src}
              alt=""
              draggable={false}
              className={cx('h-full min-w-0 flex-1 object-cover object-top [mask-image:linear-gradient(to_bottom,transparent,black_14%)]', !card.live && 'grayscale-[0.55] group-hover:grayscale-0')}
            />
          ))}
        </span>
        <span className="absolute inset-0 rounded-b-2xl rounded-t-[32px] bg-gradient-to-t from-obsidian via-obsidian/40 to-transparent" />
      </span>
      <span className="relative px-4 pb-4">
        <span className="block font-display text-[15px] font-bold text-ink" data-no-i18n>
          {card.title}
        </span>
        <span className={cx('mt-1 block text-[11.5px] font-extrabold tracking-[0.08em]', card.live ? 'text-brand-primary' : 'text-ink-muted')}>
          {card.live ? 'ACTIVE • OPEN' : 'SOON'}
        </span>
      </span>
    </button>
  );
}

interface GameHubProps {
  art: ResolvedChampion | undefined;
  inGame: boolean;
  sandbox: { running: boolean; error: string | null; toggle: () => void };
  onNavigate: (view: View) => void;
}

/** v2.6.1 Home / Game Hub: one rounded stage over a Riot splash, laid out like a game launcher. */
export default function GameHub({ art, inGame, sandbox, onNavigate }: GameHubProps) {
  const [game, setGame] = useState(0);
  const [splashFailed, setSplashFailed] = useState<string | null>(null);
  const card = GAMES[game].card;
  const step = (d: number) => setGame((g) => (g + d + GAMES.length) % GAMES.length);
  const open = (i: number) => {
    setGame(GAMES.findIndex((g) => g.card === i));
    const v = CARDS[i].view;
    if (v) onNavigate(v);
  };

  return (
    <section aria-label="RiftSense" className="relative isolate flex h-[clamp(600px,calc(100vh-76px),820px)] overflow-hidden rounded-[22px] border border-line bg-obsidian-card">
      {art && splashFailed !== art.id && (
        <img
          src={`${DDRAGON_CDN}/cdn/img/champion/splash/${art.id}_0.jpg`}
          alt=""
          draggable={false}
          onError={() => setSplashFailed(art.id)}
          className="absolute inset-0 -z-10 h-full w-full object-cover object-[center_18%] contrast-[1.15] saturate-[1.15] brightness-[1.05]"
        />
      )}
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-obsidian/95 via-obsidian/45 to-transparent" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-obsidian/90 via-transparent to-transparent" />

      <div className="flex min-w-0 flex-1 flex-col px-8 pb-8 pt-6 min-[1340px]:px-11">
        {/* Top: logo left, the app's tabs right */}
        <header className="flex items-center justify-between gap-6">
          <RiftSenseLogo size={30} />
          <nav aria-label="Sections" className="flex items-center gap-1 min-[1340px]:gap-3">
            {TABS.map((t) => {
              const active = t.view === 'home';
              return (
                <button
                  key={t.view}
                  type="button"
                  onClick={() => onNavigate(t.view)}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'relative flex items-center gap-1.5 px-2.5 py-2 text-[12.5px] font-bold uppercase tracking-[0.06em] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
                    active ? 'text-ink' : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {t.view === 'live' && inGame && <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-status-danger-text" />}
                  {t.label}
                  {active && <span className="absolute inset-x-2.5 -bottom-0.5 h-[3px] rounded-full bg-brand-primary" />}
                </button>
              );
            })}
          </nav>
        </header>

        <div className="grid min-h-0 flex-1 gap-8 [grid-template-columns:minmax(300px,0.8fr)_minmax(0,1.2fr)]">
          {/* Left: call to action, bottom aligned like the reference */}
          <div className="flex flex-col justify-end">
            <p className="text-[12px] font-extrabold tracking-[0.18em] text-brand-primary">RIFTSENSE • TACTICAL ANALYTICS</p>
            <h1 className="mt-2 max-w-[440px] font-display text-[46px] font-extrabold leading-[0.95] tracking-[-0.01em] text-ink text-glow min-[1340px]:text-[60px]">ANALYZE &amp; IMPROVE</h1>
            <p className="mt-4 max-w-[380px] text-[14px] leading-relaxed text-ink-body text-glow">Builds, overlay and voice that follow your game, from champion select to the last objective.</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" onClick={() => onNavigate('live')} className={cx(PILL, 'bg-brand-primary text-obsidian hover:bg-brand-primary-hover')}>
                <Radio size={16} className={inGame ? 'animate-pulse-soft' : undefined} />
                LIVE GAME
              </button>
              <button type="button" onClick={sandbox.toggle} className={cx(PILL, 'border border-brand-primary/70 bg-white/[0.06] text-ink backdrop-blur-md hover:bg-brand-primary/15')}>
                {sandbox.running ? <Square size={14} /> : <MonitorPlay size={16} />}
                {sandbox.running ? 'END OVERLAY TEST' : 'TEST OVERLAY'}
              </button>
            </div>
            {sandbox.error && (
              <p role="alert" className="mt-3 text-[12px] text-status-warning-text">
                {sandbox.error}
              </p>
            )}
          </div>

          {/* Right: choose your game */}
          <div className="flex min-w-0 flex-col pt-[6vh]">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-[13px] font-extrabold tracking-[0.2em] text-ink-muted">CHOOSE YOUR</p>
                <p className="font-display text-[48px] font-extrabold leading-none text-ink min-[1340px]:text-[58px]">Game</p>
              </div>
              <div className="flex gap-2.5 pb-1">
                <button type="button" aria-label="Previous game" onClick={() => step(-1)} className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-primary text-obsidian transition hover:bg-brand-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary">
                  <ChevronLeft size={18} />
                </button>
                <button type="button" aria-label="Next game" onClick={() => step(1)} className="flex h-10 w-10 items-center justify-center rounded-full border border-white/40 text-ink transition hover:border-brand-primary hover:text-brand-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary">
                  <ChevronRight size={18} />
                </button>
              </div>
            </div>
            <div role="tablist" aria-label="Games" className="mt-4 flex gap-5 border-b border-white/10" data-no-i18n>
              {GAMES.map((g, i) => (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={i === game}
                  onClick={() => setGame(i)}
                  className={cx('relative whitespace-nowrap pb-2.5 text-[11.5px] font-bold tracking-[0.06em] transition', i === game ? 'text-ink' : 'text-ink-muted hover:text-ink')}
                >
                  {g.name}
                  {i === game && <span className="absolute inset-x-0 -bottom-px h-[3px] rounded-full bg-brand-primary" />}
                </button>
              ))}
            </div>
            <div className="mt-10 flex min-h-0 flex-1 gap-4">
              {CARDS.map((c, i) => (
                <GameCard key={c.title} card={c} selected={i === card} onSelect={() => open(i)} />
              ))}
            </div>
          </div>
        </div>
      </div>

      <EdgeBar onNavigate={onNavigate} />
    </section>
  );
}
