"""Per-feature tier checks, on top of the paywall (which already guarantees a paid, active package)."""

from fastapi import HTTPException, Request, status

from app.models import TIER_RANK, SubscriptionTier


def has_tier(current: SubscriptionTier, required: SubscriptionTier) -> bool:
    return TIER_RANK[SubscriptionTier(current)] >= TIER_RANK[required]


def require_tier(required: SubscriptionTier):
    def dep(request: Request) -> SubscriptionTier:
        current = request.state.subscription_tier
        if not has_tier(current, required):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                {"detail": "upgrade_required", "required": required.value, "tier": SubscriptionTier(current).value},
            )
        return current

    return dep
