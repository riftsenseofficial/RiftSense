import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '../index.css';
import './paywall.css';
import CrashGuard from '../components/CrashGuard';
import { installGlobalErrorLogging, logError } from '../lib/crashLog';
import PaywallApp from './PaywallApp';

installGlobalErrorLogging();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement, {
  onUncaughtError: (error) => logError('react-uncaught:paywall', error),
}).render(
  <React.StrictMode>
    <CrashGuard name="paywall" retryMs={1500}>
      <PaywallApp />
    </CrashGuard>
  </React.StrictMode>,
);
