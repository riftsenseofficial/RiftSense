"""LemonSqueezy subscription webhooks -> users.subscription_tier / subscription_expires_at.

Setup in LemonSqueezy: Settings -> Webhooks -> URL `/api/v1/webhooks/lemonsqueezy`,
a signing secret (LEMONSQUEEZY_SIGNING_SECRET) and the subscription_* events.
The client must open checkout with `checkout[custom][user_id]=<Supabase user id>`,
so the first event can be linked to the account. Later events are matched by
the LemonSqueezy subscription id as well.
"""

import hashlib
import hmac
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models import SubscriptionTier, User

log = logging.getLogger(__name__)

ACCESS_STATUSES = {"active", "on_trial", "past_due", "cancelled"}  # cancelled = paid until ends_at
NO_ACCESS_STATUSES = {"expired", "unpaid", "paused"}


def verify_signature(secret: str, body: bytes, signature: str | None) -> bool:
    if not secret or not signature:
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


def _dt(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


@dataclass
class BillingResult:
    status: str  # "updated" | "ignored"
    reason: str | None = None
    user_id: uuid.UUID | None = None
    tier: SubscriptionTier | None = None
    expires_at: datetime | None = None


def resolve_access(attrs: dict, tier: SubscriptionTier, settings: Settings, now: datetime):
    status = attrs.get("status")
    if status in NO_ACCESS_STATUSES:
        return SubscriptionTier.free, None
    if status not in ACCESS_STATUSES:
        return None
    if status == "on_trial":
        exp = _dt(attrs.get("trial_ends_at")) or _dt(attrs.get("renews_at"))
    elif status == "cancelled":
        exp = _dt(attrs.get("ends_at"))
    else:
        exp = _dt(attrs.get("renews_at"))
    if status == "past_due":
        # LemonSqueezy retries the card for a while; keep access for a short grace period.
        exp = max(exp or now, now) + timedelta(days=settings.past_due_grace_days)
    if exp is None or exp <= now:
        return SubscriptionTier.free, None
    return tier, exp


async def apply_event(session: AsyncSession, payload: dict, settings: Settings) -> BillingResult:
    meta = payload.get("meta") or {}
    data = payload.get("data") or {}
    if data.get("type") != "subscriptions":
        return BillingResult("ignored", "not_a_subscription_event")
    attrs = data.get("attributes") or {}
    sub_id = str(data.get("id"))

    user: User | None = None
    raw_uid = (meta.get("custom_data") or {}).get("user_id")
    if raw_uid:
        try:
            user = await session.get(User, uuid.UUID(str(raw_uid)), with_for_update=True)
        except ValueError:
            user = None
    if user is None:
        user = (
            await session.execute(select(User).where(User.ls_subscription_id == sub_id).with_for_update())
        ).scalar_one_or_none()
    if user is None:
        log.warning("lemonsqueezy: no user for subscription %s", sub_id)
        return BillingResult("ignored", "unknown_user")

    event_time = _dt(attrs.get("updated_at")) or datetime.now(UTC)
    if user.billing_updated_at and event_time < user.billing_updated_at:
        return BillingResult("ignored", "stale_event", user.user_id)

    tier = settings.lemonsqueezy_variant_tiers.get(str(attrs.get("variant_id")))
    if tier is None and attrs.get("status") not in NO_ACCESS_STATUSES:
        log.error("lemonsqueezy: variant %s is not mapped to a tier", attrs.get("variant_id"))
        return BillingResult("ignored", "unknown_variant", user.user_id)

    access = resolve_access(attrs, tier or SubscriptionTier.free, settings, datetime.now(UTC))
    if access is None:
        return BillingResult("ignored", f"unhandled_status:{attrs.get('status')}", user.user_id)
    new_tier, expires = access

    user.subscription_tier = new_tier
    user.subscription_expires_at = expires
    user.ls_subscription_id = sub_id
    user.ls_customer_id = str(attrs.get("customer_id")) if attrs.get("customer_id") is not None else None
    user.billing_updated_at = event_time
    await session.commit()
    return BillingResult("updated", None, user.user_id, new_tier, expires)
