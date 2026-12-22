"""Paddle Billing -> users.subscription_tier / subscription_expires_at.

Setup in Paddle (Developer tools -> Notifications): a destination with URL
`/api/v1/webhooks/paddle` and the `subscription.*` events. Its secret key goes
in PADDLE_WEBHOOK_SECRET. Each price (Basic, Standard, Premium) is mapped to a
tier in PADDLE_PRICE_TIERS.

Checkout is created on the server (POST /api/v1/billing/checkout), which puts
the Supabase user id into `custom_data.user_id`, so the first subscription
event can be linked to the account. Later events are matched by the Paddle
subscription id as well.
"""

import hashlib
import hmac
import logging
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models import PAID_TIERS, TIER_RANK, SubscriptionTier, User
from app.subscription import is_subscription_active

log = logging.getLogger(__name__)

ACCESS_STATUSES = {"active", "trialing", "past_due"}
NO_ACCESS_STATUSES = {"canceled", "paused"}  # Paddle sets canceled when the cancellation takes effect
SIGNATURE_TOLERANCE = 300  # seconds


def verify_signature(secret: str, body: bytes, header: str | None, *, now: float | None = None) -> bool:
    """Paddle-Signature: `ts=<unix>;h1=<hex>` (h1 may repeat while a secret is being rotated).
    The signed payload is `<ts>:<raw body>`, HMAC-SHA256 with the destination's secret key."""
    if not secret or not header:
        return False
    ts, sigs = None, []
    for part in header.split(";"):
        key, _, value = part.strip().partition("=")
        if key == "ts":
            ts = value
        elif key == "h1":
            sigs.append(value)
    if not ts or not ts.isdigit() or not sigs:
        return False
    if abs((now or time.time()) - int(ts)) > SIGNATURE_TOLERANCE:
        return False  # replayed or very late
    expected = hmac.new(secret.encode(), ts.encode() + b":" + body, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, s) for s in sigs)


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


def tier_for_items(items: list[dict], price_tiers: dict[str, SubscriptionTier]) -> SubscriptionTier | None:
    """Highest tier among the subscription's active items."""
    tiers = [
        price_tiers[pid]
        for it in items or []
        if it.get("status", "active") in ("active", "trialing")
        and (pid := str((it.get("price") or {}).get("id"))) in price_tiers
    ]
    order = [SubscriptionTier.basic, SubscriptionTier.standard, SubscriptionTier.premium]
    return max(tiers, key=order.index) if tiers else None


def resolve_access(sub: dict, tier: SubscriptionTier, settings: Settings, now: datetime,
                   paid_until: datetime | None = None):
    """(tier, expiry) for a subscription event, None for a status we don't handle.
    `paid_until`: the expiry already stored for this same subscription."""
    status = sub.get("status")
    if status in NO_ACCESS_STATUSES:
        return SubscriptionTier.free, None
    if status not in ACCESS_STATUSES:
        return None
    period = sub.get("current_billing_period") or {}
    exp = _dt(period.get("ends_at")) or _dt(sub.get("next_billed_at"))
    if status == "past_due":
        # Paddle retries the payment for a while; keep access for a short grace period, counted from
        # the renewal that failed. The billing period may already be the new, unpaid one, so its end
        # must not be used (that gave a whole unpaid month). Time already paid for is never cut.
        start, end = _dt(period.get("starts_at")), _dt(period.get("ends_at"))
        failed_at = end if end and end <= now else start or now
        exp = failed_at + timedelta(days=settings.past_due_grace_days)
        if paid_until and paid_until > exp:
            exp = paid_until
        # The tier stays (with a past expiry = no access) because the subscription still exists.
        return tier, exp
    if exp is None or exp <= now:
        return SubscriptionTier.free, None
    return tier, exp


async def apply_event(session: AsyncSession, payload: dict, settings: Settings) -> BillingResult:
    if not str(payload.get("event_type", "")).startswith("subscription."):
        return BillingResult("ignored", "not_a_subscription_event")
    sub = payload.get("data") or {}
    sub_id = str(sub.get("id") or "")
    if not sub_id:
        return BillingResult("ignored", "no_subscription_id")

    user: User | None = None
    raw_uid = (sub.get("custom_data") or {}).get("user_id")
    if raw_uid:
        try:
            user = await session.get(User, uuid.UUID(str(raw_uid)), with_for_update=True)
        except ValueError:
            user = None
    if user is None:
        user = (
            await session.execute(select(User).where(User.paddle_subscription_id == sub_id).with_for_update())
        ).scalar_one_or_none()
    if user is None:
        log.warning("paddle: no user for subscription %s", sub_id)
        return BillingResult("ignored", "unknown_user")
    if user.paddle_subscription_id and user.paddle_subscription_id != sub_id and sub.get("status") in NO_ACCESS_STATUSES:
        # An old subscription ending must not cancel the one the user has now.
        return BillingResult("ignored", "other_subscription", user.user_id)

    tier = tier_for_items(sub.get("items") or [], settings.paddle_price_tiers)
    same_sub = user.paddle_subscription_id == sub_id
    if (user.paddle_subscription_id and not same_sub and tier is not None
            and TIER_RANK[tier] < TIER_RANK[user.subscription_tier]
            and is_subscription_active(user.subscription_tier, user.subscription_expires_at)):
        # The old, cheaper subscription renewing must not downgrade the package bought after it.
        log.warning("paddle: user %s has a second subscription %s", user.user_id, sub_id)
        return BillingResult("ignored", "other_subscription", user.user_id)

    event_time = _dt(sub.get("updated_at")) or _dt(payload.get("occurred_at")) or datetime.now(UTC)
    if user.billing_updated_at and event_time < user.billing_updated_at:
        return BillingResult("ignored", "stale_event", user.user_id)

    if tier is None and sub.get("status") not in NO_ACCESS_STATUSES:
        log.error("paddle: no item of subscription %s is mapped to a tier", sub_id)
        return BillingResult("ignored", "unknown_price", user.user_id)

    access = resolve_access(sub, tier or SubscriptionTier.free, settings, datetime.now(UTC),
                            user.subscription_expires_at if same_sub else None)
    if access is None:
        return BillingResult("ignored", f"unhandled_status:{sub.get('status')}", user.user_id)
    new_tier, expires = access

    user.subscription_tier = new_tier
    user.subscription_expires_at = expires
    user.paddle_subscription_id = sub_id
    user.paddle_customer_id = str(sub["customer_id"]) if sub.get("customer_id") else user.paddle_customer_id
    user.billing_updated_at = event_time
    await session.commit()
    return BillingResult("updated", None, user.user_id, new_tier, expires)


# ---- Supabase profiles mirror ------------------------------------------------

class ProfileSyncError(Exception):
    pass


def supabase_sync_configured(settings: Settings) -> bool:
    return bool(settings.supabase_url and settings.supabase_service_role_key)


async def sync_profile_package(
    http: httpx.AsyncClient, settings: Settings, user_id: uuid.UUID,
    tier: SubscriptionTier, expires_at: datetime | None,
) -> None:
    """Writes the package the server decided into Supabase `public.profiles`, which the desktop app
    reads after login. Without this the app showed Free to a player who had paid (billing
    split-brain: the webhook wrote only Postgres).

    Upsert on `id` with the service role key (only the service role may change these columns,
    see supabase/migrations/20261128_profiles.sql); only the two package columns are touched.
    Raises ProfileSyncError on any failure so the caller can let Paddle retry.
    """
    if not supabase_sync_configured(settings):
        raise ProfileSyncError("supabase_not_configured")
    key = settings.supabase_service_role_key
    try:
        r = await http.post(
            f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
            params={"on_conflict": "id"},
            headers={
                "apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates,return=minimal",
            },
            json={
                "id": str(user_id),
                "subscription_tier": SubscriptionTier(tier).value,
                "subscription_expires_at": expires_at.isoformat() if expires_at else None,
            },
            timeout=settings.user_flags_timeout,
        )
    except httpx.HTTPError as exc:
        raise ProfileSyncError(f"supabase_unreachable:{type(exc).__name__}") from exc
    if r.status_code not in (200, 201, 204):
        raise ProfileSyncError(f"supabase_http_{r.status_code}")


# ---- checkout ---------------------------------------------------------------

class PaddleError(Exception):
    pass


def paddle_api_base(settings: Settings) -> str:
    return "https://sandbox-api.paddle.com" if settings.paddle_environment == "sandbox" else "https://api.paddle.com"


def price_for_tier(settings: Settings, tier: SubscriptionTier) -> str | None:
    return next((pid for pid, t in settings.paddle_price_tiers.items() if t == tier), None)


async def create_checkout(http: httpx.AsyncClient, settings: Settings, user: User, tier: SubscriptionTier) -> str:
    """Creates a Paddle transaction for the tier and returns its hosted checkout URL.
    Needs a default payment link set in Paddle (Checkout -> Checkout settings)."""
    if tier not in PAID_TIERS:
        raise ValueError("not_a_paid_tier")
    price = price_for_tier(settings, tier)
    if not settings.paddle_api_key or price is None:
        raise PaddleError("paddle_not_configured")
    body: dict = {"items": [{"price_id": price, "quantity": 1}], "custom_data": {"user_id": str(user.user_id)}}
    if user.paddle_customer_id:
        body["customer_id"] = user.paddle_customer_id
    if settings.paddle_checkout_url:
        body["checkout"] = {"url": settings.paddle_checkout_url}
    try:
        r = await http.post(
            f"{paddle_api_base(settings)}/transactions",
            headers={"Authorization": f"Bearer {settings.paddle_api_key}"},
            json=body,
        )
    except httpx.HTTPError as exc:
        raise PaddleError("paddle_unreachable") from exc
    if r.status_code not in (200, 201):
        log.error("paddle: create transaction failed with HTTP %s", r.status_code)
        raise PaddleError("paddle_error")
    url = ((r.json().get("data") or {}).get("checkout") or {}).get("url")
    if not url:
        raise PaddleError("paddle_no_checkout_url")
    return url
