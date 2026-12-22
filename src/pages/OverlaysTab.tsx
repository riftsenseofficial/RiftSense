import { invoke } from '@tauri-apps/api/core';
import { AlertTriangle, Castle, Shield, Timer, LayoutGrid, Layers, CheckCircle2, Clock, Coins, Compass, Cross, Eye, Gauge, Hammer, HeartPulse, Map as MapIcon, MonitorCheck, MousePointerClick, Play, Route, Scale, ShoppingBag, Sparkles, Swords, TrendingUp, Wand2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { requireCoachAccess } from '../coach/paywall';
import JungleSettings from '../components/overlay/JungleSettings';
import SkillHudSettings from '../components/overlay/SkillHudSettings';
import VoiceSettings from '../components/overlay/VoiceSettings';
import ModuleCard from '../components/overlay/ModuleCard';
import { HotkeyButton } from '../components/overlay/OverlayModuleRow';
import OverlayModuleTile from '../components/overlay/OverlayModuleTile';
import { usePerfStats } from '../hooks/usePerfStats';
import { cx } from '../lib/cx';
import { isTauri } from '../lib/tauri';
import { useHotkeyErrors } from '../overlay/hotkeys';
import { MODULES, PACK_TEST, PRIMARY_MODULES, activeCount, overlayActions, useOverlaySettings, type GameKind, type ModuleId, type Preset } from '../overlay/settings';
import { setOverlayMode } from '../overlay/tftState';
import { useOverlayInfo } from '../overlay/useOverlayFeed';
import { useLastAutoSwitch, useWindowMode } from '../overlay/windowMode';

const ICONS: Record<ModuleId, ReactNode> = {
  'tactical-loading': <Swords size={18} />,
  'minimap-objectives': <MapIcon size={18} />,
  'skill-order': <Wand2 size={18} />,
  'jungle-pathing': <Route size={18} />,
  'trinket-alert': <Eye size={18} />,
  'shop-overlay': <ShoppingBag size={18} />,
  'tft-pivot': <Compass size={18} />,
  'tft-economy': <Coins size={18} />,
  'ai-coach': <Sparkles size={18} />,
  'jungle-timers': <Clock size={18} />,
  'inhib-timers': <Castle size={18} />,
  'live-stats': <TrendingUp size={18} />,
  'gold-diff': <Scale size={18} />,
  'heal-tracker': <HeartPulse size={18} />,
  'aram-relics': <Cross size={18} />,
  'dynamic-build': <Hammer size={18} />,
  'tactical-advisor': <Sparkles size={18} />,
  'objective-strip': <LayoutGrid size={18} />,
  'augment-tiers': <Layers size={18} />,
  'relic-timer': <Timer size={18} />,
  'control-wards': <Eye size={18} />,
  'matchup-cards': <Shield size={18} />,
};

/** ARAM Health Relic timers (Riot retimes them now and then). */
function RelicSettings() {
  const r = useOverlaySettings().relics;
  const num = 'h-8 w-20 rounded-md border border-line bg-obsidian px-2 text-right text-[12px] text-ink';
  return (
    <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-line bg-obsidian-raised p-3 text-[12px] text-ink-muted">
      <label className="flex items-center justify-between gap-2">
        First spawn (s)
        <input type="number" min={0} max={900} value={r.first} onChange={(e) => overlayActions.setRelics({ first: Number(e.target.value) })} className={num} />
      </label>
      <label className="flex items-center justify-between gap-2">
        Respawn (s)
        <input type="number" min={5} max={600} value={r.respawn} onChange={(e) => overlayActions.setRelics({ respawn: Number(e.target.value) })} className={num} />
      </label>
    </div>
  );
}

/** Live Dynamic Build: open hotkey + item set sync in the client. */
function DynamicBuildSettings({ error }: { error?: string }) {
  const s = useOverlaySettings();
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-obsidian-raised p-3 text-[12px] text-ink-muted">
      <div className="flex items-center justify-between gap-2" title="In game: shows the Live Dynamic Build panel (press again to hide it).">
        <span>Open / close in game</span>
        <HotkeyButton value={s.actionHotkeys['build:toggle'] ?? ''} onChange={(a) => overlayActions.setActionHotkey('build:toggle', a)} />
      </div>
      {error && <p className="text-[11px] text-status-danger-text">{error}</p>}
      <label className="flex items-center justify-between gap-2">
        <span>Update the RiftSense item set in the client</span>
        <button
          type="button"
          role="switch"
          aria-checked={s.autoItemSet}
          onClick={() => overlayActions.setAutoItemSet(!s.autoItemSet)}
          className={cx('rounded-lg px-3 py-1 text-[11px] font-bold transition', s.autoItemSet ? 'bg-[#10B981] text-obsidian' : 'bg-[#1E293B] text-ink-muted')}
        >
          {s.autoItemSet ? 'ON' : 'OFF'}
        </button>
      </label>
      <p className="text-[11px] leading-snug">
        Only your own runes are read: the game does not share the enemies’ runes. The item set is written to the League client; the in-game shop
        may only pick up the new version after the game reloads it (reconnect or next game).
      </p>
    </div>
  );
}

/** Scouting "quick look" hotkey (in game the panel is hidden). */
function ScoutingPeekSettings({ error }: { error?: string }) {
  const s = useOverlaySettings();
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-obsidian-raised p-3 text-[12px] text-ink-muted">
      <div className="flex items-center justify-between gap-2" title="In game: shows Pre-Game Scouting for 10 s (press again to hide it).">
        <span>Quick look in game</span>
        <HotkeyButton value={s.actionHotkeys['scouting:peek'] ?? ''} onChange={(a) => overlayActions.setActionHotkey('scouting:peek', a)} />
      </div>
      {error && <p className="text-[11px] text-status-danger-text">{error}</p>}
    </div>
  );
}

const PRESET_BUTTONS: { id: Exclude<Preset, 'custom'>; label: string }[] = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'full', label: 'Full Coach' },
];

async function call(cmd: string, args?: Record<string, unknown>): Promise<string | null> {
  try {
    await invoke(cmd, args);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** League's window mode: Fullscreen warning with a one-click Borderless fix, and the auto switch. */
function WindowModePanel({ game }: { game: GameKind }) {
  const settings = useOverlaySettings();
  const { info, error, fix } = useWindowMode(game);
  const lastAuto = useLastAutoSwitch();
  const [busy, setBusy] = useState(false);
  if (!isTauri()) return null;

  const fullscreen = info?.mode === 'fullscreen';
  const ok = info?.mode === 'borderless' || info?.mode === 'windowed';

  return (
    <div
      className={cx(
        'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-obsidian-card px-4 py-3 text-[12px]',
        fullscreen ? 'border-status-danger/60' : 'border-line',
      )}
    >
      {fullscreen ? (
        <span className="flex min-w-0 flex-1 items-start gap-2 text-status-danger-text">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            <b>League of Legends is set to Fullscreen.</b> Overlays cannot draw over exclusive fullscreen.
            Switch to Borderless: it looks exactly the same (full screen) but the overlays show.
            {info?.clientRunning && ' Close League (client and game) first: game.cfg is only changed while League is not running.'}
          </span>
        </span>
      ) : ok ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 text-ink-body">
          <CheckCircle2 size={15} className="shrink-0 text-status-success-text" />
          League window mode: <b className="text-ink">{info?.mode === 'borderless' ? 'Borderless' : 'Windowed'}</b>. Overlays can draw on top of the game.
          {lastAuto && <span className="text-ink-muted">(switched automatically at {fmtTime(lastAuto.at)})</span>}
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2 text-ink-muted">
          <MonitorCheck size={15} className="shrink-0" />
          {info?.configPath ? 'League window mode could not be read.' : 'League of Legends install not found yet (start the client once).'} Use
          Borderless in League: Settings &gt; Video &gt; Window Mode.
        </span>
      )}

      {fullscreen && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await fix();
            setBusy(false);
          }}
          className="rounded-lg bg-brand-primary px-3.5 py-1.5 text-[12px] font-semibold text-obsidian transition hover:brightness-110 disabled:opacity-60"
        >
          {busy ? 'Switching…' : 'Switch to Borderless automatically'}
        </button>
      )}

      <label className="ml-auto flex items-center gap-2 text-ink-muted" title="Like Blitz / Porofessor: RiftSense sets League's game.cfg to Borderless (a backup is kept next to it).">
        <button
          type="button"
          role="switch"
          aria-checked={settings.autoBorderless}
          onClick={() => overlayActions.setAutoBorderless(!settings.autoBorderless)}
          className={cx('rounded-lg px-3 py-1 text-[11px] font-bold transition', settings.autoBorderless ? 'bg-[#10B981] text-obsidian' : 'bg-[#1E293B] text-ink-muted')}
        >
          {settings.autoBorderless ? 'ON' : 'OFF'}
        </button>
        Auto Borderless
      </label>

      {error && <p className="w-full text-status-danger-text">{error}</p>}
    </div>
  );
}

/** Screen 4: Overlays Control Center. Rendered as a tab inside LolPage / TftPage. */
export default function OverlaysTab({ game = 'lol' }: { game?: GameKind }) {
  const settings = useOverlaySettings();
  const info = useOverlayInfo();
  const hotkeyErrors = useHotkeyErrors();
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
    void run('overlay_set_preview', { enabled: !(info.preview && !info.previewModule) });
  };

  const testModule = (id: ModuleId) => {
    const def = MODULES.find((m) => m.id === id);
    if (def) setOverlayMode(def.game);
    if (!isTauri()) {
      window.open(`/overlay.html?test=${id}`, '_blank', 'width=1280,height=720');
      return;
    }
    void run('overlay_test_module', { module: info.previewModule === id ? null : id });
  };

  /** v2.5.0 "Testiraj overlay": all 8 components of the In-Game Overlay paket with sample data, draggable. */
  const packTesting = info.preview && info.previewModule === PACK_TEST;
  const testPack = () => {
    setOverlayMode('lol');
    if (!isTauri()) {
      window.open(`/overlay.html?test=${PACK_TEST}`, '_blank', 'width=1600,height=900');
      return;
    }
    void run('overlay_test_module', { module: packTesting ? null : PACK_TEST });
  };

  const primary = game === 'lol' ? PRIMARY_MODULES.map((id) => MODULES.find((m) => m.id === id)!).filter(Boolean) : [];
  const others = MODULES.filter((m) => m.game === game && !primary.some((p) => p.id === m.id));
  const fullPreview = info.preview && !info.previewModule;

  return (
    <div className="flex flex-col gap-5">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="pill flex items-center gap-1.5 border border-line bg-obsidian-card text-ink-body">
          <Gauge size={12} className="text-brand-accent" />
          <span className="num">{active} Active • {ramMb} MB RAM</span>
        </span>

        {game === 'lol' && (
        <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="Coach preset">
          {PRESET_BUTTONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => overlayActions.applyPreset(p.id)}
              className={cx(
                'rounded-md px-3 py-1.5 text-[12px] font-semibold transition',
                settings.preset === p.id ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          {game === 'lol' && (
            <button
              type="button"
              onClick={testPack}
              title="Svih 8 komponenti In-Game Overlay paketa sa primjerom podataka. Prevuci panele: pozicije se čuvaju za pravu igru."
              className="flex items-center gap-1.5 rounded-lg border border-brand-active/60 bg-obsidian-card px-4 py-2 text-[13px] font-semibold text-ink transition hover:border-brand-active hover:bg-brand-primary/10"
            >
              <MousePointerClick size={14} /> {packTesting ? 'Završi test' : 'Testiraj overlay'}
            </button>
          )}
          <button
            type="button"
            onClick={togglePreview}
            className="flex items-center gap-1.5 rounded-lg bg-brand-primary px-4 py-2 text-[13px] font-semibold text-obsidian transition hover:brightness-110"
          >
            <Play size={14} /> {fullPreview ? 'Stop Preview' : game === 'tft' ? 'Preview TFT Overlay HUD' : 'Preview Overlay HUD'}
          </button>
        </div>
      </div>

      <WindowModePanel game={game} />

      {/* v2.2.0: Voice Alerts (local Windows voice) */}
      {game === 'lol' && <VoiceSettings />}

      {error && <p className="rounded-lg border border-status-danger/40 bg-obsidian-card px-3 py-2 text-[12px] text-status-danger-text">{error}</p>}

      {/* Main modules: switch, live test, position, opacity, hotkey */}
      {primary.length > 0 && (
        <p className="-mb-2 text-[12px] text-ink-muted">
          Every module reads the same one-per-second game sample: switching more of them on costs no extra FPS.
        </p>
      )}
      {primary.length > 0 && (
        <div className="grid grid-cols-1 items-start gap-4 min-[900px]:grid-cols-2 min-[1300px]:grid-cols-3">
          {primary.map((m) => (
            <OverlayModuleTile
              key={m.id}
              module={m}
              icon={ICONS[m.id]}
              enabled={settings.enabled[m.id]}
              anchor={settings.anchors[m.id]}
              opacity={settings.moduleOpacity[m.id] ?? 1}
              hotkey={settings.hotkeys[m.id] ?? ''}
              hotkeyError={hotkeyErrors[m.id]}
              testing={info.previewModule === m.id}
              onTest={() => testModule(m.id)}
              guardEnable={m.id === 'ai-coach' ? (go) => void requireCoachAccess(go, 'overlay', 'standard') : undefined}
              hidePosition={m.id === 'jungle-pathing' || m.id === 'skill-order' || m.id === 'jungle-timers'}
            >
              {(m.id === 'jungle-pathing' || m.id === 'jungle-timers') && <JungleSettings hotkeyErrors={hotkeyErrors} />}
              {m.id === 'skill-order' && <SkillHudSettings />}
              {m.id === 'aram-relics' && <RelicSettings />}
              {m.id === 'dynamic-build' && <DynamicBuildSettings error={hotkeyErrors['build:toggle']} />}
              {m.id === 'tactical-loading' && <ScoutingPeekSettings error={hotkeyErrors['scouting:peek']} />}
            </OverlayModuleTile>
          ))}
        </div>
      )}

      {/* Other modules */}
      {primary.length > 0 && others.length > 0 && (
        <h2 className="-mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-muted">More modules</h2>
      )}
      <div className="grid grid-cols-2 gap-4 min-[1150px]:grid-cols-3">
        {others.map((m) => (
          <ModuleCard key={m.id} module={m} enabled={settings.enabled[m.id]} anchor={settings.anchors[m.id]} icon={ICONS[m.id]} />
        ))}
      </div>

      {/* Window controls */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-obsidian-card px-4 py-3 text-[12px] text-ink-muted">
        <label className="flex items-center gap-2">
          HUD opacity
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
          <kbd className="rounded border border-line px-1.5 py-0.5 text-ink-body">Alt+Shift+O</kbd> show / hide ·{' '}
          <kbd className="rounded border border-line px-1.5 py-0.5 text-ink-body">F9</kbd> /{' '}
          <kbd className="rounded border border-line px-1.5 py-0.5 text-ink-body">Alt+O</kbd> unlock / lock panels
          {game === 'lol' && (
            <>
              {' '}· <kbd className="rounded border border-line px-1.5 py-0.5 text-ink-body">Alt+V</kbd> Voice coach (hold)
            </>
          )}
        </span>
      </div>

      <p className="text-[11px] text-ink-muted">
        Overlays are click-through and never take focus: your clicks go straight to the game. League must run in Borderless or Windowed mode for the
        overlay to draw on top of it. Modules marked Soon are not built yet and are not counted as active.
      </p>
    </div>
  );
}
