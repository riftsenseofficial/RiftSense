"""Comparing packages. What a package includes is in app/entitlements.py."""

from app.models import TIER_RANK, SubscriptionTier


def has_tier(current: SubscriptionTier, required: SubscriptionTier) -> bool:
    return TIER_RANK[SubscriptionTier(current)] >= TIER_RANK[required]
