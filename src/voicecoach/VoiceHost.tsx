import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { lazy, Suspense, useEffect } from 'react';
import { PLAYING } from '../components/tft/lab/TftLab';
import { useLcu } from '../context/LcuContext';
import { useLang } from '../i18n';
import { isTauri } from '../lib/tauri';
import type { GameId, View } from '../types';
import { bindHotkey, press, release, setHost } from './controller';
import { allowMicrophone } from './devices';
import { followLang, setHotkeyError, usePanel, useVoiceCoach } from './store';

const VoicePanel = lazy(() => import('./VoicePanel'));

/** Mounted once in the main window. Shows nothing, and the microphone is closed, until the player starts it. */
export default function VoiceHost({ game, onNavigate }: { game: GameId; onNavigate: (v: View) => void }) {
  const s = useVoiceCoach(), open = usePanel(), playing = PLAYING.has(useLcu().gameflow), consent = s.consentAt !== null, g = game === 'tft' ? 'tft' : 'lol';
  useEffect(() => { setHost({ game: g, navigate: onNavigate, playing }); }, [g, onNavigate, playing]);
  const lang = useLang();
  useEffect(() => { followLang(lang); }, [lang]);
  // Without consent there is no shortcut and no permission for the microphone.
  useEffect(() => { void allowMicrophone(consent); }, [consent]);
  useEffect(() => { bindHotkey(consent ? s.hotkey : null).then(() => setHotkeyError(null), (e: unknown) => setHotkeyError(typeof e === 'string' ? e : 'taken')); }, [consent, s.hotkey]);
  useEffect(() => {
    if (!isTauri() || !consent) return;
    let held = false;
    const off = listen<{ down: boolean }>('voice-ptt', (e) => {
      const { down } = e.payload;
      if (down === held) return; // Windows repeats a held key
      held = down;
      if (!down) { release(); return; }
      // While the overlay is being tested, Alt+V belongs to it.
      void invoke<{ preview: boolean }>('overlay_state').catch(() => ({ preview: false })).then((o) => { if (held && !o.preview) press(); });
    });
    return () => { void off.then((f) => f()); };
  }, [consent]);
  return open && !playing ? <Suspense fallback={null}><VoicePanel key={g} game={g} /></Suspense> : null;
}
