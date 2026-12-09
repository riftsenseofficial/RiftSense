import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Eye, Shield, Sparkles, Timer } from 'lucide-react';
import { computeTeamBalance, profileOf } from '../../engine/draftEngine';
import type { LiveAnalysis } from '../../engine/liveGameEngine';
import { useDDragon, type DDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import type { PlayerScout } from '../../scouting/api';
import { MOCK_SCOUTING } from '../../scouting/mock';
import { useScouting } from '../../scouting/store';
import { DDRAGON_CDN } from '../../services/ddragon';
import type { LiveGame, LivePlayer, Objective } from '../../types/live';
import { useGameMarks } from '../gameMarks';
import { CAMPS, campStatus, minimapRect } from '../jungle';
import { isAram, teamOf } from '../liveData';
import { useOverlaySettings } from '../settings';
import { useOverlayInfo } from '../useOverlayFeed';
import type { CoachCard } from '../useCoachLive';
import { CampIcon, ObjectiveIcon, clock } from './hudKit';
import { OBJ_COLOR } from './JungleTimers';

/**
 * v2.5.0 In-Game Overlay paket (8 komponenti). Six new widgets live here; the other two of the
 * eight are the existing Minimap Jungle Timers (JungleTimers.tsx) and the Level-Up indicator
 * (SkillLevelUp.tsx). One look for all of them: dark navy / slate glass, 1 px white/10 border,
 * Electric Blue #2563EB, Emerald #10B981, Gold #F59E0B, Crimson #EF4444, tabular numbers.
 *
 * What is real and what is not (shown in the UI too):
 *  - Taktički Savetnik: W-L / WR from match history (scouting report); in-game calls are rules on
 *    the Live Client sample (objective timers, gold, enemy items) + Coach cards from the server.
 *  - Objective tracker: Dragon / Baron / Herald / Grubs from Live Client events; camps: first
 *    spawn exact, respawn only after a camp is marked cleared (same marks as Jungle Timers).
 *  - Augment tiers: the Live Client API does NOT expose the augments on offer -> Preview only.
 *  - Health Relic: first spawn from the settings, respawn after a relic is marked taken; the
 *    minimap spots are approximate.
 *  - Control Wards: real, but only wards IN the enemy inventory (Live Client playerlist items).
 *    Placed wards are invisible to the API.
 *  - Matchup cards: rank / WR / KDA / Autofilled / Main from match history; "Lako za gank" is an
 *    estimate from the champion profile; "Dobar vision" has no data source -> Preview only.
 */

export const GLASS = 'rounded-xl border border-white/10 bg-[#0B0F19]/85 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.45)]';
export const GLASS_INNER = 'rounded-lg border border-white/10 bg-[#111622]/90';
export const PACK_COLORS = { blue: '#2563EB', emerald: '#10B981', gold: '#F59E0B', red: '#EF4444' } as const;

function PackTitle({ icon, children, right }: { icon: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[#2563EB]">{icon}</span>
      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-300">{children}</span>
      {right && <span className="ml-auto">{right}</span>}
    </div>
  );
}

const PreviewTag = () => (
  <span className="rounded-full border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-1.5 text-[9px] font-bold uppercase tracking-wide text-[#FBBF24]">Preview</span>
);

const pct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`);

function useViewport() {
  const [v, setV] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setV({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return v;
}

/** Live Client player -> Data Dragon champion (by slug first: any client language). */
function champOf(dd: DDragon, p: Pick<LivePlayer, 'championName' | 'championId'>) {
  if (p.championId) {
    const c = dd.championBySlug(p.championId);
    if (c) return c;
  }
  const name = p.championName.toLowerCase();
  return dd.allChampions().find((c) => c.name.toLowerCase() === name || c.id.toLowerCase() === name);
}

// ------------------------------------------------------------------ 1. Taktički Savetnik & Draft Advisor

interface Call { tone: 'blue' | 'emerald' | 'gold' | 'red'; title: string; text: string }
const TONE_TEXT = { blue: 'text-[#60A5FA]', emerald: 'text-[#34D399]', gold: 'text-[#FBBF24]', red: 'text-[#F87171]' } as const;
const TONE_DOT = { blue: 'bg-[#2563EB]', emerald: 'bg-[#10B981]', gold: 'bg-[#F59E0B]', red: 'bg-[#EF4444]' } as const;

const OBJ_SR: Record<Objective['kind'], string> = { Dragon: 'Zmaj', 'Elder Dragon': 'Elder zmaj', Baron: 'Baron', Herald: 'Herald', Voidgrubs: 'Voidgrubs' };

/** In-game tactical calls from the Live Client sample (rules, no server) + Coach cards from the server. */
function tacticalCalls(analysis: LiveAnalysis | null, coach: CoachCard[]): Call[] {
  const calls: Call[] = [];
  for (const c of coach.slice(0, 1)) {
    if (c.kind === 'card') calls.push({ tone: c.severity === 'critical' ? 'red' : 'blue', title: c.title, text: c.text });
  }
  const obj = analysis?.objectives.find((o) => (o.phase === 'prespawn' || o.phase === 'countdown') && o.secondsUntil !== null && o.secondsUntil <= 60);
  if (obj && obj.secondsUntil !== null) {
    calls.push({ tone: 'gold', title: `${OBJ_SR[obj.kind]} za ${clock(obj.secondsUntil)}`, text: 'Postavi vision oko pita i grupiši se sa timom 20 s ranije.' });
  }
  const spike = analysis?.goldSpike;
  if (spike?.ready && spike.target) calls.push({ tone: 'emerald', title: 'Vrati se u bazu', text: `Imaš ${spike.gold} zlata: ${spike.target.name} je spreman.` });
  const buy = analysis?.advice[0];
  if (buy && calls.length < 3) calls.push({ tone: 'blue', title: `Kupi ${buy.name}`, text: buy.reason });
  return calls.slice(0, 3);
}

const SAMPLE_CALLS: Call[] = [
  { tone: 'gold', title: 'Zmaj za 0:45', text: 'Postavi vision oko pita i grupiši se sa timom 20 s ranije.' },
  { tone: 'emerald', title: 'Vrati se u bazu', text: 'Imaš 1.300 zlata: Lost Chapter je spreman.' },
  { tone: 'red', title: 'Zed ima 6 killova', text: 'Igraj iza wave-a dok nemaš Zhonya.' },
];

function DraftRow({ p, label, dd }: { p: PlayerScout; label: string; dd: DDragon }) {
  const champ = p.champion_id ? dd.champion(p.champion_id) : undefined;
  const losses = Math.max(0, p.champion_games - p.champion_wins);
  return (
    <div className={cx(GLASS_INNER, 'flex items-center gap-2 px-2 py-1.5')}>
      {champ ? <img src={champ.iconUrl} alt="" className="h-8 w-8 rounded-md border border-white/10" /> : <span className="h-8 w-8 rounded-md bg-white/5" />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12px] font-bold text-white">{champ?.name ?? p.champion ?? '—'}</p>
        <p className="text-[10px] uppercase tracking-wide text-slate-400">{label}</p>
      </div>
      <div className="text-right tabular-nums">
        <p className="text-[12px] font-bold text-white">
          <span className="text-[#34D399]">{p.champion_wins}</span>-<span className="text-[#F87171]">{losses}</span>
        </p>
        <p className="text-[10.5px] text-slate-400">WR <span className="font-bold text-[#FBBF24]">{pct(p.winrate)}</span></p>
      </div>
    </div>
  );
}

export function TacticalAdvisor({ analysis, coachCards, preview }: { analysis: LiveAnalysis | null; coachCards: CoachCard[]; preview: boolean }) {
  const dd = useDDragon();
  const s = useScouting();
  const report = preview ? (s.report ?? MOCK_SCOUTING) : s.report;
  const me = report?.my_team.find((p) => p.is_me) ?? (preview ? report?.my_team[0] : undefined);
  const opp = me?.position ? report?.enemy_team.find((p) => p.position === me.position) : undefined;
  const draft = Boolean(me && report && (preview || report.phase === 'champ_select' || report.phase === 'loading'));
  const live = tacticalCalls(analysis, coachCards);
  const calls = live.length ? live : preview ? SAMPLE_CALLS : [];
  if (!draft && !calls.length) return null;
  return (
    <div className={cx(GLASS, 'flex w-[300px] flex-col gap-2 p-3')}>
      <PackTitle icon={<Sparkles size={12} />} right={preview ? <PreviewTag /> : undefined}>Taktički Savetnik</PackTitle>
      {draft && me && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Draft Advisor</p>
          <DraftRow p={preview && me.champion_games === 0 ? { ...me, champion_games: 42, champion_wins: 30, winrate: 0.6 } : me} label="Tvoj pik" dd={dd} />
          {opp && <DraftRow p={opp} label="Protivnik u liniji" dd={dd} />}
        </div>
      )}
      {calls.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {calls.map((c, i) => (
            <div key={`${c.title}-${i}`} className={cx(GLASS_INNER, 'flex items-start gap-2 px-2 py-1.5')}>
              <span className={cx('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', TONE_DOT[c.tone])} />
              <p className="text-[11.5px] leading-snug text-slate-300">
                <span className={cx('font-bold', TONE_TEXT[c.tone])}>{c.title}: </span>
                {c.text}
              </p>
            </div>
          ))}
        </div>
      )}
      <p className="text-right text-[9.5px] font-semibold uppercase tracking-[0.16em] text-slate-500">powered by RiftSense</p>
    </div>
  );
}

// ------------------------------------------------------------------ 3. Jungle & Objective Tracker strip

const STRIP_OBJECTIVES: Objective['kind'][] = ['Dragon', 'Baron', 'Herald', 'Voidgrubs'];

/** Cleared-camp marks of Jungle Timers (sessionStorage, written by useJungleTracker). Read-only here. */
function jungleMarks(): Record<string, number> {
  try {
    const raw = sessionStorage.getItem('riftsense:jungleCleared');
    return raw ? ((JSON.parse(raw) as { cleared?: Record<string, number> }).cleared ?? {}) : {};
  } catch {
    return {};
  }
}

function StripRow({ icon, left, color }: { icon: ReactNode; left: number | null; color: string }) {
  const up = left !== null && left <= 0;
  const warn = left !== null && left > 0 && left <= 15;
  return (
    <div className="flex h-[26px] items-center gap-1.5 px-1.5">
      <span className="flex h-5 w-5 items-center justify-center" style={{ color }}>{icon}</span>
      <span className={cx('w-9 text-right text-[12px] font-bold tabular-nums', up ? 'text-[#34D399]' : warn ? 'text-[#FBBF24]' : 'text-white')}>
        {left === null ? '–' : up ? 'UP' : left < 100 ? Math.ceil(left) : clock(left)}
      </span>
    </div>
  );
}

export function ObjectiveTracker({ game, preview }: { game: LiveGame; preview: boolean }) {
  const settings = useOverlaySettings();
  const vp = useViewport();
  if (!preview && isAram(game)) return null;
  const now = game.gameTime;
  const rect = minimapRect(settings.minimap, vp.w, vp.h);
  const team = teamOf(game) ?? 'ORDER';
  const marks = jungleMarks();
  const camps = CAMPS.filter((c) => c.side === team || c.kind === 'scuttle');
  const width = 72;
  const left = settings.minimap.side === 'right' ? rect.left - width - 8 : rect.left + rect.size + 8;
  return (
    <div className={cx(GLASS, 'pointer-events-none fixed flex flex-col py-1')} style={{ left, top: Math.max(8, rect.top + rect.size - 26 * 12 - 12), width }}>
      {STRIP_OBJECTIVES.map((kind) => {
        const o = game.objectives.find((x) => x.kind === kind);
        if (!o || o.status === 'expired') return null;
        const leftSec = o.status === 'up' ? 0 : o.status === 'taken' || o.spawnAt === null ? null : o.spawnAt - now;
        return <StripRow key={kind} icon={<ObjectiveIcon kind={kind} size={15} color={OBJ_COLOR[kind]} />} left={leftSec} color={OBJ_COLOR[kind]} />;
      })}
      <span className="mx-2 my-0.5 h-px bg-white/10" />
      {camps.map((c) => {
        const st = campStatus(c, now, marks[c.id], settings.campTimers);
        return <StripRow key={c.id} icon={<CampIcon kind={c.kind} size={15} color="#10B981" />} left={st.phase === 'up' ? 0 : st.secondsUntil} color="#10B981" />;
      })}
      {preview && <span className="px-1.5 pt-0.5 text-center"><PreviewTag /></span>}
    </div>
  );
}

// ------------------------------------------------------------------ 4. ARAM / Arena Augment tiers (Preview only)

const TIER_STYLE: Record<string, string> = {
  'S+': 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FBBF24]',
  A: 'border-[#10B981] bg-[#10B981]/20 text-[#34D399]',
  D: 'border-[#EF4444] bg-[#EF4444]/20 text-[#F87171]',
};
const SAMPLE_AUGMENTS = [
  { tier: 'S+', name: 'Ubrzanje sposobnosti', score: 121 },
  { tier: 'A', name: 'Vampirski udarac', score: 98 },
  { tier: 'D', name: 'Spor početak', score: 34 },
];

/**
 * Three frames over the three augment cards. The Live Client API does not say which augments are
 * offered, so this draws only in the Preview / "Testiraj overlay" sandbox; in a real game it
 * stays empty instead of guessing.
 */
export function AugmentTiers({ preview }: { preview: boolean }) {
  if (!preview) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-[56%] flex -translate-x-1/2 gap-[7vw]">
      {SAMPLE_AUGMENTS.map((a) => (
        <div key={a.name} className={cx(GLASS, 'flex w-[220px] flex-col items-center gap-1.5 px-3 py-2.5')}>
          <span className={cx('rounded-md border-2 px-3 py-0.5 text-[18px] font-black', TIER_STYLE[a.tier])}>{a.tier}</span>
          <p className="truncate text-[12px] font-semibold text-white">{a.name}</p>
          <p className="text-[11px] tabular-nums text-slate-400">
            Skor <span className="font-bold text-white">{a.score}</span>/150
          </p>
        </div>
      ))}
      <span className="absolute -bottom-6 left-1/2 -translate-x-1/2"><PreviewTag /></span>
    </div>
  );
}

// ------------------------------------------------------------------ 5. ARAM Health Relic pill

/** Approximate relic spots on the Howling Abyss minimap (0-1, y down). Same ids as the ARAM Health Timers panel. */
const RELIC_SPOTS = [
  { id: 'blue-outer', x: 0.36, y: 0.54 },
  { id: 'blue-inner', x: 0.27, y: 0.63 },
  { id: 'red-inner', x: 0.73, y: 0.37 },
  { id: 'red-outer', x: 0.64, y: 0.46 },
];

function Pill({ left, small }: { left: number; small?: boolean }) {
  const up = left <= 0;
  return (
    <span className={cx(GLASS, 'inline-flex items-center gap-1 rounded-full', small ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-3 py-1 text-[14px]')}>
      <Timer size={small ? 10 : 14} className={up ? 'text-[#10B981]' : 'text-slate-300'} />
      <span className={cx('font-bold tabular-nums', up ? 'text-[#34D399]' : left <= 15 ? 'text-[#FBBF24]' : 'text-white')}>{up ? 'UP' : clock(left)}</span>
    </span>
  );
}

export function RelicTimer({ game, preview }: { game: LiveGame; preview: boolean }) {
  const { relics, minimap } = useOverlaySettings();
  const vp = useViewport();
  const { marks } = useGameMarks('riftsense:aramRelics', preview ? undefined : game.gameTime);
  if (!preview && !isAram(game)) return null;
  const now = game.gameTime;
  const times = RELIC_SPOTS.map((r, i) => {
    const taken = marks[r.id];
    const at = preview ? now + 65 + i * 20 : taken !== undefined ? taken + relics.respawn : relics.first;
    return { ...r, left: at - now };
  });
  const next = times.reduce((a, b) => (a.left > 0 && (b.left <= 0 || a.left <= b.left) ? a : b));
  const rect = minimapRect(minimap, vp.w, vp.h);
  return (
    <>
      <div className="pointer-events-none fixed left-1/2 top-[45%] flex -translate-x-1/2 flex-col items-center gap-1">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-slate-300 [text-shadow:0_1px_3px_#000]">Health Relic</span>
        <Pill left={next.left} />
      </div>
      {times.map((r) => (
        <span key={r.id} className="pointer-events-none fixed -translate-x-1/2 -translate-y-1/2" style={{ left: rect.left + r.x * rect.size, top: rect.top + r.y * rect.size }}>
          <Pill left={r.left} small />
        </span>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ 6. Enemy Control Ward counter

export const CONTROL_WARD = 2055;
export const controlWardsOf = (p: LivePlayer) => p.items.filter((i) => i.id === CONTROL_WARD).reduce((n, i) => n + Math.max(1, i.count), 0);

export function ControlWards({ game, preview }: { game: LiveGame; preview: boolean }) {
  const dd = useDDragon();
  const team = teamOf(game);
  const enemies = game.players.filter((p) => (team ? p.team !== team : p.team === 'CHAOS'));
  if (!enemies.length) return null;
  return (
    <div className={cx(GLASS, 'flex w-[232px] flex-col gap-2 p-3')}>
      <PackTitle icon={<Eye size={12} />} right={preview ? <PreviewTag /> : undefined}>Control Wardovi</PackTitle>
      <div className="flex flex-wrap gap-2">
        {enemies.map((p, i) => {
          const n = controlWardsOf(p);
          const c = champOf(dd, p);
          return (
            <div key={`${p.championName}-${i}`} className="relative" title={`${c?.name ?? p.championName}: ${n} u inventaru`}>
              {c ? <img src={c.iconUrl} alt="" className="h-9 w-9 rounded-lg border border-[#EF4444]/50" /> : <span className="block h-9 w-9 rounded-lg bg-white/5" />}
              <span className={cx('absolute -bottom-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border px-1 text-[11px] font-black tabular-nums',
                n > 0 ? 'border-[#F59E0B] bg-[#0B0F19] text-[#FBBF24]' : 'border-white/15 bg-[#0B0F19] text-slate-500')}>
                {n}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-[9.5px] text-slate-500">Broj u inventaru protivnika (postavljeni wardovi se ne vide).</p>
    </div>
  );
}

// ------------------------------------------------------------------ 7. Pre-Game / Loading Screen matchup cards

const SPELL = { flash: 4, ignite: 14, smite: 11, teleport: 12, heal: 7, exhaust: 3, barrier: 21 };
const SAMPLE_SEATS: Record<number, { spells: number[]; keystone: number }> = {
  0: { spells: [SPELL.flash, SPELL.teleport], keystone: 8010 },
  1: { spells: [SPELL.flash, SPELL.smite], keystone: 8112 },
  2: { spells: [SPELL.flash, SPELL.ignite], keystone: 8112 },
  3: { spells: [SPELL.flash, SPELL.heal], keystone: 8008 },
  4: { spells: [SPELL.flash, SPELL.exhaust], keystone: 8214 },
};

interface Tag { label: string; cls: string; hint: string }
function matchupTags(p: PlayerScout, dd: DDragon, preview: boolean, i: number): Tag[] {
  const tags: Tag[] = [];
  if (p.badges.some((b) => b.id === 'autofill')) tags.push({ label: 'Autofilled', cls: 'border-[#EF4444]/50 text-[#F87171]', hint: 'Ne igra svoju glavnu rolu (istorija mečeva).' });
  if (p.badges.some((b) => b.id === 'otp') || p.champion_games >= 30) tags.push({ label: 'Main', cls: 'border-[#F59E0B]/50 text-[#FBBF24]', hint: `${p.champion_games} mečeva na ovom šampionu.` });
  const prof = p.champion_id ? profileOf(dd, p.champion_id) : undefined;
  if (prof && !prof.flags.includes('dive') && !prof.flags.includes('tank') && prof.flags.includes('ranged')) {
    tags.push({ label: 'Lako za gank', cls: 'border-[#10B981]/50 text-[#34D399]', hint: 'Procjena: domet bez dash-a ili tanka (profil šampiona).' });
  }
  if (preview && i % 2 === 1) tags.push({ label: 'Dobar vision', cls: 'border-[#2563EB]/60 text-[#60A5FA]', hint: 'Samo Preview: vision podaci protivnika nisu dostupni.' });
  return tags;
}

function MatchupCard({ p, i, preview }: { p: PlayerScout; i: number; preview: boolean }) {
  const dd = useDDragon();
  const champ = p.champion_id ? dd.champion(p.champion_id) : undefined;
  const bal = useMemo(() => (dd.ready && p.champion_id ? computeTeamBalance([p.champion_id], dd) : null), [dd, p.champion_id]);
  const seat = preview ? SAMPLE_SEATS[i] : undefined;
  const tags = matchupTags(p, dd, preview, i);
  return (
    <div className={cx(GLASS, 'flex w-[176px] flex-col overflow-hidden')}>
      <div className="relative h-[86px] w-full bg-[#111622]">
        {champ && (
          <img src={`${DDRAGON_CDN}/cdn/img/champion/centered/${champ.id}_0.jpg`} alt="" className="h-full w-full object-cover object-top opacity-90"
            onError={(e) => (e.currentTarget.style.display = 'none')} />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0F19] via-[#0B0F19]/30 to-transparent" />
        <div className="absolute bottom-1.5 left-2 right-2 flex items-end justify-between gap-1">
          <p className="truncate text-[13px] font-black text-white [text-shadow:0_1px_3px_#000]">{champ?.name ?? p.champion ?? '?'}</p>
          {seat && (
            <span className="flex shrink-0 gap-0.5">
              {seat.spells.map((s) => dd.spell(s)?.iconUrl).filter(Boolean).map((u) => <img key={u} src={u} alt="" className="h-4 w-4 rounded-sm border border-white/20" />)}
              {dd.perkIcon(seat.keystone) && <img src={dd.perkIcon(seat.keystone)} alt="" className="h-4 w-4 rounded-full bg-black/60" />}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1.5 px-2 pb-2 pt-1.5">
        <p className="truncate text-[10.5px] text-slate-400">{p.riot_id?.split('#')[0] ?? '—'} · {p.rank ?? 'Unranked'}</p>
        <div className="flex min-h-[18px] flex-wrap gap-1">
          {tags.map((t) => (
            <span key={t.label} title={t.hint} className={cx('rounded-full border bg-white/5 px-1.5 text-[9.5px] font-bold', t.cls)}>{t.label}</span>
          ))}
        </div>
        <div className="flex justify-between text-[11px] tabular-nums">
          <span className="text-slate-400">WR <b className="text-white">{pct(p.winrate)}</b></span>
          <span className="text-slate-400">KDA <b className="text-white">{p.champion_kda?.toFixed(1) ?? '–'}</b></span>
        </div>
        {bal && bal.picked > 0 && (
          <div className="flex flex-col gap-0.5">
            <div className="flex h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full bg-[#F59E0B]" style={{ width: `${bal.adPercent}%` }} />
              <div className="h-full bg-[#2563EB]" style={{ width: `${bal.apPercent}%` }} />
              <div className="h-full bg-white/80" style={{ width: `${bal.truePercent}%` }} />
            </div>
            <p className="flex justify-between text-[9.5px] font-semibold tabular-nums">
              <span className="text-[#FBBF24]">{bal.adPercent}% AD</span>
              <span className="text-[#60A5FA]">{bal.apPercent}% AP</span>
              <span className="text-slate-300">{bal.truePercent}% True</span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/** Enemy team on the loading screen, one column per player (3-5). Hides when the match starts. */
export function MatchupCards({ game, preview }: { game: LiveGame | null; preview: boolean }) {
  const s = useScouting();
  const info = useOverlayInfo();
  const report = preview ? (s.report?.phase === 'loading' ? s.report : MOCK_SCOUTING) : s.report;
  if (!report || report.phase !== 'loading' || !report.enemy_team.length) return null;
  if (!preview && (game?.gameTime ?? 0) > 0 && info.clickThrough) return null;
  const enemies = report.enemy_team.slice(0, 5);
  return (
    <div className="flex flex-col items-center gap-1.5">
      <PackTitle icon={<Shield size={12} />} right={preview ? <PreviewTag /> : undefined}>Matchup · protivnici</PackTitle>
      <div className="flex gap-2">
        {enemies.map((p, i) => <MatchupCard key={`${p.riot_id ?? p.champion_id ?? i}`} p={p} i={i} preview={preview} />)}
      </div>
    </div>
  );
}

