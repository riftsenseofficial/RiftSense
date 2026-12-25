import { emit, listen } from '@tauri-apps/api/event';
import { LogicalPosition, LogicalSize } from '@tauri-apps/api/dpi';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '../lib/tauri';
import { CoachApiError, getMe, type Tier } from './api';
import { coachConfigured } from './config';
import { clearProfileCache } from './profile';
import { getAccessToken } from './supabase';

/** The paywall is its own small window (label "paywall"), opened on demand from the main window. */
export const PAYWALL_LABEL = 'paywall';
const ACCESS_EVENT = 'coach:access-changed';
/** Fallback size; normally the window is ~92% of the main window (see paywallGeometry). */
const SIZE = { width: 1320, height: 860, minWidth: 960, minHeight: 700, maxWidth: 1320 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** ~92% of the main window's width (960-1320 logical px), 90% of its height (min 700), centered over it. */
async function paywallGeometry(): Promise<{ width: number; height: number; x: number; y: number } | null> {
  try {
    const main = getCurrentWindow();
    const sf = await main.scaleFactor();
    const inner = (await main.innerSize()).toLogical(sf);
    const outer = (await main.outerSize()).toLogical(sf);
    const pos = (await main.outerPosition()).toLogical(sf);
    const width = Math.round(clamp(inner.width * 0.92, SIZE.minWidth, SIZE.maxWidth));
    const height = Math.round(Math.max(SIZE.minHeight, inner.height * 0.9));
    return { width, height, x: Math.round(pos.x + (outer.width - width) / 2), y: Math.round(pos.y + (outer.height - height) / 2) };
  } catch (e) {
    console.error('[paywall] could not read the main window size', e);
    return null;
  }
}

export async function openPaywall(reason?: string): Promise<void> {
  const url = `paywall.html${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`;
  if (!isTauri()) {
    window.open(`/${url}`, PAYWALL_LABEL, `width=${SIZE.width},height=${SIZE.height}`);
    return;
  }
  try {
    const geo = await paywallGeometry();
    const existing = await WebviewWindow.getByLabel(PAYWALL_LABEL);
    if (existing) {
      await existing.show().catch((e) => console.error('[paywall] show failed', e));
      await existing.unminimize().catch(() => {});
      await existing.setSize(new LogicalSize(geo?.width ?? SIZE.width, geo?.height ?? SIZE.height)).catch((e) => console.error('[paywall] setSize failed', e));
      // Over the main window when allowed (core:window:allow-set-position), else centered on the screen.
      await existing.center().catch(() => {});
      if (geo) await existing.setPosition(new LogicalPosition(geo.x, geo.y)).catch(() => {});
      await existing.setFocus().catch((e) => console.error('[paywall] setFocus failed', e));
      return;
    }
    const win = new WebviewWindow(PAYWALL_LABEL, {
      url,
      title: 'RiftSense Premium',
      width: geo?.width ?? SIZE.width,
      height: geo?.height ?? SIZE.height,
      minWidth: SIZE.minWidth,
      minHeight: SIZE.minHeight,
      ...(geo ? { x: geo.x, y: geo.y } : { center: true }),
      resizable: true,
      decorations: false,
      transparent: false,
      // Must equal the main window's arguments; only the end-to-end test build sets any (scripts/e2e/build.mjs).
      ...(WEBVIEW_ARGS ? { additionalBrowserArgs: WEBVIEW_ARGS } : {}),
    });
    // Creation errors (missing permission, bad URL, ...) arrive as an event, not as an exception.
    void win.once('tauri://error', (e) => console.error('[paywall] window could not be created', e.payload));
    void win.once('tauri://created', () => void win.setFocus().catch(() => {}));
  } catch (e) {
    console.error('[paywall] open failed', e);
  }
}

const WEBVIEW_ARGS = import.meta.env.VITE_WEBVIEW_ARGS as string | undefined;

/**
 * Gate for a coach control: no login, no active package, or a package below `minTier` -> open the Paywall window;
 * otherwise run the control's normal action. Coach not configured, or backend unreachable
 * -> the normal action, so the app behaves as before.
 */
const TIER_RANK: Record<Tier, number> = { free: 0, basic: 1, standard: 2, premium: 3 };

export async function requireCoachAccess(allowed: () => void, reason = 'coach', minTier: Exclude<Tier, 'free'> = 'basic'): Promise<void> {
  if (!coachConfigured) return allowed();
  if (!(await getAccessToken())) return openPaywall(reason);
  try {
    const me = await getMe();
    if (me.has_active_subscription && TIER_RANK[me.subscription_tier] >= TIER_RANK[minTier]) return allowed();
    return openPaywall(reason);
  } catch (e) {
    if (e instanceof CoachApiError && e.status === 0) return allowed(); // backend down: don't block the UI
    return openPaywall(reason); // 401 / 404 user_not_registered / ...
  }
}

// Plain browser (npm run dev): windows of the same origin talk over a BroadcastChannel.
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(ACCESS_EVENT) : null;

/** Login, logout or purchase happened: every window refreshes its coach state. */
export function emitAccessChanged(): void {
  if (isTauri()) void emit(ACCESS_EVENT).catch(() => {});
  channel?.postMessage(1);
}

// Every window drops its cached profile (package / is_admin) on login, logout or purchase.
if (typeof window !== 'undefined') queueMicrotask(() => onAccessChanged(clearProfileCache));

export function onAccessChanged(cb: () => void): () => void {
  const onMsg = () => cb();
  channel?.addEventListener('message', onMsg);
  let un: (() => void) | null = null;
  let done = false;
  if (isTauri()) {
    void listen(ACCESS_EVENT, () => cb()).then((u) => { if (done) u(); else un = u; }).catch(() => {});
  }
  return () => {
    done = true;
    channel?.removeEventListener('message', onMsg);
    un?.();
  };
}
