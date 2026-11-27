import { invoke } from '@tauri-apps/api/core';
import { Coins, Compass, Eye, Gauge, Map as MapIcon, MousePointerClick, Play, ShoppingBag, Sparkles, Swords, Timer, Wand2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import ModuleCard from '../components/overlay/ModuleCard';
import { usePerfStats } from '../hooks/usePerfStats';
import { cx } from '../lib/cx';
import { isTauri } from '../lib/tauri';
import { MODULES, activeCount, overlayActions, useOverlaySettings, type GameKind, type ModuleId, type Preset } from '../overlay/settings';
import { setOverlayMode } from '../overlay/tftState';
import { useOverlayInfo } from '../overlay/useOverlayFeed';

const ICONS: Record<ModuleId, ReactNode> = {
  'tactical-loading': <Swords size={18} />,
  'minimap-objectives': <MapIcon size={18} />,
  'skill-order': <Wand2 size={18} />,
  'trinket-alert': <Eye size={18} />,
  'ult-tracker': <Timer size={18} />,
  'shop-overlay': <ShoppingBag size={18} />,
  'tft-pivot': <Compass size={18} />,
  'tft-economy': <Coins size={18} />,
  'ai-coach': <Sparkles size={18} />,
};

const PRESET_BUTTONS: { id: Exclude<Preset, 'custom'>; label: string }[] = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'full', label: 'Full AI Coach' },
];

async function call(cmd: string, args?: Record<string, unknown>): Promise<string | null> {
  try {
    await invoke(cmd, args);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Screen 4: Overlays Control Center. Rendered as a tab inside LolPage. */
export default function OverlaysTab({ game = 'lol' }: { game?: GameKind }) {
  const settings = useOverlaySettings();
  const info = useOverlayInfo();
  const { ramMb } = usePerfStats();
  const [error, setError] = useState<string | null>(null);
  const active = activeCount(settings, game);

  const run = async (cmd: string, args?: Record<string, unknown>) => setError(await call(cmd, args));

  const togglePreview = () => {
    setOverlayMode(game);
    if (!isTauri()) {
      window.open('/overlay.html?preview=1', '_blank', 'width=1280,height=720');
      return;
    }
    void run('overlay_set_preview', { enabled: !info.preview });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="pill flex items-center gap-1.5 border border-line bg-obsidian-card text-ink-body">
          <Gauge size={12} className="text-brand-accent" />
          <span className="num">{active} Active • {ramMb} MB RAM</span>
        </span>

        {game === 'lol' && (
        <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="AI Coach preset">
          {PRESET_BUTTONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => overlayActions.applyPreset(p.id)}
              className={cx(
                'rounded-md px-3 py-1.5 text-[12px] font-semibold transition',
                settings.preset === p.id ? 'bg-brand-primary text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={togglePreview}
            className="flex items-center gap-1.5 rounded-lg bg-brand-primary px-4 py-2 text-[13px] font-semibold text-white transition hover:brightness-110"
          >
            <Play size={14} /> {info.preview ? 'Stop Preview' : game === 'tft' ? 'Preview TFT Overlay HUD' : 'Preview Overlay HUD'}
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg border border-status-danger/40 bg-obsidian-card px-3 py-2 text-[12px] text-status-danger-text">{error}</p>}

      {/* 3 x 2 module grid */}
      <div className="grid grid-cols-3 gap-4">
        {MODULES.filter((m) => m.game === game).map((m) => (
          <ModuleCard key={m.id} module={m} enabled={settings.enabled[m.id]} anchor={settings.anchors[m.id]} icon={ICONS[m.id]} />
        ))}
      </div>

      {/* Window controls */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-obsidian-card px-4 py-3 text-[12px] text-ink-muted">
        <label className="flex items-center gap-2">
          Opacity
          <input
            type="range"
            min={50}
            max={100}
            value={Math.round(settings.opacity * 100)}
            onChange={(e) => overlayActions.setOpacity(Number(e.target.value) / 100)}
            className="w-28 accent-brand-active"
          />
          <span className="num w-8 text-ink-body">{Math.round(settings.opacity * 100)}%</span>
        </label>

        <button
          type="button"
          onClick={() => void run('overlay_set_click_through', { enabled: !info.clickThrough })}
          className="flex items-center gap-1.5 font-semibold text-ink-body transition hover:text-ink"
        >
          <MousePointerClick size={13} /> Click-through: {info.clickThrough ? 'On' : 'Off (interactive)'}
        </button>

        <button
          type="button"
          onClick={() => void run(info.visible ? 'overlay_hide' : 'overlay_show')}
          className="font-semibold text-ink-body transition hover:text-ink"
        >
          {info.visible ? 'Hide overlay' : 'Show overlay'}
        </button>

        <span className="ml-auto">
          <kbd className="rounded border border-line px-1.5 py-0.5 text-ink-body">Alt+O</kbd> click-through ·{' '}
          <kbd className="rounded border border-line px-1.5 py-0.5 text-ink-body">Alt+Shift+O</kbd> show / hide
        </span>
      </div>

      <p className="text-[11px] text-ink-muted">
        League must run in Borderless or Windowed mode for the overlay to draw on top of it. Modules marked Soon are not built yet and are not counted as active.
      </p>
    </div>
  );
}
