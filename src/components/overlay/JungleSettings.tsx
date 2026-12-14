import { invoke } from '@tauri-apps/api/core';
import { Crosshair, RotateCcw } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { isTauri } from '../../lib/tauri';
import { CAMP_LABEL, DEFAULT_TIMERS, type CampKind } from '../../overlay/jungle';
import { ACTIONS, overlayActions, useOverlaySettings, type ActionId, type JungleStart, type MinimapSettings } from '../../overlay/settings';
import { setOverlayMode } from '../../overlay/tftState';
import { useOverlayInfo } from '../../overlay/useOverlayFeed';
import { HotkeyButton } from './OverlayModuleRow';

const box = 'rounded-lg border border-line bg-obsidian-raised p-3 text-[12px] text-ink-muted';

export function Slider({ label, value, min, max, unit = '', onChange }: { label: ReactNode; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center justify-between gap-2">
      {label}
      <span className="flex items-center gap-2">
        <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-28 accent-brand-active" />
        <input
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))}
          className="num h-7 w-14 rounded-md border border-line bg-obsidian px-1.5 text-right text-[12px] text-ink"
        />
        {unit && <span className="w-4 text-ink-muted">{unit}</span>}
      </span>
    </label>
  );
}

const toClock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function parseClock(v: string): number | undefined {
  const m = /^(\d{1,2}):([0-5]\d)$/.exec(v.trim());
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

function TimeInput({ value, isDefault, onCommit }: { value: number; isDefault: boolean; onCommit: (s: number | undefined) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      value={text ?? toClock(value)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text !== null) onCommit(parseClock(text));
        setText(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className={cx('num h-7 w-14 rounded-md border bg-obsidian px-1.5 text-center text-[12px]', isDefault ? 'border-line text-ink-body' : 'border-brand-accent text-ink')}
      aria-label="m:ss"
    />
  );
}

/** Jungle Pathing module settings: minimap calibration, start buff, in-game hotkeys, camp timers. */
export default function JungleSettings({ hotkeyErrors }: { hotkeyErrors: Partial<Record<string, string>> }) {
  const s = useOverlaySettings();
  const info = useOverlayInfo();
  const mm = s.minimap;
  const set = (patch: Partial<MinimapSettings>) => overlayActions.setMinimap(patch);
  const calibrating = info.preview && !info.previewModule;
  const setAction = useCallback((id: ActionId) => (accel: string) => overlayActions.setActionHotkey(id, accel), []);

  const calibrate = () => {
    setOverlayMode('lol');
    if (!s.enabled['jungle-pathing']) overlayActions.setEnabled('jungle-pathing', true);
    if (!isTauri()) {
      window.open('/overlay.html?preview=1', '_blank', 'width=1280,height=720');
      return;
    }
    // Full preview has no time limit, so there is time to line the frame up with the minimap.
    void invoke('overlay_set_preview', { enabled: !calibrating }).catch(() => undefined);
  };

  return (
    <>
      <div className={cx(box, 'flex flex-col gap-2.5')}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-ink-body">Minimap position</span>
          <button
            type="button"
            onClick={calibrate}
            className={cx(
              'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
              calibrating ? 'border border-brand-accent bg-brand-primary/20 text-ink' : 'bg-brand-primary text-obsidian hover:brightness-110',
            )}
          >
            <Crosshair size={12} /> {calibrating ? 'Stop calibration' : 'Calibrate on screen'}
          </button>
        </div>
        <Slider label="Minimap Scale (same as in League)" value={mm.scale} min={0} max={100} onChange={(v) => set({ scale: v })} />
        <label className="flex items-center justify-between gap-2">
          Minimap side
          <select
            value={mm.side}
            onChange={(e) => set({ side: e.target.value as MinimapSettings['side'] })}
            className="h-8 rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink"
          >
            <option value="right">Right (League default)</option>
            <option value="left">Left (flipped)</option>
          </select>
        </label>
        <Slider label="Fine size" value={mm.sizeAdjust} min={-30} max={30} unit="%" onChange={(v) => set({ sizeAdjust: v })} />
        <Slider label="Fine X" value={mm.offsetX} min={-400} max={400} unit="px" onChange={(v) => set({ offsetX: v })} />
        <Slider label="Fine Y" value={mm.offsetY} min={-400} max={400} unit="px" onChange={(v) => set({ offsetY: v })} />
        <Slider label="Map border" value={mm.inset} min={0} max={12} unit="%" onChange={(v) => set({ inset: v })} />
        <p className="text-[11px] leading-snug">
          Set Minimap Scale to the value in League (Settings &gt; Interface). Then press Calibrate with League open in Borderless and nudge Fine
          size / X / Y until the dashed frame sits exactly on your minimap. If the camp dots sit a little inside or outside their camps, change Map border.
        </p>
      </div>

      <div className={cx(box, 'grid grid-cols-2 gap-x-4 gap-y-2.5')}>
        <label className="col-span-2 flex items-center justify-between gap-2">
          Start the clear at
          <select
            value={s.jungleStart}
            onChange={(e) => overlayActions.setJungleStart(e.target.value as JungleStart)}
            className="h-8 rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink"
          >
            <option value="auto">Auto (buff next to bot lane)</option>
            <option value="red">Red Brambleback</option>
            <option value="blue">Blue Sentinel</option>
          </select>
        </label>
        {ACTIONS.filter((a) => a.group === 'jungle').map((a) => (
          <div key={a.id} className="col-span-2 flex items-center justify-between gap-2" title={a.hint}>
            <span>{a.label}</span>
            <HotkeyButton value={s.actionHotkeys[a.id] ?? ''} onChange={setAction(a.id)} />
          </div>
        ))}
        {ACTIONS.filter((a) => a.group === 'jungle').map((a) => hotkeyErrors[a.id] && <p key={`${a.id}-err`} className="col-span-2 text-[11px] text-status-danger-text">{hotkeyErrors[a.id]}</p>)}
        <p className="col-span-2 text-[11px] leading-snug">
          League does not report jungle camp kills to apps, so press {s.actionHotkeys['jungle:clear'] || 'the Camp cleared hotkey'} when you finish
          the highlighted camp: its respawn timer starts and the route moves on. First spawns are timed from the game clock.
        </p>
      </div>

      <details className={box}>
        <summary className="cursor-pointer font-semibold text-ink-body">Camp timers (first spawn / respawn)</summary>
        <div className="mt-2.5 flex flex-col gap-1.5">
          {(Object.keys(DEFAULT_TIMERS) as CampKind[]).map((k) => {
            const o = s.campTimers[k] ?? {};
            const d = DEFAULT_TIMERS[k];
            return (
              <div key={k} className="flex items-center justify-between gap-2">
                <span>{CAMP_LABEL[k]}</span>
                <span className="flex items-center gap-1.5">
                  <TimeInput value={o.first ?? d.first} isDefault={o.first === undefined} onCommit={(v) => overlayActions.setCampTimer(k, 'first', v)} />
                  <span>/</span>
                  <TimeInput value={o.respawn ?? d.respawn} isDefault={o.respawn === undefined} onCommit={(v) => overlayActions.setCampTimer(k, 'respawn', v)} />
                </span>
              </div>
            );
          })}
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="text-[11px] leading-snug">Riot retunes camps some patches: change a value here (m:ss) and it applies right away.</p>
            <button type="button" onClick={() => overlayActions.resetCampTimers()} className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-ink-body hover:text-ink">
              <RotateCcw size={11} /> Defaults
            </button>
          </div>
        </div>
      </details>
    </>
  );
}
