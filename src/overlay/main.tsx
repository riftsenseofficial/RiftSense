import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/montserrat';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '../index.css';
import './overlay.css';
import CrashGuard from '../components/CrashGuard';
import { startI18n } from '../i18n';
import { installGlobalErrorLogging, logError } from '../lib/crashLog';
import OverlayHud from './OverlayHud';

installGlobalErrorLogging();
// SR / EN: translates the rendered interface in place (switch in the title bar).
startI18n();

// Plain browser (npm run dev, no Tauri): give the page a backdrop so the HUD is visible.
if (!('__TAURI_INTERNALS__' in window)) {
  document.documentElement.style.background = '#1a2233';
}

// The overlay sits over the game: on an error draw nothing (stay transparent) and re-mount in 3 s.
ReactDOM.createRoot(document.getElementById('root') as HTMLElement, {
  onUncaughtError: (error) => logError('react-uncaught:overlay', error),
}).render(
  <React.StrictMode>
    <CrashGuard name="overlay" retryMs={3000}>
      <OverlayHud />
    </CrashGuard>
  </React.StrictMode>,
);
