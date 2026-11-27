import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './index.css';
import App from './App';
import PageErrorBoundary from './components/PageErrorBoundary';
import { LcuProvider } from './context/LcuContext';
import { ToastProvider } from './context/ToastContext';

/** Last crash, kept so it can be read after a restart (localStorage 'riftsense:last-crash'). */
function rememberCrash(error: unknown, where: string) {
  try {
    const e = error instanceof Error ? error : new Error(String(error));
    localStorage.setItem('riftsense:last-crash', JSON.stringify({ at: new Date().toISOString(), where, message: e.message, stack: e.stack?.slice(0, 4000) }));
  } catch {
    /* ignore */
  }
}
window.addEventListener('error', (e) => rememberCrash(e.error ?? e.message, 'window.onerror'));
window.addEventListener('unhandledrejection', (e) => rememberCrash(e.reason, 'unhandledrejection'));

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
          <App />
        </ToastProvider>
      </LcuProvider>
    </PageErrorBoundary>
  </React.StrictMode>,
);
