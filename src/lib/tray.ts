import { invoke } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { useLang } from '../i18n';
import { isTauri } from './tauri';

/**
 * System tray (Rust `tray.rs`, v2.1.0): X hides the main window next to the clock, the tray icon
 * brings it back, and it opens by itself when the League client starts. This keeps the tray menu
 * ("Open RiftSense" / "Quit RiftSense") in the app language. Main window only (App.tsx).
 */
export function useTrayLanguage(): void {
  const lang = useLang();
  useEffect(() => {
    if (!isTauri()) return;
    void invoke('tray_set_lang', { lang }).catch(() => undefined);
  }, [lang]);
}
