import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEMO_BUILD } from '../data/mockBuild';
import { type LiveAnalysis } from '../engine/liveGameEngine';
import { useTftAdvice, type TftAdvice } from '../hooks/useTftAdvice';
import { cx } from '../lib/cx';
import type { LiveGame } from '../types/live';
import { loadCurrentBuild } from './buildStore';
import { planSourceFor } from '../engine/dynamicBuild';
import { findLiveChampion } from '../lib/liveChampion';
import type { Build } from '../types/build';
import { MODULES, PACK_MODULES, PACK_TEST, moduleFitsMap, useOverlaySettings, type Anchor, type GameKind, type ModuleId } from './settings';
import { useOverlayMode, useTftState, type TftState } from './tftState';
import { useOverlayFeed, useOverlayInfo } from './useOverlayFeed';
import { useCoachLive, type CoachCard } from './useCoachLive';
import CoachCards from './widgets/CoachCards';
import GoldCsStrip from './widgets/GoldCsStrip';
import JunglePathing from './widgets/JunglePathing';
import JungleTimers from './widgets/JungleTimers';
import DynamicBuildWidget from './widgets/DynamicBuild';
import { AramRelics, GoldItemComparison, HealingTracker, InhibitorTimers, RealTimeStats } from './widgets/InGameModules';
import PopupStack from './widgets/PopupStack';
import PreGameScoutingWidget from './widgets/PreGameScouting';
import SkillLevelUp from './widgets/SkillLevelUp';
import { TftEconomyWidget, TftPivotWidget } from './widgets/TftHud';
import { previewPopups, usePopups } from './popups';
import { useDDragon } from '../hooks/useDDragon';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/tauri';
import { MovablePanel, resetPanelOffsets } from './panelPositions';
import { AugmentTiers, ControlWards, MatchupCards, ObjectiveTracker, RelicTimer, TacticalAdvisor } from './widgets/TacticalPack';

const ANCHOR_CLASS: Record<Anchor, string> = {
  'top-left': 'left-6 top-6 items-start',
  'top-right': 'right-6 top-24 items-end',
  'bottom-left': 'bottom-40 left-6 items-start',
  'bottom-right': 'bottom-44 right-6 items-end',
  'center-top': 'left-1/2 top-24 -translate-x-1/2 items-center',
  'center-bottom': 'bottom-48 left-1/2 -translate-x-1/2 items-center',
  'left-center': 'left-6 top-1/2 -translate-y-1/2 items-start',
  'right-center': 'right-6 top-1/2 -translate-y-1/2 items-end',
};

/** Sample cards for "Test live on screen" of the Coach module (no login / backend needed). */
const SAMPLE_COACH_CARDS: CoachCard[] = [
  { kind: 'card', severity: 'critical', title: 'Baron in 0:45', text: 'Ward the pit now and group mid: their jungler is bot side.' },
  { kind: 'card', severity: 'info', title: 'Back now', text: '1,300 gold = Lost Chapter. Your wave is pushing, safe recall.' },
];

/** Shop pop-ups from the meta core when Live Draft saved no build for this champion (no runes, no starter). */
function metaBuild(championId: number, core: number[]): Build {
  return {
    id: `meta:${championId}`,
    label: 'Meta build',
    championId,
    runes: { primaryStyleId: 0, subStyleId: 0, selectedPerkIds: [] },
    spells: [0, 0],
    items: { starter: [], core, situational: {} },
  };
}

interface LolCtx { analysis: LiveAnalysis | null; game: LiveGame | null; preview: boolean; coachCards: CoachCard[] }

/**
 * Widget registries, one per game: module id -> render function. The window, hotkeys, anchors,
 * opacity and enable switches are shared. A module with no renderer is simply not drawn.
 */
const LOL_RENDERERS: Partial<Record<ModuleId, (c: LolCtx) => ReactNode>> = {
  // Pre-Game Scouting must draw on the loading screen, before Live Client data exists.
  'tactical-loading': (c) => <PreGameScoutingWidget preview={c.preview} />,
  // Only the small gold / CS strip stays on screen; objectives are pop-ups (overlay/popups.ts).
  'minimap-objectives': (c) => (c.game ? <GoldCsStrip game={c.game} /> : null),
  // Runes, shop, recall and trinket are pop-ups only (no permanent boxes).
  // v1.0.4 modules: all read the same 1 s Live Client sample (no polling of their own).
  'inhib-timers': (c) => (c.game ? <InhibitorTimers game={c.game} preview={c.preview} /> : null),
  'live-stats': (c) => (c.game ? <RealTimeStats game={c.game} preview={c.preview} /> : null),
  'gold-diff': (c) => (c.game ? <GoldItemComparison game={c.game} preview={c.preview} /> : null),
  'heal-tracker': (c) => (c.game ? <HealingTracker game={c.game} preview={c.preview} /> : null),
  'aram-relics': (c) => (c.game ? <AramRelics game={c.game} preview={c.preview} /> : null),
  // v1.0.5: Live Dynamic Build (Alt+B / pop-up when the gold is there).
  'dynamic-build': (c) => (c.game ? <DynamicBuildWidget game={c.game} preview={c.preview} /> : null),
  // v2.5.0 In-Game Overlay paket
  'tactical-advisor': (c) => <TacticalAdvisor analysis={c.analysis} coachCards={c.coachCards} preview={c.preview} />,
  'control-wards': (c) => (c.game ? <ControlWards game={c.game} preview={c.preview} /> : null),
  'matchup-cards': (c) => <MatchupCards game={c.game} preview={c.preview} />,
};

/** Modules drawn at a fixed spot of the screen (not in an anchor corner): minimap and HUD ones. */
const SCREEN_RENDERERS: Partial<Record<ModuleId, (c: LolCtx) => ReactNode>> = {
  'jungle-pathing': (c) => (c.game ? <JunglePathing game={c.game} preview={c.preview} /> : null),
  'jungle-timers': (c) => (c.game ? <JungleTimers game={c.game} preview={c.preview} /> : null),
  // Emerald frame + arrow (and the 18-level bar) over the game's own Q/W/E/R icon while a skill point is unspent.
  'skill-order': (c) => (c.game?.active ? <SkillLevelUp game={c.game} preview={c.preview} /> : null),
  // v2.5.0 In-Game Overlay paket
  'objective-strip': (c) => (c.game ? <ObjectiveTracker game={c.game} preview={c.preview} /> : null),
  'augment-tiers': (c) => <AugmentTiers preview={c.preview} />,
  'relic-timer': (c) => (c.game ? <RelicTimer game={c.game} preview={c.preview} /> : null),
};
/** Modules that only draw pop-ups (they have no box of their own). */
const POPUP_MODULES: ReadonlySet<ModuleId> = new Set<ModuleId>(['shop-overlay', 'trinket-alert', 'minimap-objectives']);

interface TftCtx { advice: TftAdvice; state: TftState }
const TFT_RENDERERS: Partial<Record<ModuleId, (c: TftCtx) => ReactNode>> = {
  'tft-pivot': (c) => <TftPivotWidget {...c} />,
  'tft-economy': (c) => <TftEconomyWidget {...c} />,
};

/** "Overlay active" hint for a few seconds after the overlay is shown, so an empty HUD is never a mystery. */
function useShownHint(visible: boolean): boolean {
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!visible) return setHint(false);
    setHint(true);
    const id = window.setTimeout(() => setHint(false), 6000);
    return () => window.clearTimeout(id);
  }, [visible]);
  return hint;
}

export default function OverlayHud() {
  const info = useOverlayInfo();
  const settings = useOverlaySettings();
  const savedMode = useOverlayMode();

  // v2.5.0 "Testiraj overlay": every component of the In-Game Overlay paket at once, draggable.
  const pack = info.preview && info.previewModule === PACK_TEST;
  // "Test live on screen" of one module: only that one is drawn, with sample data.
  const testDef = useMemo(() => MODULES.find((m) => m.id === info.previewModule) ?? null, [info.previewModule]);
  const previewGame: GameKind = pack ? 'lol' : testDef ? testDef.game : savedMode;
  const lolPreview = info.preview && previewGame === 'lol';

  // The LoL mock game only runs in LoL preview; in TFT mode the TFT state drives the HUD.
  const { game, analysis } = useOverlayFeed(lolPreview);
  const tftState = useTftState();
  const tftAdvice = useTftAdvice(tftState);
  // RiftSense Coach (backend/ WebSocket). Empty unless the coach is configured and the user is logged in.
  const liveCoachCards = useCoachLive(game, lolPreview);
  const coachCards = liveCoachCards.length === 0 && lolPreview ? SAMPLE_COACH_CARDS : liveCoachCards;

  // Pop-ups: the build chosen in Live Draft (re-read when Live Draft saves a new one).
  const dd = useDDragon();
  // Only the Live Draft build of the champion being played: a build left over from the last game
  // (another champion) showed wrong shop / rune pop-ups. Without one, the meta core of this
  // champion drives the shop pop-ups (runes need a Live Draft build).
  const champKey = dd.ready && game?.active ? findLiveChampion(dd.allChampions(), game.active)?.key ?? null : null;
  const savedBuild = useMemo(() => loadCurrentBuild(), [lolPreview, game?.active?.championName]); // eslint-disable-line react-hooks/exhaustive-deps
  const metaCore = !lolPreview && game?.active && dd.ready && !(savedBuild && champKey !== null && savedBuild.championId === champKey)
    ? planSourceFor(game, dd, null).core.join(',')
    : '';
  const build = useMemo<Build | null>(() => {
    if (lolPreview) return savedBuild ?? DEMO_BUILD;
    if (savedBuild && (champKey === null || savedBuild.championId === champKey)) return savedBuild;
    return metaCore ? metaBuild(champKey ?? 0, metaCore.split(',').map(Number)) : null;
  }, [lolPreview, savedBuild, champKey, metaCore]);
  const popupEnabled = useMemo(
    () => (testDef ? {} : Object.fromEntries([...POPUP_MODULES].map((id) => [id, settings.enabled[id]]))),
    [testDef, settings.enabled],
  );
  const livePopups = usePopups({ game: lolPreview ? null : game, analysis, build, dd, enabled: popupEnabled });
  const popups = testDef && game && POPUP_MODULES.has(testDef.id) ? previewPopups(testDef.id, game, analysis, build, dd) : livePopups;

  // A live TFT game (if the client ever reports one) wins over the saved mode.
  const mode: GameKind = pack ? 'lol' : testDef ? testDef.game : game?.gameMode === 'TFT' ? 'tft' : savedMode;

  // v2.1.0: F9 / Alt+O unlocks the overlay (interactive): panels can be dragged, positions saved.
  // In the sandbox the panels are always draggable; the positions are the ones the real game uses.
  const unlocked = pack || (!info.clickThrough && !testDef);
  const titleOf = (id: ModuleId) => MODULES.find((m) => m.id === id)?.title ?? id;

  // Group widgets by anchor so several can share a corner without overlapping.
  const groups = new Map<Anchor, ReactNode[]>();
  const screenLayer: ReactNode[] = [];
  const add = (id: ModuleId, node: ReactNode) => {
    if (!node) return;
    const anchor = settings.anchors[id];
    const opacity = settings.moduleOpacity[id] ?? 1;
    const wrapped = testDef ? (
      <div className="relative mt-8 rounded-2xl outline-dashed outline-2 outline-offset-4 outline-brand-accent">
        <span className="absolute -top-7 left-0 whitespace-nowrap rounded-full bg-brand-primary px-2.5 py-0.5 text-[11px] font-bold text-obsidian">
          TEST · {testDef.title}
        </span>
        {node}
      </div>
    ) : (
      node
    );
    groups.set(anchor, [
      ...(groups.get(anchor) ?? []),
      <MovablePanel key={id} id={id} title={titleOf(id)} unlocked={unlocked} opacity={opacity}>{wrapped}</MovablePanel>,
    ]);
  };
  const drawList = pack ? MODULES.filter((m) => PACK_MODULES.includes(m.id)) : MODULES;
  for (const m of drawList) {
    if (m.game !== mode || !m.available) continue;
    if (!pack && (testDef ? m.id !== testDef.id : !settings.enabled[m.id])) continue;
    // ARAM-only modules stay off Summoner's Rift and Rift-only ones off Howling Abyss.
    if (!pack && !testDef && !info.preview && game && !moduleFitsMap(m, game.mapNumber)) continue;
    if (mode === 'tft') add(m.id, TFT_RENDERERS[m.id]?.({ advice: tftAdvice, state: tftState }));
    else if (m.id === 'ai-coach') add(m.id, coachCards.length ? <CoachCards cards={coachCards} /> : null);
    else if (SCREEN_RENDERERS[m.id]) {
      const node = SCREEN_RENDERERS[m.id]!({ analysis, game, preview: info.preview, coachCards });
      if (node) screenLayer.push(<MovablePanel key={m.id} id={m.id} title={m.title} unlocked={unlocked} screen opacity={settings.moduleOpacity[m.id] ?? 1}>{node}</MovablePanel>);
    }
    else add(m.id, LOL_RENDERERS[m.id]?.({ analysis, game, preview: info.preview, coachCards }));
  }

  const hint = useShownHint(info.visible && !info.preview);

  return (
    <div className="relative h-full w-full" style={{ opacity: settings.opacity }}>
      {pack ? (
        <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/10 bg-[#0B0F19]/85 px-4 py-1.5 text-[12px] font-semibold text-slate-200 backdrop-blur-md">
          <span><b className="text-[#60A5FA]">Testiraj overlay</b> · primjer podataka · prevuci panel za ručicu, pozicija se čuva za pravu igru</span>
          <button type="button" onClick={resetPanelOffsets} className="rounded-full border border-white/15 px-3 py-0.5 text-[11.5px] font-bold text-slate-200 hover:bg-white/10">
            Resetuj pozicije
          </button>
          <button
            type="button"
            onClick={() => void (isTauri() ? invoke('overlay_test_module', { module: null }) : Promise.resolve(window.close())).catch(() => undefined)}
            className="rounded-full bg-[#10B981] px-3 py-0.5 text-[11.5px] font-bold text-obsidian hover:brightness-110"
          >
            Završi test
          </button>
        </div>
      ) : !info.clickThrough ? (
        <div className="rs-card absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full px-4 py-1.5 text-[12px] font-semibold text-[#A7F3D0]">
          <span>Panels unlocked · drag a panel by its grip · F9 to lock and save</span>
          <button
            type="button"
            onClick={() => void (isTauri() ? invoke('overlay_set_click_through', { enabled: true }) : Promise.resolve()).catch(() => undefined)}
            className="rounded-full bg-[#10B981] px-3 py-0.5 text-[11.5px] font-bold text-[#04120C] hover:brightness-110"
          >
            Lock
          </button>
          <button type="button" onClick={resetPanelOffsets} className="rounded-full border border-[#10B981]/50 px-3 py-0.5 text-[11.5px] font-bold text-[#6EE7B7] hover:bg-[#10B981]/10">
            Reset positions
          </button>
        </div>
      ) : hint ? (
        <div className={cx('glass-hud absolute left-1/2 top-3 -translate-x-1/2 rounded-full px-4 py-1.5 text-[12px] font-semibold text-brand-soft')}>
          RiftSense overlay is on{groups.size === 0 && screenLayer.length === 0 && popups.length === 0 ? ' · waiting for game data' : ''} · F9 to move panels · Alt+Shift+O to hide
        </div>
      ) : null}
      {screenLayer}
      {mode === 'lol' && <PopupStack popups={popups} build={build} test={Boolean(testDef)} />}
      {[...groups.entries()].map(([anchor, nodes]) => (
        <div key={anchor} className={cx('absolute flex flex-col gap-2', ANCHOR_CLASS[anchor])}>
          {nodes}
        </div>
      ))}
    </div>
  );
}
