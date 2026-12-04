import { Coins, Droplets, HeartPulse, ShieldOff, TrendingUp } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { profileOf } from '../../engine/draftEngine';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { useScouting } from '../../scouting/store';
import type { LiveGame, LivePlayer } from '../../types/live';
import { findLiveChampion } from '../../lib/liveChampion';
import { useGameMarks } from '../gameMarks';
import {
  antiHealOf,
  benchmark,
  fmt,
  goldEarned,
  hasIgnite,
  INHIB_RESPAWN,
  inhibTimers,
  isAram,
  isHealingItem,
  teamItemValue,
  teamOf,
} from '../liveData';
import { useOverlaySettings } from '../settings';
import { useOverlayInfo } from '../useOverlayFeed';
import { HudCard, HudTitle, InhibitorIcon, TEAM_COLOR, TimerText, timerState } from './hudKit';

interface P {
  game: LiveGame;
  preview: boolean;
}

function Panel({ title, icon, children, className }: { title: string; icon: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('glass-hud flex flex-col gap-1.5 rounded-xl px-3 py-2 text-[12px]', className)}>
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-muted">
        {icon}
        {title}
      </p>
      {children}
    </div>
  );
}

const sideLabel = (team: string, mine: string | null) => (team === mine ? 'Your' : 'Enemy');

// ------------------------------------------------------------------ 2. Inhibitor Timers

export function InhibitorTimers({ game, preview }: P) {
  const mine = teamOf(game);
  const now = game.gameTime;
  const list = preview
    ? [
        { key: '2C', team: 'CHAOS' as const, lane: 'Mid' as const, respawnAt: now + 212 },
        { key: '1R', team: 'ORDER' as const, lane: 'Bot' as const, respawnAt: now + 12 },
      ]
    : inhibTimers(game.events, now);
  if (!list.length) return null;
  return (
    <HudCard className="flex w-[200px] flex-col gap-1.5 p-2">
      <HudTitle icon={<InhibitorIcon size={12} />}>Inhibitors</HudTitle>
      {list.map((t) => {
        const left = t.respawnAt - now;
        const color = TEAM_COLOR[t.team];
        const ours = t.team === mine;
        const state = timerState(left);
        return (
          <div key={t.key} data-state={state} className="rs-tile flex flex-col gap-1 px-2 py-1.5">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md" style={{ background: `${color}22`, boxShadow: `inset 0 0 0 1px ${color}66` }}>
                <InhibitorIcon size={15} color={color} />
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block text-[12px] font-bold text-white">{t.lane}</span>
                <span className="block text-[9.5px] font-semibold uppercase tracking-[0.12em]" style={{ color }}>
                  {sideLabel(t.team, mine)}
                </span>
              </span>
              <span className="ml-auto text-[15px] leading-none">
                <TimerText left={left} />
              </span>
            </div>
            <div className="rs-bar">
              <span style={{ width: `${Math.max(0, Math.min(100, (100 * left) / INHIB_RESPAWN))}%`, background: state === 'warn' ? '#F59E0B' : ours ? '#10B981' : color }} />
            </div>
          </div>
        );
      })}
    </HudCard>
  );
}

// ------------------------------------------------------------------ 4. Real-Time Stats

export function RealTimeStats({ game }: P) {
  const scouting = useScouting();
  const me = game.players.find((p) => p.isActive);
  const a = game.active;
  if (!a || game.gameTime < 60) return null;
  const minutes = game.gameTime / 60;
  const cs = a.cs / minutes;
  const gold = goldEarned(game) / minutes;
  const myScout = scouting.report?.my_team.find((p) => p.is_me);
  const bench = benchmark(myScout?.tier, me?.position || myScout?.position);
  const tierName = bench.tier.charAt(0) + bench.tier.slice(1).toLowerCase();
  const Row = ({ label, value, avg, digits }: { label: string; value: number; avg: number; digits: number }) => {
    const diff = value - avg;
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink-muted">{label}</span>
        <span className="num font-bold text-ink">{value.toFixed(digits)}</span>
        <span className={cx('num w-[86px] text-right text-[11px]', diff >= 0 ? 'text-status-success-text' : 'text-status-danger-text')}>
          {diff >= 0 ? '+' : ''}
          {diff.toFixed(digits)} vs {avg.toFixed(digits)}
        </span>
      </div>
    );
  };
  return (
    <Panel title={`Live stats · ${tierName} average`} icon={<TrendingUp size={12} />} className="w-[250px]">
      <Row label="CS/min" value={cs} avg={bench.cs} digits={1} />
      <Row label="Gold/min" value={gold} avg={bench.gold} digits={0} />
    </Panel>
  );
}

// ------------------------------------------------------------------ 5. Gold & Item Comparison

export function GoldItemComparison({ game }: P) {
  const mine = teamOf(game);
  if (!mine) return null;
  const enemy = mine === 'ORDER' ? 'CHAOS' : 'ORDER';
  const a = teamItemValue(game, mine);
  const b = teamItemValue(game, enemy);
  if (a + b <= 0) return null;
  const diff = a - b;
  const share = (100 * a) / (a + b);
  const k = (n: number) => `${(n / 1000).toFixed(1)}k`;
  return (
    <Panel title="Item value" icon={<Coins size={12} />} className="w-[260px]">
      <div className="flex items-center justify-between">
        <span className="num font-bold text-status-success-text">{k(a)}</span>
        <span className={cx('num text-[11.5px] font-bold', diff >= 0 ? 'text-status-success-text' : 'text-status-danger-text')}>
          {diff >= 0 ? '+' : '−'}
          {Math.abs(diff).toLocaleString('en-US')}g
        </span>
        <span className="num font-bold text-status-danger-text">{k(b)}</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-status-danger/60">
        <div className="h-full bg-status-success" style={{ width: `${share}%` }} />
      </div>
      <p className="text-[10px] text-ink-muted">Your team vs enemy: gold spent on items (the game shares no one else’s pocket gold).</p>
    </Panel>
  );
}

// ------------------------------------------------------------------ 6. Healing Item Tracker

export function HealingTracker({ game }: P) {
  const dd = useDDragon();
  const mine = teamOf(game);
  const data = useMemo(() => {
    if (!mine || !dd.ready) return null;
    const idOf = (p: LivePlayer) => findLiveChampion(dd.allChampions(), p)?.key ?? 0;
    const enemies = game.players.filter((p) => p.team !== mine);
    const allies = game.players.filter((p) => p.team === mine);
    const healChamps = enemies.filter((p) => profileOf(dd, idOf(p))?.flags.includes('heal'));
    const healItems = enemies.flatMap((p) => p.items.filter((i) => isHealingItem(i.id)).map((i) => ({ p, i })));
    const anti = allies
      .map((p) => ({ p, items: antiHealOf(p), ignite: hasIgnite(p) }))
      .filter((x) => x.items.length || x.ignite);
    return { healChamps, healItems, anti };
  }, [game, mine, dd]);
  if (!data || (!data.healChamps.length && !data.healItems.length)) return null;
  const need = data.healChamps.length + data.healItems.length >= 3 && data.anti.every((x) => !x.items.length);
  return (
    <Panel title="Healing" icon={<HeartPulse size={12} />} className="w-[250px]">
      <div className="flex items-center justify-between">
        <span className="text-ink-muted">Enemy healers</span>
        <span className="num font-bold text-status-danger-text">{data.healChamps.length} champ · {data.healItems.length} items</span>
      </div>
      {data.healChamps.length > 0 && <p className="truncate text-[11px] text-ink-body">{data.healChamps.map((p) => p.championName).join(', ')}</p>}
      <div className="flex items-start gap-1.5 text-[11px]">
        <ShieldOff size={12} className="mt-0.5 shrink-0 text-brand-accent" />
        {data.anti.length ? (
          <span className="text-ink-body">
            Anti-heal: {data.anti.map((x) => `${x.p.championName}${x.items.length ? '' : ' (Ignite)'}`).join(', ')}
          </span>
        ) : (
          <span className="text-status-warning-text">No Grievous Wounds on your team yet</span>
        )}
      </div>
      {need && (
        <p className="flex items-center gap-1 text-[11px] font-semibold text-status-warning-text">
          <Droplets size={12} /> Buy anti-heal: they heal a lot
        </p>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ 8. ARAM Health Timers

const RELICS = [
  { id: 'blue-outer', label: 'Blue side · outer' },
  { id: 'blue-inner', label: 'Blue side · inner' },
  { id: 'red-inner', label: 'Red side · inner' },
  { id: 'red-outer', label: 'Red side · outer' },
];

export function AramRelics({ game, preview }: P) {
  const { relics } = useOverlaySettings();
  const info = useOverlayInfo();
  const { marks, toggle } = useGameMarks('riftsense:aramRelics', preview ? undefined : game.gameTime);
  if (!preview && !isAram(game)) return null;
  const now = game.gameTime;
  const interactive = !info.clickThrough;
  return (
    <Panel title="Health Relics" icon={<HeartPulse size={12} />} className="w-[220px]">
      {RELICS.map((r, i) => {
        const taken = marks[r.id];
        const at = preview && i === 1 ? now + 23 : taken !== undefined ? taken + relics.respawn : relics.first;
        const left = at - now;
        return (
          <button
            key={r.id}
            type="button"
            disabled={!interactive}
            onClick={() => toggle(r.id, taken !== undefined ? taken + relics.respawn : undefined)}
            className={cx('flex items-center justify-between gap-2 rounded px-1 text-left', interactive && 'pointer-events-auto hover:bg-white/5')}
          >
            <span className="text-ink-body">{r.label}</span>
            <span className={cx('num font-bold', left > 0 ? 'text-ink' : 'text-status-success-text')}>{left > 0 ? fmt(left) : 'UP'}</span>
          </button>
        );
      })}
      <p className="text-[10px] text-ink-muted">{interactive ? 'Click a relic when it is taken.' : 'Alt+O, then click a relic when it is taken.'}</p>
    </Panel>
  );
}
