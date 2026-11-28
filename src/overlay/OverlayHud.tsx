import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEMO_BUILD } from '../data/mockBuild';
import { type LiveAnalysis } from '../engine/liveGameEngine';
import { useTftAdvice, type TftAdvice } from '../hooks/useTftAdvice';
import { cx } from '../lib/cx';
import type { LiveGame } from '../types/live';
import { loadCurrentBuild } from './buildStore';
import { MODULES, useOverlaySettings, type Anchor, type GameKind, type ModuleId } from './settings';
import { useOverlayMode, useTftState, type TftState } from './tftState';
import { useOverlayFeed, useOverlayInfo } from './useOverlayFeed';
import { useCoachLive, type CoachCard } from './useCoachLive';
import CoachCards from './widgets/CoachCards';
import GoldCsStrip from './widgets/GoldCsStrip';
import GoldSpikeBar from './widgets/GoldSpikeBar';
import JunglePathing from './widgets/JunglePathing';
import ObjectiveTimers from './widgets/ObjectiveTimers';
import PreGameScoutingWidget from './widgets/PreGameScouting';
import RunesStrip from './widgets/RunesStrip';
import ShopAdvice from './widgets/ShopAdvice';
import SkillOrderHud from './widgets/SkillOrderHud';
import { TftEconomyWidget, TftPivotWidget } from './widgets/TftHud';
import TrinketAlert from './widgets/TrinketAlert';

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

/** Sample cards for "Test live on screen" of the AI Coach module (no login / backend needed). */
const SAMPLE_COACH_CARDS: CoachCard[] = [
  { kind: 'card', severity: 'critical', title: 'Baron in 0:45', text: 'Ward the pit now and group mid: their jungler is bot side.' },
  { kind: 'card', severity: 'info', title: 'Back now', text: '1,300 gold = Lost Chapter. Your wave is pushing, safe recall.' },
];

interface LolCtx { analysis: LiveAnalysis | null; game: LiveGame | null; preview: boolean }

/**
 * Widget registries, one per game: module id -> render function. The window, hotkeys, anchors,
 * opacity and enable switches are shared. A module with no renderer is simply not drawn.
 */
const LOL_RENDERERS: Partial<Record<ModuleId, (c: LolCtx) => ReactNode>> = {
  // Pre-Game Scouting must draw on the loading screen, before Live Client data exists.
  'tactical-loading': (c) => <PreGameScoutingWidget preview={c.preview} />,
  'minimap-objectives': (c) =>
    c.analysis || c.game ? (
      <div className="flex flex-col gap-2">
        {c.game && <GoldCsStrip game={c.game} />}
        {c.analysis && <ObjectiveTimers objectives={c.analysis.objectives} />}
      </div>
    ) : null,
  'shop-overlay': (c) =>
    c.analysis ? (
      <div className="flex flex-col gap-2">
        <RunesStrip build={loadCurrentBuild() ?? (c.preview ? DEMO_BUILD : null)} />
        <ShopAdvice analysis={c.analysis} />
        <GoldSpikeBar spike={c.analysis.goldSpike} />
      </div>
    ) : null,
  'trinket-alert': (c) => (c.analysis?.trinket ? <TrinketAlert alert={c.analysis.trinket} /> : null),
  // Live level + skill ranks (Live Client API activePlayer.abilities) -> next skill to level.
  'skill-order': (c) => (c.game?.active ? <SkillOrderHud game={c.game} /> : null),
};

/** Modules drawn at a fixed spot of the screen (not in an anchor corner): the minimap one. */
const SCREEN_RENDERERS: Partial<Record<ModuleId, (c: LolCtx) => ReactNode>> = {
  'jungle-pathing': (c) => (c.game ? <JunglePathing game={c.game} preview={c.preview} /> : null),
};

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

  // "Test live on screen" of one module: only that one is drawn, with sample data.
  const testDef = useMemo(() => MODULES.find((m) => m.id === info.previewModule) ?? null, [info.previewModule]);
  const previewGame: GameKind = testDef ? testDef.game : savedMode;
  const lolPreview = info.preview && previewGame === 'lol';

  // The LoL mock game only runs in LoL preview; in TFT mode the TFT state drives the HUD.
  const { game, analysis } = useOverlayFeed(lolPreview);
  const tftState = useTftState();
  const tftAdvice = useTftAdvice(tftState);
  // AI Coach (backend/ WebSocket). Empty unless the coach is configured and the user is logged in.
  const liveCoachCards = useCoachLive(game, lolPreview);
  const coachCards = liveCoachCards.length === 0 && lolPreview ? SAMPLE_COACH_CARDS : liveCoachCards;

  // A live TFT game (if the client ever reports one) wins over the saved mode.
  const mode: GameKind = testDef ? testDef.game : game?.gameMode === 'TFT' ? 'tft' : savedMode;

  // Group widgets by anchor so several can share a corner without overlapping.
  const groups = new Map<Anchor, ReactNode[]>();
  const screenLayer: ReactNode[] = [];
  const add = (id: ModuleId, node: ReactNode) => {
    if (!node) return;
    const anchor = settings.anchors[id];
    const opacity = settings.moduleOpacity[id] ?? 1;
    const wrapped = testDef ? (
      <div className="relative mt-8 rounded-2xl outline-dashed outline-2 outline-offset-4 outline-brand-accent">
        <span className="absolute -top-7 left-0 whitespace-nowrap rounded-full bg-brand-primary px-2.5 py-0.5 text-[11px] font-bold text-white">
          TEST · {testDef.title}
        </span>
        {node}
      </div>
    ) : (
      node
    );
    groups.set(anchor, [...(groups.get(anchor) ?? []), <div key={id} style={{ opacity }}>{wrapped}</div>]);
  };
  for (const m of MODULES) {
    if (m.game !== mode || !m.available) continue;
    if (testDef ? m.id !== testDef.id : !settings.enabled[m.id]) continue;
    if (mode === 'tft') add(m.id, TFT_RENDERERS[m.id]?.({ advice: tftAdvice, state: tftState }));
    else if (m.id === 'ai-coach') add(m.id, coachCards.length ? <CoachCards cards={coachCards} /> : null);
    else if (SCREEN_RENDERERS[m.id]) {
      const node = SCREEN_RENDERERS[m.id]!({ analysis, game, preview: info.preview });
      if (node) screenLayer.push(<div key={m.id} style={{ opacity: settings.moduleOpacity[m.id] ?? 1 }}>{node}</div>);
    }
    else add(m.id, LOL_RENDERERS[m.id]?.({ analysis, game, preview: info.preview }));
  }

  const hint = useShownHint(info.visible && !info.preview);

  return (
    <div className="relative h-full w-full" style={{ opacity: settings.opacity }}>
      {!info.clickThrough ? (
        <div className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-brand-accent bg-obsidian/90 px-4 py-1.5 text-[12px] font-semibold text-brand-soft">
          Overlay is interactive · Alt+O to return to click-through · Alt+Shift+O to hide
        </div>
      ) : hint ? (
        <div className={cx('glass-hud absolute left-1/2 top-3 -translate-x-1/2 rounded-full px-4 py-1.5 text-[12px] font-semibold text-brand-soft')}>
          RiftSense overlay is on{groups.size === 0 && screenLayer.length === 0 ? ' · waiting for game data' : ''} · Alt+Shift+O to hide
        </div>
      ) : null}
      {screenLayer}
      {[...groups.entries()].map(([anchor, nodes]) => (
        <div key={anchor} className={cx('absolute flex flex-col gap-2', ANCHOR_CLASS[anchor])}>
          {nodes}
        </div>
      ))}
    </div>
  );
}
