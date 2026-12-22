import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/montserrat';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './index.css';
import ClientFlow from './flow/ClientFlow';
import PageErrorBoundary from './components/PageErrorBoundary';
import { LcuProvider } from './context/LcuContext';
import { ToastProvider } from './context/ToastContext';
import { startI18n } from './i18n';
import { installGlobalErrorLogging, logError } from './lib/crashLog';

/**
 * Every error goes to %APPDATA%\RiftSense\crash.log (via Rust) and the last one to
 * localStorage 'riftsense:last-crash', so the cause is always visible after a restart.
 */
const rememberCrash = (error: unknown, where: string) => logError(where, error);
installGlobalErrorLogging();
// SR / EN: translates the rendered interface in place (switch in the title bar).
startI18n();

// The window itself never scrolls (each page scrolls inside <main>). If something scrolls it anyway
// (scrollIntoView, focus), snap back so the title bar can't slide out of view.
window.addEventListener('scroll', () => {
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
});

// Last line of defence: anything that escapes the page boundary shows a message, never a blank window.
const goHome = () => {
  try {
    sessionStorage.setItem('riftsense:view', 'home');
    localStorage.setItem('riftsense:view', 'home');
  } catch {
    /* ignore */
  }
  window.location.reload();
};

ReactDOM.createRoot(document.getElementById('root') as HTMLElement, {
  onUncaughtError: (error) => rememberCrash(error, 'react-uncaught'),
  onCaughtError: (error) => rememberCrash(error, 'react-caught'),
}).render(
  <React.StrictMode>
    <PageErrorBoundary resetKey="root" onHome={goHome}>
      <LcuProvider>
        <ToastProvider>
          <ClientFlow />
        </ToastProvider>
      </LcuProvider>
    </PageErrorBoundary>
  </React.StrictMode>,
);
