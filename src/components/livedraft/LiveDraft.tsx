import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Lightbulb, Wrench } from 'lucide-react';
import SimulatorPanel from '../draft/SimulatorPanel';
import ScoutingPanel from '../scouting/ScoutingPanel';
import DdIcon from '../DdIcon';
import BuildsView from './BuildsView';
import SuggestionsView from './SuggestionsView';
import { DT, SELECT_CLS, Toggle } from './ui';
import { useLcu } from '../../context/LcuContext';
import { makePresets } from '../../engine/buildPresets';
import { ROLE_UI } from '../../engine/championGuide';
import { computeTeamBalance, profileOf } from '../../engine/draftEngine';
import { ROLES, type DraftAnalysis, type Role } from '../../engine/types';
import { useAutoImport } from '../../hooks/useAutoImport';
import { useBan } from '../../hooks/useBan';
import { useDDragon } from '../../hooks/useDDragon';
import { useAdaptiveBuild, useDraftAnalysis } from '../../hooks/useDraftAnalysis';
import { useDraftSim } from '../../hooks/useDraftSim';
import { useLcuImport } from '../../hooks/useLcuImport';
import { useLiveDraftPrefs } from '../../hooks/useLiveDraftPrefs';
import { useShardOptions } from '../../hooks/useShardOptions';
import { saveCurrentBuild } from '../../overlay/buildStore';
import { cx } from '../../lib/cx';

const isRole = (v: string | undefined): v is Role => Boolean(v) && (ROLES as string[]).includes(v as string);
const QUEUES = [
  { id: 'ranked-solo', label: 'Ranked Solo' },
  { id: 'ranked-flex', label: 'Ranked Flex' },
  { id: 'normal', label: 'Normal Draft' },
];

/**
 * Live Draft workspace: view switcher + context bar, then either Suggestions (bans + AI picks)
 * or Builds (presets, runes, abilities, items). Owns the whole draft pipeline that LolPage used
 * to run: LCU session (or simulator) -> analyzeDraft -> picks / bans -> build presets -> import.
 */
export default function LiveDraft() {
  const lcu = useLcu();
  const dd = useDDragon();
  const sim = useDraftSim();
  const shardSlots = useShardOptions();
  const { prefs, toggleFavorite, setQueue, setSync } = useLiveDraftPrefs();
  const { importBuild, busy, canImport, last } = useLcuImport();

  const [view, setView] = useState<'suggestions' | 'builds'>('suggestions');
  const [simulate, setSimulate] = useState(false);
  const [simOpen, setSimOpen] = useState(false);
  const [roleFallback, setRoleFallback] = useState<Role>('MIDDLE');
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [vs, setVs] = useState<'auto' | 'none' | number>('auto');
  const [presetId, setPresetId] = useState('adaptive');

  const live = lcu.status === 'connected' && lcu.gameflow === 'ChampSelect' && lcu.champSelect !== null;
  const session = live ? lcu.champSelect : simulate ? sim.session : null;
  const me = session?.myTeam.find((p) => p.isLocal);
  const lane = me?.assignedPosition;
  const role: Role = live ? (isRole(lane) ? lane : roleFallback) : sim.role;
  const roleLocked = live && isRole(lane);

  const analysis = useDraftAnalysis(session, role);
  const recs = analysis?.recommendations ?? [];
  const selected = recs.find((r) => r.championId === pickedId) ?? recs[0] ?? null;
  const lockedId = me?.locked ? me.championId : 0;
  const previewId = lockedId || selected?.championId || 0;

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
  const presets = useMemo(
    () => (previewId && dd.ready ? makePresets(previewId, role, adaptive, dd, shardSlots) : []),
    [previewId, role, adaptive, dd, shardSlots],
  );
  const activePreset = presets.find((p) => p.id === presetId) ?? presets[0] ?? null;
  const build = activePreset?.build ?? adaptive;

  // A new champion / role means the old preset choice no longer applies.
  useEffect(() => setPresetId('adaptive'), [previewId, role]);

  // The in-game overlay (separate window) follows the build chosen here.
  useEffect(() => {
    if (live && build) saveCurrentBuild(build);
  }, [live, build]);

  // Live Sync == Auto-Import on Lock-In (same persisted setting as before).
  const { enabled: liveSync, setEnabled: setLiveSync } = useAutoImport(build);

  // Locking in your champion jumps from Suggestions to Builds.
  const prevLocked = useRef(0);
  useEffect(() => {
    if (lockedId > 0 && prevLocked.current === 0) setView('builds');
    prevLocked.current = lockedId;
  }, [lockedId]);

  const { ban, busy: banBusy } = useBan(live);
  // Live: only during your own ban action. Simulator: always (clicks are only acknowledged).
  const canBan = live ? lcu.champSelect?.myBanTurn !== false : true;
  const bannedIds = useMemo(() => new Set(session ? [...session.bans.myTeam, ...session.bans.theirTeam].filter((id) => id > 0) : []), [session]);
  const balance =
    session && dd.ready
      ? computeTeamBalance([...session.myTeam.filter((p) => !p.isLocal).map((p) => p.championId || p.hoveredChampionId), previewId], dd)
      : null;

  const syncParts = prefs.sync;
  const selectPreset = (p: { id: string; build: typeof build }) => {
    setPresetId(p.id);
    // Cards that aren't one of our presets (OTP / Pro samples) carry their own preset id: fall back to using their build directly.
    if (liveSync && canImport && p.build) void importBuild(p.build, syncParts);
  };

  const patch = dd.version ? dd.version.split('.').slice(0, 2).join('.') : null;
  const champ = dd.champion(previewId);

  return (
    <div className={cx('flex flex-col gap-4 rounded-2xl p-4 font-sans', DT.base, DT.border)}>
      {/* Simulator drawer (tucked away; only when not in a real draft) */}
      {live ? (
        <div className="flex items-center gap-2 text-[12px] text-ink-muted">
          <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Live champion select · {ROLE_UI[role]}
        </div>
      ) : (
        <div className={cx('rounded-xl', DT.card, DT.border)}>
          <div className="flex items-center gap-3 px-3 py-2">
            <button type="button" aria-expanded={simOpen} onClick={() => setSimOpen((o) => !o)} className="flex items-center gap-2 text-[12px] font-semibold text-ink-muted transition hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]">
              <Wrench size={13} /> Simulator <ChevronDown size={14} className={cx('transition-transform', simOpen && 'rotate-180')} />
            </button>
            <label className="ml-auto flex items-center gap-2 text-[12px] font-semibold">
              Simulate Draft
              <Toggle on={simulate} onChange={setSimulate} label="Simulate draft" />
            </label>
          </div>
          {simOpen && simulate && (
            <div className="border-t border-[#2A2F3D] p-3">
              <SimulatorPanel sim={sim} />
            </div>
          )}
          {simOpen && !simulate && <p className="border-t border-[#2A2F3D] px-3 py-2.5 text-[12px] text-ink-muted">Turn on “Simulate Draft” to test the whole pipeline without the League client.</p>}
        </div>
      )}

      {/* Sub-header: view switcher (left) + context bar (right) */}
      <div className="flex flex-wrap items-center gap-3">
        <div className={cx('flex rounded-xl p-1', DT.card, DT.border)} role="tablist" aria-label="Live draft view">
          {([['suggestions', 'Suggestions', Lightbulb], ['builds', 'Builds', null]] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => setView(id)}
              className={cx('flex items-center gap-2 rounded-lg px-4 py-1.5 text-[13px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]', view === id ? 'bg-[#20242E] text-ink shadow-[inset_0_-2px_0_#10B981]' : 'text-ink-muted hover:text-ink')}
            >
              {Icon ? <Icon size={14} /> : <span className="h-3 w-3 rounded-[3px] bg-[#10B981]" />}
              {label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 text-[12.5px] font-semibold text-ink-muted" title="When on, builds are imported to the client automatically (on lock-in, and when you pick a build)">
            Live sync
            <Toggle on={liveSync} onChange={setLiveSync} label="Live sync" />
          </label>
          <select aria-label="Queue" value={prefs.queue} onChange={(e) => setQueue(e.target.value)} className={SELECT_CLS}>
            {QUEUES.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
          </select>
          <span className={cx('flex h-9 items-center gap-2 rounded-lg px-3 text-[13px] font-semibold', DT.card, DT.border)} aria-label="Selected champion">
            <DdIcon src={champ?.iconUrl} alt={champ?.name ?? 'No champion'} size={22} className="rounded-full" />
            {champ?.name ?? 'Champion'}
          </span>
          <select
            aria-label="Role"
            value={role}
            disabled={roleLocked}
            onChange={(e) => (live ? setRoleFallback(e.target.value as Role) : sim.setRole(e.target.value as Role))}
            className={cx(SELECT_CLS, roleLocked && 'opacity-70')}
          >
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_UI[r]}</option>)}
          </select>
          <span className="text-[12px] text-ink-muted">vs</span>
          <select aria-label="Enemy lane opponent" value={String(vs)} onChange={(e) => setVs(e.target.value === 'auto' || e.target.value === 'none' ? e.target.value : Number(e.target.value))} className={SELECT_CLS}>
            <option value="auto">{analysis?.matchup.laneOpponent ? `Auto: ${analysis.matchup.laneOpponent.name}` : 'Auto (lane opponent)'}</option>
            <option value="none">No matchup</option>
            {enemies.map((id) => <option key={id} value={id}>{dd.championName(id)}</option>)}
          </select>
          {patch && <span className="num text-[11.5px] text-ink-muted">Patch: {patch}</span>}
        </div>
      </div>

      {/* Pre-Game Scouting: all 10 players (champion select and loading screen; renders nothing otherwise) */}
      <ScoutingPanel />

      {/* Body */}
      {dd.status === 'error' ? (
        <div className={cx('rounded-xl p-6 text-sm', DT.card, DT.border)}>
          <p className="font-semibold text-status-danger-text">Couldn't load Data Dragon</p>
          <p className="mt-1 text-ink-muted">{dd.error}</p>
          <button type="button" onClick={dd.retry} className="mt-3 rounded-lg bg-[#10B981] px-4 py-2 text-[13px] font-bold text-[#04130D]">Retry</button>
        </div>
      ) : !dd.ready ? (
        <div className={cx('rounded-xl p-6 text-sm text-ink-muted', DT.card, DT.border)}>Loading champion data…</div>
      ) : !session || !analysis || !balance ? (
        <div className={cx('flex flex-col items-start gap-3 rounded-xl p-6', DT.card, DT.border)}>
          <p className="text-sm text-ink-muted">Not in champion select. Queue up and the live draft appears here, or try the engine now with a simulated draft.</p>
          <button type="button" onClick={() => { setSimulate(true); setSimOpen(true); }} className="rounded-lg bg-[#10B981] px-4 py-2 text-[13px] font-bold text-[#04130D] transition hover:brightness-110">
            Simulate Draft
          </button>
        </div>
      ) : view === 'suggestions' ? (
        <SuggestionsView
          role={role}
          analysis={analysis}
          recommendations={recs}
          balance={balance}
          selectedId={selected?.championId ?? null}
          lockedId={lockedId}
          onPickPreview={(id) => { setPickedId(id); setView('builds'); }}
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
          presets={presets}
          activeId={activePreset?.id ?? ''}
          onSelectPreset={selectPreset}
          build={build}
          shardSlots={shardSlots}
          enemyIds={enemies}
          sync={syncParts}
          onSync={setSync}
          onImport={() => void importBuild(build, syncParts)}
          busy={busy}
          canImport={canImport}
          last={last}
        />
      ) : (
        <div className={cx('rounded-xl p-6 text-sm text-ink-muted', DT.card, DT.border)}>
          No champion selected yet. Pick one of the AI suggestions in the Suggestions view.
        </div>
      )}
    </div>
  );
}
