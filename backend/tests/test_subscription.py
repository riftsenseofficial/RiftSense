from datetime import UTC, datetime, timedelta

import pytest

from app.models import SubscriptionTier
from app.subscription import is_subscription_active

NOW = datetime(2026, 11, 27, 12, 0, tzinfo=UTC)


@pytest.mark.parametrize("tier", ["basic", "standard", "premium"])
def test_paid_tier_with_future_expiry_is_active(tier):
    assert is_subscription_active(tier, NOW + timedelta(days=1), now=NOW)


@pytest.mark.parametrize("tier", ["basic", "standard", "premium"])
def test_paid_tier_expired_or_missing_expiry_is_inactive(tier):
    assert not is_subscription_active(tier, NOW - timedelta(seconds=1), now=NOW)
    assert not is_subscription_active(tier, NOW, now=NOW)
    assert not is_subscription_active(tier, None, now=NOW)


def test_free_is_never_active():
    assert not is_subscription_active(SubscriptionTier.free, NOW + timedelta(days=365), now=NOW)


def test_naive_datetime_treated_as_utc():
    assert is_subscription_active("basic", (NOW + timedelta(hours=1)).replace(tzinfo=None), now=NOW)
