from datetime import UTC, datetime

from app.models import PAID_TIERS, SubscriptionTier


def is_subscription_active(
    tier: SubscriptionTier | str, expires_at: datetime | None, now: datetime | None = None
) -> bool:
    """Paid tier AND an expiry date in the future. Free is never active."""
    tier = SubscriptionTier(tier)
    if tier not in PAID_TIERS or expires_at is None:
        return False
    now = now or datetime.now(UTC)
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    return expires_at > now
