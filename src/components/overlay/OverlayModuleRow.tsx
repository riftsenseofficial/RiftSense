import { Keyboard, MonitorPlay, Square } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { accelFromEvent } from '../../overlay/hotkeys';
import { overlayActions, type Anchor, type ModuleDef } from '../../overlay/settings';

export const ANCHORS: { id: Anchor; label: string }[] = [
  { id: 'top-left', label: 'Top left' },
  { id: 'center-top', label: 'Top center' },
  { id: 'top-right', label: 'Top right' },
  { id: 'left-center', label: 'Middle left' },
  { id: 'right-center', label: 'Middle right' },
  { id: 'bottom-left', label: 'Bottom left' },
  { id: 'center-bottom', label: 'Bottom center' },
  { id: 'bottom-right', label: 'Bottom right' },
];

interface Props {
  module: ModuleDef;
  icon: ReactNode;
  enabled: boolean;
  anchor: Anchor;
  opacity: number;
  hotkey: string;
  hotkeyError?: string;
  testing: boolean;
  onTest: () => void;
  /** Gate for enabling (e.g. the RiftSense Coach paywall). Calls `go` when allowed. */
  guardEnable?: (go: () => void) => void;
  /** Modules drawn at a fixed spot (the minimap one) have no corner position. */
  hidePosition?: boolean;
  /** Extra module settings, shown under the standard ones. */
  children?: ReactNode;
}

/** Click, then press a key combination. Backspace clears, Esc cancels. */
export function HotkeyButton({ value, onChange }: { value: string; onChange: (accel: string) => void }) {
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') return setRecording(false);
      if (e.code === 'Backspace' || e.code === 'Delete') {
        onChange('');
        return setRecording(false);
      }
      const accel = accelFromEvent(e);
      if (accel) {
        onChange(accel);
        setRecording(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, onChange]);

  return (
    <button
      type="button"
      onClick={() => setRecording((r) => !r)}
      title="Click, then press a key combination (with Alt, Ctrl or Shift). Backspace removes it, Esc cancels."
      className={cx(
        'h-8 min-w-[120px] rounded-md border px-2.5 text-[12px] font-semibold transition',
        recording ? 'animate-pulse border-brand-accent bg-brand-primary/20 text-ink' : 'border-line bg-obsidian text-ink-body hover:text-ink',
      )}
    >
      {recording ? 'Press keys…' : value || 'Not set'}
    </button>
  );
}

/** One main overlay module: switch, live test, position, opacity, hotkey. Same card style as ModuleCard. */
export default function OverlayModuleRow({ module: m, icon, enabled, anchor, opacity, hotkey, hotkeyError, testing, onTest, guardEnable, hidePosition, children }: Props) {
  const setHotkey = useCallback((accel: string) => overlayActions.setHotkey(m.id, accel), [m.id]);

  const toggle = () => {
    const go = () => overlayActions.setEnabled(m.id, !enabled);
    if (!enabled && guardEnable) guardEnable(go);
    else go();
  };

  return (
    <div
      className={cx(
        'flex flex-col gap-3 rounded-xl border bg-obsidian-card p-4 transition',
        enabled ? 'border-brand-active/60 shadow-glow-accent' : 'border-line',
      )}
    >
      <div className="flex items-start gap-3">
        <div className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', enabled ? 'bg-brand-primary/20 text-brand-accent' : 'bg-obsidian-raised text-ink-muted')}>
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-bold leading-tight text-ink">{m.title}</h3>
          <p className="mt-1 text-[12px] leading-snug text-ink-muted">{m.blurb}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={`${m.title}: ${enabled ? 'On' : 'Off'}`}
          onClick={toggle}
          className={cx(
            'shrink-0 rounded-lg px-3.5 py-1.5 text-[12px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
            enabled ? 'bg-[#10B981] text-obsidian' : 'bg-[#1E293B] text-ink-muted',
          )}
        >
          {enabled ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-line bg-obsidian-raised p-3 text-[12px] text-ink-muted">
        {!hidePosition && <label className="flex items-center justify-between gap-2">
          Position
          <select
            value={anchor}
            onChange={(e) => overlayActions.setAnchor(m.id, e.target.value as Anchor)}
            className="h-8 rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink"
          >
            {ANCHORS.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
        </label>}

        <label className="flex items-center justify-between gap-2">
          Opacity
          <span className="flex items-center gap-2">
            <input
              type="range"
              min={20}
              max={100}
              value={Math.round(opacity * 100)}
              onChange={(e) => overlayActions.setModuleOpacity(m.id, Number(e.target.value) / 100)}
              className="w-24 accent-brand-active"
            />
            <span className="num w-9 text-right text-ink-body">{Math.round(opacity * 100)}%</span>
          </span>
        </label>

        <div className="col-span-2 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5"><Keyboard size={13} /> On / off hotkey</span>
          <HotkeyButton value={hotkey} onChange={setHotkey} />
        </div>
        {hotkeyError && <p className="col-span-2 text-[11px] text-status-danger-text">{hotkeyError}</p>}
      </div>

      {children}

      <button
        type="button"
        onClick={onTest}
        className={cx(
          'flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-semibold transition',
          testing ? 'border border-brand-accent bg-brand-primary/20 text-ink' : 'bg-brand-primary text-obsidian hover:brightness-110',
        )}
      >
        {testing ? <><Square size={13} /> Stop test</> : <><MonitorPlay size={14} /> Test live on screen</>}
      </button>
    </div>
  );
}
