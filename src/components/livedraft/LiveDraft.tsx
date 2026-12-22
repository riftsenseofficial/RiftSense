import { useEffect, useMemo, useRef, useState } from 'react';
import { Lightbulb, Loader2, Users } from 'lucide-react';
import ScoutingPanel, { type SeatFallback } from '../scouting/ScoutingPanel';
import DdIcon from '../DdIcon';
import BuildsView from './BuildsView';
import { DamageBar } from './bits';
import SuggestionsView from './SuggestionsView';
import { DT, SELECT_CLS, Toggle } from './ui';
import { useLcu } from '../../context/LcuContext';
import { makePresets } from '../../engine/buildPresets';
import { ROLE_UI } from '../../engine/championGuide';
import { computeTeamBalance, profileOf } from '../../engine/draftEngine';
import { ROLES, type DraftAnalysis, type Role } from '../../engine/types';
import { useAutoImport } from '../../hooks/useAutoImport';
import { useAutoItemSet } from '../../hooks/useAutoItemSet';
import { useBan } from '../../hooks/useBan';
import { usePick } from '../../hooks/usePick';
import { useDDragon } from '../../hooks/useDDragon';
import { useAdaptiveBuild, useDraftAnalysis } from '../../hooks/useDraftAnalysis';
import { usePlayerPool } from '../../hooks/usePlayerPool';
import { eligibleFor } from '../../engine/championPool';
import { useLcuImport } from '../../hooks/useLcuImport';
import { useLiveDraftPrefs } from '../../hooks/useLiveDraftPrefs';
import { useLiveGame } from '../../hooks/useLiveGame';
import type { ChampSelectSession, CsPlayer } from '../../types/lcu';
import type { LiveGame, LivePlayer } from '../../types/live';
import { useShardOptions } from '../../hooks/useShardOptions';
import { saveCurrentBuild } from '../../overlay/buildStore';
import { popularSpells, vsEnemySpells, type SpellMode } from '../../engine/spells';
import { useBuildStats } from '../../services/metaApi';
import { pageReason } from '../../engine/runeReasons';
import { cx } from '../../lib/cx';
import { briefWhyLines, useCoachBrief } from '../../coach/useCoachBrief';

const SPELL_MODE_KEY = 'riftsense:spell-mode';
const CUSTOM_SPELLS_KEY = 'riftsense:custom-spells';
function readPref<T extends string>(key: string, d: T, allowed: T[]): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : d;
  } catch {
    return d;
  }
}
function writePref(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}
function readCustom(): [number, number] {
  try {
    const v = JSON.parse(localStorage.getItem(CUSTOM_SPELLS_KEY) ?? 'null') as unknown;
    if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && x > 0) && v[0] !== v[1]) return [v[0], v[1]];
  } catch {
    /* ignore */
  }
  return [4, 12];
}

/** Last real champion select, kept for the loading screen and the game (module level: survives tab switches). */
let lastChampSelect: ChampSelectSession | null = null;

/** Champion select stand-in built from the Live Client player list (app started mid game). */
function sessionFromLive(game: LiveGame, dd: ReturnType<typeof useDDragon>): ChampSelectSession | null {
  const me = game.players.find((p) => p.isActive);
  if (!me) return null;
  const idOf = (name: string) => dd.allChampions().find((c) => c.name.toLowerCase() === name.toLowerCase())?.key ?? 0;
  const pos = (p: string): CsPlayer['assignedPosition'] => (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(p) ? (p as CsPlayer['assignedPosition']) : '');
  const seat = (p: LivePlayer, i: number): CsPlayer => {
    const [gameName = '', tagLine = ''] = (p.riotId || '').split('#');
    const id = idOf(p.championName);
    return { cellId: i, championId: id, hoveredChampionId: 0, locked: true, assignedPosition: pos(p.position), puuid: '', gameName, tagLine, spell1Id: 0, spell2Id: 0, isLocal: p.isActive };
  };
  const all = game.players.map(seat);
  const myTeam = all.filter((_, i) => game.players[i]!.team === me.team);
  const theirTeam = all.filter((_, i) => game.players[i]!.team !== me.team);
  return { phase: 'GAME', timerEndsAtMs: null, isInfinite: true, localPlayerCellId: all.find((p) => p.isLocal)?.cellId ?? 0, myTeam, theirTeam, bans: { myTeam: [], theirTeam: [] }, isCustomGame: false, myBanTurn: false };
}

const isRole = (v: string | undefined): v is Role => Boolean(v) && (ROLES as string[]).includes(v as string);
const QUEUES = [
  { id: 'ranked-solo', label: 'Ranked Solo' },
  { id: 'ranked-flex', label: 'Ranked Flex' },
  { id: 'normal', label: 'Normal Draft' },
];

/**
 * Live Draft workspace: view switcher + context bar, then either Suggestions (bans + picks)
 * or Builds (presets, runes, abilities, items). Only a REAL champion select drives it:
 * LCU /lol-champ-select/v1/session -> analyzeDraft -> picks / bans -> build presets -> import.
 * Outside champion select it shows a clean "waiting for a match" state.
 */
export default function LiveDraft() {
  const lcu = useLcu();
  const dd = useDDragon();
  const shardSlots = useShardOptions();
  const { prefs, toggleFavorite, setQueue, setSync, setLayout } = useLiveDraftPrefs();
  const { importBuild, busy, canImport, last } = useLcuImport();

  const [view, setView] = useState<'scouting' | 'suggestions' | 'builds'>('suggestions');
  const [roleFallback, setRoleFallback] = useState<Role>('MIDDLE');
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [vs, setVs] = useState<'auto' | 'none' | number>('auto');
  const [presetId, setPresetId] = useState('adaptive');

  const live = lcu.status === 'connected' && lcu.gameflow === 'ChampSelect' && lcu.champSelect !== null;
  const inGame = lcu.status === 'connected' && ['GameStart', 'InProgress', 'Reconnect'].includes(lcu.gameflow);
  // The last champion select stays available on the loading screen and in game, so Builds (items,
  // runes, skills of YOUR champion) can be opened at any time and nothing is stuck on Scouting.
  if (live && lcu.champSelect) lastChampSelect = lcu.champSelect;
  else if (!inGame) lastChampSelect = null;
  // App opened mid game (no champion select seen): both teams from the Live Client API.
  const liveGame = useLiveGame().game;
  const fromLive = useMemo(() => (inGame && !lastChampSelect && liveGame && dd.ready ? sessionFromLive(liveGame, dd) : null), [inGame, liveGame?.players.length, liveGame?.active?.championName, dd.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const session = live ? lcu.champSelect : inGame ? (lastChampSelect ?? fromLive) : null;
  const me = session?.myTeam.find((p) => p.isLocal);
  const lane = me?.assignedPosition;
  const role: Role = isRole(lane) ? lane : roleFallback;
  const roleLocked = live && isRole(lane);

  // v2.11.0: pick suggestions only from champions you play and win with (your own history).
  const playerPool = usePlayerPool();
  const poolForRole = useMemo(() => (playerPool.pool ? eligibleFor(playerPool.pool, role) : null), [playerPool.pool, role]);
  const analysis = useDraftAnalysis(session, role, poolForRole);
  const s0 = playerPool.pool?.settings;
  const picksEmpty =
    playerPool.status === 'offline'
      ? 'Connect the League client: picks come only from champions you play.'
      : playerPool.status === 'loading'
        ? 'Reading your match history…'
        : poolForRole && poolForRole.length === 0
          ? `None of your champions in this role has ${s0?.minGames ?? 5}+ games and a ${s0?.minWr ?? 48}%+ win rate in the last ${s0?.days ?? 90} days.`
          : 'Your champions for this role are already picked or banned.';
  const recs = analysis?.recommendations ?? [];
  const selected = recs.find((r) => r.championId === pickedId) ?? recs[0] ?? null;
  const lockedId = me?.locked ? me.championId : 0;
  // Your own hover in the client (pick intent / hovered pick): its role, runes and reasons show at once.
  const myHoverId = me && !me.locked ? me.championId || me.hoveredChampionId : 0;
  // A new hover in the client wins over an older click on a suggestion; a later click wins again.
  const lastHover = useRef(0);
  useEffect(() => {
    if (myHoverId > 0 && myHoverId !== lastHover.current) setPickedId(null);
    lastHover.current = myHoverId;
  }, [myHoverId]);
  const previewId = lockedId || (pickedId != null ? selected?.championId : 0) || myHoverId || selected?.championId || 0;

  // "vs" selector: override the lane opponent the build generator adapts to.
  const enemies = useMemo(
    () => (session?.theirTeam ?? []).map((p) => p.championId || p.hoveredChampionId).filter((id) => id > 0),
    [session],
  );
  const analysisForBuild = useMemo<DraftAnalysis | null>(() => {
    if (!analysis || vs === 'auto') return analysis;
    if (vs === 'none') return { ...analysis, matchup: { ...analysis.matchup, laneOpponent: null } };
    const c = dd.champion(vs);
    const profile = c ? profileOf(dd, vs) : undefined;
    if (!c || !profile) return analysis;
    return { ...analysis, matchup: { ...analysis.matchup, laneOpponent: { championId: vs, slug: c.id, name: c.name, profile } } };
  }, [analysis, vs, dd]);

  const adaptive = useAdaptiveBuild(previewId || null, analysisForBuild, shardSlots);
  // Real high-elo spells / runes / items for this champion + role (null without the backend).
  const stats = useBuildStats(previewId || null, role);
  // Coach brief (paid plans): matchup facts from our Challenger/GM sample + the lane lesson for this opponent.
  const coachBrief = useCoachBrief(previewId ? dd.champion(previewId)?.id : null, role, analysisForBuild?.matchup.laneOpponent?.slug ?? null);
  const coachWhy = useMemo(() => briefWhyLines(coachBrief), [coachBrief]);
  const presets = useMemo(
    () => (previewId && dd.ready ? makePresets(previewId, role, adaptive, dd, shardSlots, stats, analysisForBuild) : []),
    [previewId, role, adaptive, dd, shardSlots, stats, analysisForBuild],
  );
  const activePreset = presets.find((p) => p.id === presetId) ?? presets[0] ?? null;
  const presetBuild = activePreset?.build ?? adaptive;

  // Summoner spells: most played in high elo, the player's own pair, or picked vs the enemy team.
  const [spellMode, setSpellModeState] = useState<SpellMode>(() => readPref<SpellMode>(SPELL_MODE_KEY, 'vs-enemy', ['popular', 'custom', 'vs-enemy']));
  const [customSpells, setCustomSpellsState] = useState<[number, number]>(() => readCustom());
  const setSpellMode = (m: SpellMode) => {
    setSpellModeState(m);
    writePref(SPELL_MODE_KEY, m);
  };
  const setCustomSpells = (pair: [number, number]) => {
    setCustomSpellsState(pair);
    writePref(CUSTOM_SPELLS_KEY, JSON.stringify(pair));
  };
  const popular = useMemo(() => popularSpells(stats), [stats]);
  const vsEnemy = useMemo(() => vsEnemySpells(role, analysisForBuild, presetBuild?.spells ?? [4, 14]), [role, analysisForBuild, presetBuild]);
  const spellChoice =
    spellMode === 'custom'
      ? { ids: customSpells, reason: 'Your own pick' }
      : spellMode === 'popular'
        ? (popular ?? { ids: presetBuild?.spells ?? vsEnemy.ids, reason: 'No high-elo games of this champion sampled yet: standard spells' })
        : vsEnemy;
  const build = useMemo(
    () => (presetBuild ? { ...presetBuild, spells: [spellChoice.ids[0], spellChoice.ids[1]] as [number, number] } : null),
    [presetBuild, spellChoice.ids[0], spellChoice.ids[1]], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // A new champion / role means the old preset choice no longer applies.
  useEffect(() => setPresetId('adaptive'), [previewId, role]);

  // The in-game overlay (separate window) follows the build chosen here.
  useEffect(() => {
    if (live && build) saveCurrentBuild(build);
  }, [live, build]);

  // Live Sync == Auto-Import on Lock-In (same persisted setting as before).
  const { enabled: liveSync, setEnabled: setLiveSync } = useAutoImport(build);
  // v2.1.0: the confirmed build's item set lands in the League shop by itself (lock-in / build pick).
  useAutoItemSet(build, liveSync, importBuild);

  // Loading screen / game start: open Builds of your champion (both tabs stay clickable).
  useEffect(() => {
    if (inGame) setView('builds');
  }, [inGame]);

  // Locking in your champion jumps from Suggestions to Builds.
  const prevLocked = useRef(0);
  useEffect(() => {
    if (lockedId > 0 && prevLocked.current === 0) setView('builds');
    prevLocked.current = lockedId;
  }, [lockedId]);

  const { ban, busy: banBusy } = useBan(live);
  const { pick, busy: pickBusy } = usePick(live);
  // Suggested pick clicked: pick it in the League client first, then show its build and runes.
  const onPick = async (id: number) => {
    setPickedId(id);
    if (live && !lockedId) await pick(id, dd.championName(id));
    setView('builds');
  };
  // Your ban turn locks the ban; before it the champion is hovered on your ban slot (Rust decides,
  // straight from the client's session, so a slow poll can never grey the button out).
  const canBan = live;
  const bannedIds = useMemo(() => new Set(session ? [...session.bans.myTeam, ...session.bans.theirTeam].filter((id) => id > 0) : []), [session]);
  const balance =
    session && dd.ready
      ? computeTeamBalance([...session.myTeam.filter((p) => !p.isLocal).map((p) => p.championId || p.hoveredChampionId), previewId], dd)
      : null;

  const syncParts = prefs.sync;
  const selectPreset = (p: { id: string; build: NonNullable<typeof build> }) => {
    setPresetId(p.id);
    const withSpells = { ...p.build, spells: [spellChoice.ids[0], spellChoice.ids[1]] as [number, number] };
    if (liveSync && canImport) void importBuild(withSpells, syncParts);
  };

  const patch = dd.version ? dd.version.split('.').slice(0, 2).join('.') : null;
  const champ = dd.champion(previewId);

  // Team damage split (AD / AP / True) of both teams from the champions' damage profiles.
  const shown = (p: CsPlayer) => (p.isLocal ? previewId || p.championId || p.hoveredChampionId : p.championId || p.hoveredChampionId);
  const allyDmg = session && dd.ready ? computeTeamBalance(session.myTeam.map(shown), dd) : null;
  const enemyDmg = session && dd.ready ? computeTeamBalance(session.theirTeam.map(shown), dd) : null;
  const split = (b: typeof allyDmg): [number, number, number] => (b && b.picked ? [b.adPercent, b.apPercent, b.truePercent] : [0, 0, 0]);

  // Champion-select seats for the scouting grid while the full report isn't there.
  const seats = useMemo(() => {
    if (!session) return null;
    const seat = (p: CsPlayer): SeatFallback => ({ championId: shown(p), position: p.assignedPosition, isMe: p.isLocal });
    return { ally: session.myTeam.map(seat), enemy: session.theirTeam.map(seat) };
  }, [session, previewId]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Scouting + Builds" on one page, or Scouting as its own tab.
  const tabsMode = prefs.layout === 'tabs';
  const shownView = !tabsMode && view === 'scouting' ? 'suggestions' : view;
  const TABS = [
    ...(tabsMode ? ([['scouting', 'Scouting', Users]] as const) : []),
    ['suggestions', 'Suggestions', Lightbulb],
    ['builds', 'Builds', null],
  ] as const;

  return (
    <div className={cx('flex flex-col gap-3 rounded-2xl p-3 font-sans', DT.base, DT.border)}>
      {/* Top settings strip: view switcher + layout toggle (left), context controls (right) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className={cx('flex rounded-lg p-0.5', DT.card, DT.border)} role="tablist" aria-label="Live draft view">
          {TABS.map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={shownView === id}
              onClick={() => setView(id)}
              className={cx('flex items-center gap-1.5 rounded-md px-3 py-1 text-[12.5px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]', shownView === id ? 'bg-[#20242E] text-ink shadow-[inset_0_-2px_0_#10B981]' : 'text-ink-muted hover:text-ink')}
            >
              {Icon ? <Icon size={13} /> : <span className="h-2.5 w-2.5 rounded-[3px] bg-[#10B981]" />}
              {label}
            </button>
          ))}
        </div>
        <div className={cx('flex rounded-lg p-0.5', DT.card, DT.border)} role="radiogroup" aria-label="Layout">
          {([['combined', 'Scouting + Builds'], ['tabs', 'Tabs']] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={prefs.layout === id}
              onClick={() => setLayout(id)}
              title={id === 'combined' ? 'Player cards and builds on one page' : 'Scouting and Builds as separate tabs'}
              className={cx('rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition', prefs.layout === id ? 'bg-[#10B981]/15 text-[#34D399]' : 'text-ink-muted hover:text-ink')}
            >
              {label}
            </button>
          ))}
        </div>
        {live && (
          <span className="flex items-center gap-1.5 text-[11.5px] text-ink-muted">
            <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Live · {ROLE_UI[role]}
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-muted" title="When on, builds are imported to the client automatically (on lock-in, and when you pick a build)">
            Live sync
            <Toggle on={liveSync} onChange={setLiveSync} label="Live sync" />
          </label>
          <select aria-label="Queue" value={prefs.queue} onChange={(e) => setQueue(e.target.value)} className={cx(SELECT_CLS, 'h-8 px-2 text-[12px]')}>
            {QUEUES.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
          </select>
          <span className={cx('flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] font-semibold', DT.card, DT.border)} aria-label="Selected champion">
            <DdIcon src={champ?.iconUrl} alt={champ?.name ?? 'No champion'} size={20} className="rounded-full" />
            {champ?.name ?? 'Champion'}
          </span>
          <select
            aria-label="Role"
            value={role}
            disabled={roleLocked}
            onChange={(e) => setRoleFallback(e.target.value as Role)}
            className={cx(SELECT_CLS, 'h-8 px-2 text-[12px]', roleLocked && 'opacity-70')}
          >
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_UI[r]}</option>)}
          </select>
          <span className="text-[11.5px] text-ink-muted">vs</span>
          <select aria-label="Enemy lane opponent" value={String(vs)} onChange={(e) => setVs(e.target.value === 'auto' || e.target.value === 'none' ? e.target.value : Number(e.target.value))} className={cx(SELECT_CLS, 'h-8 px-2 text-[12px]')}>
            <option value="auto">{analysis?.matchup.laneOpponent ? `Auto: ${analysis.matchup.laneOpponent.name}` : 'Auto (lane opponent)'}</option>
            <option value="none">No matchup</option>
            {enemies.map((id) => <option key={id} value={id}>{dd.championName(id)}</option>)}
          </select>
          {patch && <span className="num text-[11.5px] text-ink-muted">Patch {patch}</span>}
        </div>
      </div>

      {/* Team damage of both teams */}
      {session && (
        <div className="grid grid-cols-2 gap-3">
          {([['Your Team Damage', split(allyDmg), 'text-[#10B981]'], ['Enemy Team Damage', split(enemyDmg), 'text-status-danger-text']] as const).map(([label, s, cls]) => (
            <div key={label} className={cx('flex flex-col gap-1 rounded-lg px-3 py-1.5', DT.card, DT.border)}>
              <span className={cx('text-[11px] font-semibold uppercase tracking-wide', cls)}>{label}</span>
              <DamageBar split={s} />
            </div>
          ))}
        </div>
      )}

      {/* Pre-Game Scouting: 5 x 2 player cards (champion select and loading screen) */}
      {(!tabsMode || shownView === 'scouting') && <ScoutingPanel fallback={seats} />}

      {/* Body */}
      {shownView === 'scouting' ? (
        !session && (
          <div className={cx('rounded-xl p-6 text-center text-sm text-ink-muted', DT.card, DT.border)}>
            Player cards appear in champion select and on the loading screen.
          </div>
        )
      ) : dd.status === 'error' ? (
        <div className={cx('rounded-xl p-6 text-sm', DT.card, DT.border)}>
          <p className="font-semibold text-status-danger-text">Couldn't load Data Dragon</p>
          <p className="mt-1 text-ink-muted">{dd.error}</p>
          <button type="button" onClick={dd.retry} className="mt-3 rounded-lg bg-[#10B981] px-4 py-2 text-[13px] font-bold text-[#04130D]">Retry</button>
        </div>
      ) : !dd.ready ? (
        <div className={cx('rounded-xl p-6 text-sm text-ink-muted', DT.card, DT.border)}>Loading champion data…</div>
      ) : !session || !analysis || !balance ? (
        <div className={cx('flex flex-col items-center gap-3 rounded-xl px-6 py-12 text-center', DT.card, DT.border)}>
          <Loader2 size={22} className="animate-spin text-[#10B981]" />
          <p className="font-display text-[16px] font-semibold text-ink">{inGame ? 'Game is loading' : 'Waiting for a real match'}</p>
          <p className="max-w-[520px] text-[13px] text-ink-muted">
            {inGame
              ? 'Pre-Game Scouting of all 10 players is above (and on the in-game overlay). Suggestions and Builds come back in your next champion select.'
              : lcu.status !== 'connected'
              ? 'Start the League of Legends client. As soon as you enter champion select, Suggestions and Builds turn on by themselves.'
              : 'Queue up. As soon as you enter champion select, Suggestions and Builds read both teams’ real picks and bans live.'}
          </p>
        </div>
      ) : shownView === 'suggestions' ? (
        <SuggestionsView
          role={role}
          analysis={analysis}
          recommendations={recs}
          picksEmpty={picksEmpty}
          balance={balance}
          selectedId={selected?.championId ?? null}
          lockedId={lockedId}
          onPickPreview={(id) => void onPick(id)}
          pickBusy={pickBusy}
          bannedIds={bannedIds}
          favorites={prefs.favorites}
          onToggleFavorite={toggleFavorite}
          onBan={(id, name) => void ban(id, name)}
          banBusy={banBusy}
          canBan={canBan}
        />
      ) : build && previewId ? (
        <BuildsView
          championId={previewId}
          role={role}
          patch={patch}
          presets={presets}
          activeId={activePreset?.id ?? ''}
          onSelectPreset={selectPreset}
          build={build}
          spellMode={spellMode}
          onSpellMode={setSpellMode}
          spellChoice={spellChoice}
          customSpells={customSpells}
          onCustomSpells={setCustomSpells}
          hasPopular={popular !== null}
          shardSlots={shardSlots}
          enemyIds={enemies}
          stats={stats}
          sync={syncParts}
          onSync={setSync}
          onImport={() => void importBuild(build, syncParts)}
          busy={busy}
          canImport={canImport}
          last={last}
          coachWhy={coachWhy}
          pageReason={analysisForBuild ? pageReason(analysisForBuild.matchup.enemy, analysisForBuild.matchup.laneOpponent?.name, activePreset?.id === 'adaptive' ? adaptive?.note : null) : null}
        />
      ) : (
        <div className={cx('rounded-xl p-6 text-sm text-ink-muted', DT.card, DT.border)}>
          No champion selected yet. Pick one of the suggestions in the Suggestions view.
        </div>
      )}
    </div>
  );
}
