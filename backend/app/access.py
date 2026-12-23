"""Which package a signed-in player has right now: the paid one, or Premium through a flag."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Literal

from app.accounts import ensure_user_row
from app.cache import SubscriptionStatus, get_subscription
from app.founder import has_founder_pro
from app.models import SubscriptionTier
from app.subscription import is_subscription_active
from app.user_flags import has_vip_or_tester


@dataclass(frozen=True)
class Access:
    tier: SubscriptionTier  # what the player may use now; free when a package has ended
    stored: SubscriptionTier  # what was bought last
    source: Literal["subscription", "flag", "founder", "none"]

    @property
    def expired(self) -> bool:
        return self.source == "none" and self.stored != SubscriptionTier.free


NOBODY = Access(SubscriptionTier.free, SubscriptionTier.free, "none")


async def access_of(user_id: uuid.UUID, state) -> Access:
    s = state.settings
    status = await get_subscription(user_id, state.redis, state.sessionmaker, s.subscription_cache_ttl)
    if status is None:
        await ensure_user_row(state.sessionmaker, user_id, s.riot_platform)
        status = SubscriptionStatus(SubscriptionTier.free, None)
    # The end is checked on every request, so a cached status never extends a subscription.
    active = is_subscription_active(status.tier, status.expires_at)
    if active and status.tier == SubscriptionTier.premium:
        return Access(status.tier, status.tier, "subscription")
    # VIP / Tester (set by the site admin) = every Premium feature. Both lookups refuse when in doubt.
    if await has_vip_or_tester(user_id, s, state.redis, state.http):
        return Access(SubscriptionTier.premium, status.tier, "flag")
    if await has_founder_pro(user_id, s, state.redis, state.http):
        return Access(SubscriptionTier.premium, status.tier, "founder")
    if active:
        return Access(status.tier, status.tier, "subscription")
    return Access(SubscriptionTier.free, status.tier, "none")
