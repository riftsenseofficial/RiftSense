import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useSyncExternalStore } from 'react';
import { isTauri } from '../lib/tauri';
import { ACTIONS, MODULES, isActionId, overlayActions, useOverlaySettings, type ModuleId } from './settings';

/**
 * Per-module toggle hotkeys. The MAIN window owns them: it sends the saved accelerators to Rust
 * (global shortcuts work while League has focus) and flips the module when Rust reports a press.
 * The overlay window picks the change up through the settings store (localStorage `storage` event).
 */

let errors: Partial<Record<string, string>> = {};
const listeners = new Set<() => void>();
const setErrors = (next: Partial<Record<string, string>>) => {
  errors = next;
  listeners.forEach((l) => l());
};

/** Hotkeys Rust could not register (invalid, or taken by another app), by module. */
export const useHotkeyErrors = (): Partial<Record<string, string>> =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => errors, () => errors);

/** Call once, in the main window (App.tsx). */
export function useOverlayHotkeySync(): void {
  const { hotkeys, actionHotkeys } = useOverlaySettings();
  const key = JSON.stringify([hotkeys, actionHotkeys]);

  useEffect(() => {
    if (!isTauri()) return;
    // In-game actions (e.g. "jungle:clear") ride on the same Rust map; the overlay window handles them.
    const available = Object.fromEntries([
      ...MODULES.filter((m) => m.available).map((m) => [m.id, hotkeys[m.id] ?? '']),
      ...ACTIONS.map((a) => [a.id, actionHotkeys[a.id] ?? '']),
    ]);
    invoke<Record<string, string>>('overlay_set_module_hotkeys', { hotkeys: available })
      .then((e) => setErrors(e))
      .catch((e) => console.warn('[overlay] hotkeys not registered:', e));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | null = null;
    let alive = true;
    void listen<{ id: string }>('overlay:module-hotkey', (e) => {
      if (isActionId(e.payload.id)) return; // handled by the overlay window (useJungleTracker)
      const on = overlayActions.toggle(e.payload.id as ModuleId);
      // Turning a module ON from the game should also bring the overlay up.
      if (on) void invoke('overlay_show').catch(() => undefined);
    }).then((u) => {
      if (alive) un = u;
      else u();
    });
    return () => {
      alive = false;
      un?.();
    };
  }, []);
}

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift'] as const;

/** KeyboardEvent -> accelerator ("Alt+Shift+1"), or null while only modifiers are held. */
export function accelFromEvent(e: KeyboardEvent): string | null {
  const code = e.code;
  if (/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(code)) return null;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^Numpad[0-9]$/.test(code)) key = code;
  else if (/^F([1-9]|1[0-2])$/.test(code)) key = code;
  else if (['Backquote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash', 'Backslash'].includes(code)) key = code;
  if (!key) return null;
  const mods = MOD_ORDER.filter((m) => (m === 'Ctrl' ? e.ctrlKey : m === 'Alt' ? e.altKey : e.shiftKey));
  // A bare letter would fire while typing in chat / casting spells: require a modifier (F-keys excepted).
  if (mods.length === 0 && !/^F\d+$/.test(key)) return null;
  return [...mods, key].join('+');
}
