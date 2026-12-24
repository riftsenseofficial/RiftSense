// npm run e2e:build: a debug build of the app with its own data folder. It talks only to the test server and the
// fake Supabase on this PC, and its window can be driven by the tests. Never give this build to anybody.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = [
  // wry's own defaults, which are lost when arguments are given
  '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection', '--autoplay-policy=no-user-gesture-required',
  '--remote-debugging-port=9333', '--ignore-certificate-errors',
  '--host-resolver-rules="MAP *.supabase.co 127.0.0.1:8443, MAP riftsense-api.onrender.com ~NOTFOUND"',
].join(' ');
const base = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const conf = {
  identifier: 'com.dukz.gamingcompanion.e2e', productName: 'RiftSense E2E',
  app: { windows: [{ ...base.app.windows[0], title: 'RiftSense E2E', additionalBrowserArgs: args }] },
  bundle: { createUpdaterArtifacts: false },
  // Never the real updates: their installer replaces the RiftSense that is installed on this PC.
  plugins: { updater: { endpoints: ['http://127.0.0.1:8011/updates/latest.json'], dangerousInsecureTransportProtocol: true } },
};
const dir = join(tmpdir(), 'riftsense-e2e-build');
mkdirSync(dir, { recursive: true });
const file = join(dir, 'e2e.conf.json');
writeFileSync(file, JSON.stringify(conf));
const release = process.argv.includes('--release'); // for measurements (scripts/e2e/measure.ts)
const r = spawnSync(`npx tauri build ${release ? '' : '--debug '}--no-bundle --config "${file}"`, {
  stdio: 'inherit', shell: true,
  env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:8010', VITE_WEBVIEW_ARGS: args },
});
process.exit(r.status ?? 1);
