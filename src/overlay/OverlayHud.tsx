import type { ReactNode } from 'react';
import { type LiveAnalysis } from '../engine/liveGameEngine';
import { useTftAdvice, type TftAdvice } from '../hooks/useTftAdvice';
import { cx } from '../lib/cx';
import { MODULES, useOverlaySettings, type Anchor, type GameKind, type ModuleId } from './settings';
import { useOverlayMode, useTftState, type TftState } from './tftState';
import { useOverlayFeed, useOverlayInfo } from './useOverlayFeed';
import { useCoachLive } from './useCoachLive';
import CoachCards from './widgets/CoachCards';
import GoldSpikeBar from './widgets/GoldSpikeBar';
import ObjectiveTimers from './widgets/ObjectiveTimers';
import ShopAdvice from './widgets/ShopAdvice';
import { TftEconomyWidget, TftPivotWidget } from './widgets/TftHud';
import TrinketAlert from './widgets/TrinketAlert';

const ANCHOR_CLASS: Record<Anchor, string> = {
  'top-left': 'left-6 top-6 items-start',
  'top-right': 'right-6 top-24 items-end',
  'bottom-left': 'bottom-40 left-6 items-start',
  'bottom-right': 'bottom-44 right-6 items-end',
  'center-top': 'left-1/2 top-24 -translate-x-1/2 items-center',
};

/**
 * Widget registries, one per game: module id -> render function. The window, hotkeys, anchors,
 * opacity and enable switches are shared. A module with no renderer is simply not drawn.
 * Adding a game = a new registry + a feed + module ids in overlay/settings.ts.
 */
const LOL_RENDERERS: Partial<Record<ModuleId, (a: LiveAnalysis) => ReactNode>> = {
  'minimap-objectives': (a) => <ObjectiveTimers objectives={a.objectives} />,
  'shop-overlay': (a) => (
    <div className="flex flex-col gap-2">
      <ShopAdvice analysis={a} />
      <GoldSpikeBar spike={a.goldSpike} />
    </div>
  ),
  'trinket-alert': (a) => (a.trinket ? <TrinketAlert alert={a.trinket} /> : null),
};

interface TftCtx { advice: TftAdvice; state: TftState }
const TFT_RENDERERS: Partial<Record<ModuleId, (c: TftCtx) => ReactNode>> = {
  'tft-pivot': (c) => <TftPivotWidget {...c} />,
  'tft-economy': (c) => <TftEconomyWidget {...c} />,
};

export default function OverlayHud() {
  const info = useOverlayInfo();
  const settings = useOverlaySettings();
  const savedMode = useOverlayMode();
  // The LoL mock game only runs in LoL preview; in TFT mode the TFT state drives the HUD.
  const { game, analysis } = useOverlayFeed(info.preview && savedMode === 'lol');
  const tftState = useTftState();
  const tftAdvice = useTftAdvice(tftState);
  // AI Coach (backend/ WebSocket). Empty unless the coach is configured and the user is logged in.
  const coachCards = useCoachLive(game, info.preview && savedMode === 'lol');

  // A live TFT game (if the client ever reports one) wins over the saved mode.
  const mode: GameKind = game?.gameMode === 'TFT' ? 'tft' : savedMode;

  // Group enabled widgets by anchor so several can share a corner without overlapping.
  const groups = new Map<Anchor, ReactNode[]>();
  const add = (id: ModuleId, node: ReactNode) => {
    if (!node) return;
    const anchor = settings.anchors[id];
    groups.set(anchor, [...(groups.get(anchor) ?? []), <div key={id}>{node}</div>]);
  };
  for (const m of MODULES) {
    if (m.game !== mode || !m.available || !settings.enabled[m.id]) continue;
    if (mode === 'tft') add(m.id, TFT_RENDERERS[m.id]?.({ advice: tftAdvice, state: tftState }));
    else if (m.id === 'ai-coach') add(m.id, coachCards.length ? <CoachCards cards={coachCards} /> : null);
    else if (analysis) add(m.id, LOL_RENDERERS[m.id]?.(analysis));
  }

  return (
    <div className="relative h-full w-full" style={{ opacity: settings.opacity }}>
      {!info.clickThrough && (
        <div className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-brand-accent bg-obsidian/90 px-4 py-1.5 text-[12px] font-semibold text-brand-soft">
          Overlay is interactive · Alt+O to return to click-through · Alt+Shift+O to hide
        </div>
      )}
      {[...groups.entries()].map(([anchor, nodes]) => (
        <div key={anchor} className={cx('absolute flex flex-col gap-2', ANCHOR_CLASS[anchor])}>
          {nodes}
        </div>
      ))}
    </div>
  );
}
