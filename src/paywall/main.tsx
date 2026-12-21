import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/montserrat';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '../index.css';
import './paywall.css';
import CrashGuard from '../components/CrashGuard';
import { startI18n } from '../i18n';
import { installGlobalErrorLogging, logError } from '../lib/crashLog';
import PaywallApp from './PaywallApp';

installGlobalErrorLogging();
// SR / EN: translates the rendered interface in place (switch in the title bar).
startI18n();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement, {
  onUncaughtError: (error) => logError('react-uncaught:paywall', error),
}).render(
  <React.StrictMode>
    <CrashGuard name="paywall" retryMs={1500}>
      <PaywallApp />
    </CrashGuard>
  </React.StrictMode>,
);
