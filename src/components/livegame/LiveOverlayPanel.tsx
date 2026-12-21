import { invoke } from '@tauri-apps/api/core';
import { Castle, Clock, Hammer, Lock, MousePointerClick, Unlock, Volume2, VolumeX, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { dynamicBuild } from '../../engine/dynamicBuild';
import { skillPlan } from '../../engine/championGuide';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { findLiveChampion } from '../../lib/liveChampion';
import { isTauri } from '../../lib/tauri';
import { loadCurrentBuild } from '../../overlay/buildStore';
import { INHIB_RESPAWN, inhibTimers, teamOf } from '../../overlay/liveData';
import { mockGame } from '../../overlay/mockLive';
import { useOverlayInfo } from '../../overlay/useOverlayFeed';
import { testVoice, useVoiceSettings } from '../../overlay/voice';
import { OBJ_COLOR, OBJ_RESPAWN } from '../../overlay/widgets/JungleTimers';
import { ObjectiveIcon, RingTimer, InhibitorIcon, clock } from '../../overlay/widgets/hudKit';
import type { LiveGame, Objective } from '../../types/live';
import { DT } from '../livedraft/ui';

/** Hextech glass card of the main window (same language as the in-game .rs-card). */
function Glass({ title, icon, right, children, className }: { title: string; icon: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section
      className={cx('flex flex-col gap-2.5 rounded-xl border border-[#7B5CFA]/35 p-3.5 shadow-[0_8px_26px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(110,231,183,0.08)]', className)}
      style={{ background: 'linear-gradient(180deg, rgba(123, 92, 250,0.07) 0%, rgba(123, 92, 250,0) 40%), rgba(13,17,24,0.92)' }}
    >
      <div className="flex items-center gap-1.5">
        <span className="text-[#7B5CFA]">{icon}</span>
        <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#9CA3AF]">{title}</span>
        {right && <span className="ml-auto">{right}</span>}
      </div>
      {children}
    </section>
  );
}

const OBJ_LABEL: Record<Objective['kind'], string> = { Dragon: 'Dragon', 'Elder Dragon': 'Elder', Baron: 'Baron', Herald: 'Herald', Voidgrubs: 'Grubs' };

function Objectives({ game }: { game: LiveGame }) {
  const list = game.objectives.filter((o) => o.status !== 'expired');
  if (!list.length) return <p className="text-[12px] text-ink-muted">Objective timers start with the match.</p>;
  return (
    <div className="grid grid-cols-2 gap-2 min-[700px]:grid-cols-4">
      {list.map((o) => {
        const until = o.spawnAt !== null ? o.spawnAt - game.gameTime : null;
        const up = o.status === 'up' || (until !== null && until <= 0 && o.status !== 'taken');
        const left = up ? 0 : (until ?? OBJ_RESPAWN[o.kind]);
        return (
          <div key={o.kind} className={cx('flex items-center gap-2 rounded-lg px-2 py-1.5', DT.raised)} title={o.detail ?? undefined}>
            <RingTimer left={o.status === 'taken' ? OBJ_RESPAWN[o.kind] : left} total={OBJ_RESPAWN[o.kind]} size={38} color={OBJ_COLOR[o.kind]}>
              <ObjectiveIcon kind={o.kind} size={17} color={OBJ_COLOR[o.kind]} />
            </RingTimer>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9CA3AF]">{OBJ_LABEL[o.kind]}</p>
              <p className={cx('num text-[14px] font-bold leading-tight', up ? 'text-[#34D399]' : left <= 30 ? 'text-[#FBBF24]' : 'text-ink')}>
                {o.status === 'taken' ? 'Taken' : up ? 'UP' : clock(left)}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Inhibitors({ game }: { game: LiveGame }) {
  const mine = teamOf(game);
  const down = inhibTimers(game.events, game.gameTime);
  if (!down.length) return <p className="text-[12px] text-ink-muted">All inhibitors are standing.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {down.map((t) => {
        const left = t.respawnAt - game.gameTime;
        const color = t.team === 'ORDER' ? '#3B82F6' : '#EF4444';
        return (
          <div key={t.key} className={cx('flex items-center gap-2 rounded-lg px-2 py-1.5', DT.raised)}>
            <RingTimer left={left} total={INHIB_RESPAWN} size={34} color={color}>
              <InhibitorIcon size={15} color={color} />
            </RingTimer>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9CA3AF]">
                {t.team === mine ? 'Your' : 'Enemy'} {t.lane}
              </p>
              <p className="num text-[14px] font-bold leading-tight text-ink">{clock(left)}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SkillPath({ game }: { game: LiveGame }) {
  const dd = useDDragon();
  const me = game.active;
  const champ = me ? findLiveChampion(dd.allChampions(), me) : undefined;
  const plan = champ ? skillPlan(dd, champ.key) : null;
  if (!me || !plan) return <p className="text-[12px] text-ink-muted">Shows your 1-18 skill order once your champion is known.</p>;
  const spent = me.abilities.reduce((n, a) => n + (a.key === 'Q' || a.key === 'W' || a.key === 'E' || a.key === 'R' ? a.level : 0), 0);
  const nextLevel = Math.min(18, spent + 1);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(18, minmax(0, 1fr))' }}>
        {plan.levels.map((k, i) => {
          const lv = i + 1;
          const done = lv <= spent;
          const now = lv === nextLevel && me.level >= lv;
          return (
            <div
              key={lv}
              className={cx(
                'flex flex-col items-center rounded-md border py-1 text-center',
                now ? 'border-[#7B5CFA] bg-[#7B5CFA]/20 shadow-[0_0_10px_rgba(123, 92, 250,0.35)]' : done ? 'border-[#2A2F3D] bg-[#20242E] opacity-60' : 'border-[#2A2F3D] bg-[#181B22]',
              )}
            >
              <span className="num text-[9px] text-ink-muted">{lv}</span>
              <span className={cx('text-[13px] font-extrabold', k === 'R' ? 'text-[#FBBF24]' : 'text-ink')}>{k}</span>
            </div>
          );
        })}
      </div>
      <p className="text-[11.5px] text-ink-muted">
        Max order <span className="font-semibold text-ink">{plan.priority.join(' > ')}</span> · R at 6 / 11 / 16
        {me.level > spent ? <span className="ml-1 font-semibold text-[#34D399]">· level {plan.levels[spent]} now</span> : null}
      </p>
    </div>
  );
}

function ItemAdvice({ game }: { game: LiveGame }) {
  const dd = useDDragon();
  const build = useMemo(() => loadCurrentBuild(), [game.active?.championName]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = useMemo(() => (dd.ready && game.active ? dynamicBuild(game, dd, build) : null), [game, dd, build]);
  const gold = game.active?.currentGold ?? 0;
  if (!result?.picks.length) return <p className="text-[12px] text-ink-muted">Item advice appears once the match has data.</p>;
  return (
    <div className="flex flex-col gap-1.5">
      {result.threatNote && <p className="text-[11px] leading-snug text-ink-muted">{result.threatNote}</p>}
      {result.picks.slice(0, 2).map((p, i) => {
        const icon = dd.item(p.itemId)?.iconUrl;
        return (
          <div key={p.itemId} className={cx('flex items-center gap-2.5 rounded-lg border px-2 py-1.5', i === 0 ? 'border-[#7B5CFA]/60 bg-[#7B5CFA]/10' : 'border-[#2A2F3D] bg-[#20242E]')}>
            {icon ? <img src={icon} alt="" className="h-8 w-8 shrink-0 rounded border border-[#2A2F3D]" /> : <span className="h-8 w-8 shrink-0 rounded bg-[#181B22]" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-bold text-ink">
                {p.name}
                {p.kind !== 'core' && p.kind !== 'boots' && <span className="ml-1.5 rounded bg-[#F59E0B]/15 px-1 text-[9.5px] font-bold uppercase text-[#FBBF24]">adapt</span>}
              </p>
              <p className="truncate text-[11px] text-ink-muted" title={p.reason}>{p.reason}</p>
              {p.math && <p className="num truncate text-[10.5px] text-ink-muted" title={p.math}>{p.math}</p>}
            </div>
            <span className="num shrink-0 text-[11px] font-semibold text-[#34D399]" title="Fit for this game right now (enemy gold / KDA shares + meta win-rate delta)">{p.fit}%</span>
            <span className={cx('num shrink-0 text-[11px] font-semibold', gold >= p.cost ? 'text-[#34D399]' : 'text-ink-muted')}>
              {gold >= p.cost ? 'Ready' : `${Math.ceil(p.cost - gold)}g`}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Runs the sample game clock while there is no live match. */
function useSampleGame(on: boolean): LiveGame | null {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!on) return;
    const start = Date.now();
    const id = window.setInterval(() => setT(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return on ? mockGame(t) : null;
}

/**
 * League > Live Game > In-Game Overlay: what the overlay shows right now, from the same Live Client
 * data (objective rings, inhibitors, skill order 1-18, item advice), plus overlay lock state and
 * voice alerts. Without a match it runs on a sample game, clearly labelled.
 */
export default function LiveOverlayPanel({ live, onOpenSettings }: { live: LiveGame | null; onOpenSettings: () => void }) {
  const sample = useSampleGame(!live);
  const game = live ?? sample!;
  const info = useOverlayInfo();
  const voice = useVoiceSettings();

  const run = (cmd: string, args?: Record<string, unknown>) => {
    if (isTauri()) void invoke(cmd, args).catch(() => undefined);
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Overlay state: visible, click-through (F9 to unlock and move panels), voice */}
      <div className={cx('flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[#2A2F3D] px-4 py-2.5 text-[12px]', DT.card)}>
        <span className="flex items-center gap-1.5 font-semibold text-ink">
          <span className={cx('h-2 w-2 rounded-full', info.visible ? 'bg-[#7B5CFA] shadow-[0_0_8px_#7B5CFA]' : 'bg-[#475569]')} />
          Overlay {info.visible ? 'on screen' : 'hidden'}
        </span>
        <span className={cx('flex items-center gap-1.5', info.clickThrough ? 'text-[#34D399]' : 'text-[#FBBF24]')}>
          {info.clickThrough ? <Lock size={13} /> : <Unlock size={13} />}
          {info.clickThrough ? 'Locked: clicks go to the game' : 'Unlocked: drag panels, F9 to lock'}
        </span>
        <span className="flex items-center gap-1.5 text-ink-muted">
          {voice.enabled ? <Volume2 size={13} className="text-[#34D399]" /> : <VolumeX size={13} />}
          Voice {voice.enabled ? `on · ${voice.lang.toUpperCase()}` : 'off'}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => run(info.visible ? 'overlay_hide' : 'overlay_show')} className="rounded-lg border border-[#2A2F3D] px-3 py-1 font-semibold text-ink-body transition hover:text-ink">
            {info.visible ? 'Hide overlay' : 'Show overlay'}
          </button>
          <button
            type="button"
            onClick={() => run('overlay_set_click_through', { enabled: !info.clickThrough })}
            className="flex items-center gap-1.5 rounded-lg border border-[#2A2F3D] px-3 py-1 font-semibold text-ink-body transition hover:text-ink"
          >
            <MousePointerClick size={13} /> {info.clickThrough ? 'Unlock panels (F9)' : 'Lock (F9)'}
          </button>
          <button type="button" onClick={() => void testVoice(voice)} className="rounded-lg border border-[#7B5CFA]/50 px-3 py-1 font-semibold text-[#6EE7B7] transition hover:bg-[#7B5CFA]/10">
            Test Voice
          </button>
          <button type="button" onClick={onOpenSettings} className="rounded-lg bg-[#7B5CFA] px-3 py-1 font-bold text-[#04130D] transition hover:brightness-110">
            Overlay Settings
          </button>
        </div>
      </div>

      {!live && (
        <p className="text-[11.5px] text-ink-muted">
          No match running: this is a <span className="font-semibold text-ink-body">sample game</span>. In a real match every card below reads the game’s own Live Client data
          once a second.
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 min-[1000px]:grid-cols-2">
        <Glass title="Jungle & Objective Timers" icon={<Clock size={14} />} right={<span className="num text-[11px] text-ink-muted">{clock(game.gameTime)}</span>}>
          <Objectives game={game} />
        </Glass>
        <Glass title="Inhibitors" icon={<Castle size={14} />}>
          <Inhibitors game={game} />
        </Glass>
        <Glass title="Skill Level-Up 1-18" icon={<Wand2 size={14} />} className="min-[1000px]:col-span-2">
          <SkillPath game={game} />
        </Glass>
        <Glass title="Live Item Adjustment" icon={<Hammer size={14} />} className="min-[1000px]:col-span-2">
          <ItemAdvice game={game} />
        </Glass>
      </div>
    </div>
  );
}
