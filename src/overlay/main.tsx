import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '../index.css';
import './overlay.css';
import OverlayHud from './OverlayHud';

// Plain browser (npm run dev, no Tauri): give the page a backdrop so the HUD is visible.
if (!('__TAURI_INTERNALS__' in window)) {
  document.documentElement.style.background = '#1a2233';
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <OverlayHud />
  </React.StrictMode>,
);
