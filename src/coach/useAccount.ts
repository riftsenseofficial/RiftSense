import { useEffect, useState } from 'react';
import type { Tier } from './api';
import { onAccessChanged } from './paywall';
import { ProfileError, effectiveTier, getProfile } from './profile';
import { onAuthChange } from './supabase';

/**
 * v2.3.0 header mini profile: who is signed in to RiftSense and which package they have.
 * Reads the same Supabase profile the paywall uses (no new server call), refreshed when the
 * paywall window reports a change (login, purchase) or Supabase reports a new session.
 */
export type AccountState =
  | { status: 'loading' }
  | { status: 'signed_out' }
  | { status: 'unavailable' }
  | { status: 'ready'; email: string | null; tier: Tier; badge: AccountBadge; founder: number | null };

export type AccountBadge = 'Free' | 'Basic' | 'Standard' | 'Premium' | 'VIP' | 'Admin';

const TIER_BADGE: Record<Tier, AccountBadge> = { free: 'Free', basic: 'Basic', standard: 'Standard', premium: 'Premium' };

export function useAccount(): AccountState {
  const [state, setState] = useState<AccountState>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    const load = async (force: boolean) => {
      try {
        const p = await getProfile(force);
        if (!alive) return;
        const tier = effectiveTier(p);
        setState({ status: 'ready', email: p.email, tier, badge: p.is_admin ? 'Admin' : p.is_vip ? 'VIP' : TIER_BADGE[tier], founder: p.founder_number });
      } catch (e) {
        if (!alive) return;
        if (e instanceof ProfileError && e.code === 'signed_out') setState({ status: 'signed_out' });
        else setState({ status: 'unavailable' });
      }
    };
    void load(false);
    const offAccess = onAccessChanged(() => void load(true));
    const offAuth = onAuthChange(() => void load(true));
    return () => {
      alive = false;
      offAccess();
      offAuth();
    };
  }, []);

  return state;
}
