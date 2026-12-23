import { useSyncExternalStore } from 'react';
import { COACH_API_URL, coachConfigured } from './config';
import { readEntitlements, rightTo, type AppFeature, type Entitlements, type Right } from './entitlementRules';
import { onAccessChanged } from './paywall';
import { getProfile } from './profile';
import { getAccessToken, onAuthChange } from './supabase';

const KEY = 'riftsense:entitlements';
const FRESH = 5 * 60_000;

interface Known { user: string | null; answer: Entitlements | null; admin: boolean }
/** The last answer is kept, so a server that is still waking up does not change what the player sees. */
function last(): Known {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Known | null;
    return { user: v?.user ?? null, answer: readEntitlements(v?.answer), admin: v?.admin === true };
  } catch { return { user: null, answer: null, admin: false }; }
}

let known: Known | null = null, asked = 0, running: Promise<void> | null = null, again = false;
const listeners = new Set<() => void>();
const now = (): Known => (known ??= last());
function put(k: Known) {
  known = k;
  try { localStorage.setItem(KEY, JSON.stringify(k)); } catch { /* the next start asks again */ }
  for (const l of listeners) l();
}

async function ask(): Promise<void> {
  const profile = await getProfile().catch(() => null), user = profile?.id ?? null, admin = profile?.is_admin === true;
  // Another account signed in: nothing of the last one counts for it.
  if (user !== now().user) put({ user, answer: null, admin });
  try {
    const token = user ? await getAccessToken() : null;
    const r = await fetch(`${COACH_API_URL}/api/v1/entitlements`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!r.ok) return;
    const answer = readEntitlements(await r.json());
    if (answer) { asked = Date.now(); put({ user, answer, admin }); }
  } catch { /* offline: the last answer stays */ }
}
function refresh(force = false) {
  if (!coachConfigured || (!force && Date.now() - asked < FRESH)) return;
  if (running) { again ||= force; return; }
  running = ask().finally(() => { running = null; if (again) { again = false; refresh(true); } });
}

let stop: (() => void) | null = null;
function subscribe(l: () => void) {
  listeners.add(l);
  if (!stop) { const a = onAccessChanged(() => refresh(true)), b = onAuthChange(() => refresh(true)); stop = () => { a(); b(); }; }
  refresh();
  return () => { listeners.delete(l); if (!listeners.size) { stop?.(); stop = null; } };
}

/** May the player use a feature that runs on this computer? */
export function useRight(feature: AppFeature): Right {
  const k = useSyncExternalStore(subscribe, now);
  return coachConfigured ? rightTo(feature, k.answer, k.admin) : { state: 'yes' };
}
