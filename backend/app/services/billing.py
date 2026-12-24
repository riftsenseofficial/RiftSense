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
from redis.asyncio import Redis
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models import PAID_TIERS, TIER_RANK, BillingSubscription, SubscriptionTier, User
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


LIVE_STATUSES = {"active", "trialing", "past_due", "paused"}  # Paddle charges it, or will again


def _aware(d: datetime | None) -> datetime:
    return d or datetime.min.replace(tzinfo=UTC)


def _user_expiry(row: BillingSubscription, now: datetime) -> datetime | None:
    """The end of access. A refunded period ends at once; the package name stays, because the
    subscription still exists in Paddle and renews until it is cancelled there."""
    if row.access_until and row.refunded_until and row.access_until <= row.refunded_until:
        return min(row.access_until, now)
    return row.access_until


def _use(user: User, row: BillingSubscription, now: datetime) -> None:
    user.subscription_tier = row.tier
    user.subscription_expires_at = _user_expiry(row, now)
    user.paddle_subscription_id = row.subscription_id


async def _rows(session: AsyncSession, user: User) -> dict[str, BillingSubscription]:
    found = await session.scalars(select(BillingSubscription).where(BillingSubscription.user_id == user.user_id))
    rows = {r.subscription_id: r for r in found}
    old = user.paddle_subscription_id
    if old and old not in rows and user.subscription_tier != SubscriptionTier.free:
        # Bought before this table existed: known only from the player's own row.
        rows[old] = BillingSubscription(
            subscription_id=old, user_id=user.user_id, status="active", tier=user.subscription_tier,
            access_until=user.subscription_expires_at, ends=False, surplus=False, event_at=_aware(user.billing_updated_at))
        session.add(rows[old])
    return rows


async def apply_event(session: AsyncSession, payload: dict, settings: Settings) -> BillingResult:
    if not str(payload.get("event_type", "")).startswith("subscription."):
        return BillingResult("ignored", "not_a_subscription_event")
    sub = payload.get("data") or {}
    sub_id = str(sub.get("id") or "")
    if not sub_id:
        return BillingResult("ignored", "no_subscription_id")

    user = await _user_of(session, sub_id, (sub.get("custom_data") or {}).get("user_id"))
    if user is None:
        log.warning("paddle: no user for subscription %s", sub_id)
        return BillingResult("ignored", "unknown_user")

    status = str(sub.get("status"))
    now = datetime.now(UTC)
    rows = await _rows(session, user)
    row = rows.get(sub_id)
    event_time = _dt(sub.get("updated_at")) or _dt(payload.get("occurred_at")) or now
    if row and event_time < row.event_at:
        return BillingResult("ignored", "stale_event", user.user_id)
    tier = tier_for_items(sub.get("items") or [], settings.paddle_price_tiers)
    if tier is None and status not in NO_ACCESS_STATUSES:
        log.error("paddle: no item of subscription %s is mapped to a tier", sub_id)
        return BillingResult("ignored", "unknown_price", user.user_id)
    access = resolve_access(sub, tier or SubscriptionTier.free, settings, now, row.access_until if row else None)
    if access is None:
        return BillingResult("ignored", f"unhandled_status:{status}", user.user_id)
    new_tier, expires = access

    if row is None:
        row = BillingSubscription(subscription_id=sub_id, user_id=user.user_id, surplus=False)
        session.add(row)
    rows[sub_id] = row
    row.status, row.tier, row.access_until, row.event_at = status, new_tier, expires, event_time
    row.ends = (sub.get("scheduled_change") or {}).get("action") == "cancel"
    if status == "canceled" or row.ends:
        row.surplus = False

    current = rows.get(user.paddle_subscription_id or "")
    if current is not None and current is not row and is_subscription_active(current.tier, _user_expiry(current, now), now):
        # The player has another subscription that still gives access. The new one takes over only when it is
        # better; an old, cheaper or ending one must neither downgrade nor cancel the package.
        better = TIER_RANK[new_tier] > TIER_RANK[current.tier] or (
            new_tier == current.tier and not row.ends and not row.surplus and current.ends)
        if not better:
            if status in LIVE_STATUSES and not row.ends:
                row.surplus = True
                log.warning("paddle: user %s has a second subscription %s", user.user_id, sub_id)
            await session.commit()
            return BillingResult("ignored", "other_subscription", user.user_id)

    use = row
    if new_tier == SubscriptionTier.free:
        # This one is over. Another one may still be paid for (the cheaper one that was stopped at its period end).
        left = [r for r in rows.values() if is_subscription_active(r.tier, _user_expiry(r, now), now)]
        use = max(left, key=lambda r: (TIER_RANK[r.tier], _aware(r.access_until)), default=row)
    use.surplus = False
    for other in rows.values():
        if other is not use and other.status in LIVE_STATUSES and not other.ends:
            other.surplus = True
            log.warning("paddle: user %s has a second subscription %s", user.user_id, other.subscription_id)

    _use(user, use, now)
    user.paddle_customer_id = str(sub["customer_id"]) if sub.get("customer_id") else user.paddle_customer_id
    user.billing_updated_at = event_time
    await session.commit()
    return BillingResult("updated", None, user.user_id, user.subscription_tier, user.subscription_expires_at)


async def _user_of(session: AsyncSession, sub_id: str, raw_uid=None) -> User | None:
    if raw_uid:
        try:
            user = await session.get(User, uuid.UUID(str(raw_uid)), with_for_update=True)
        except ValueError:
            user = None
        if user is not None:
            return user
    known = select(BillingSubscription.user_id).where(BillingSubscription.subscription_id == sub_id)
    return (
        await session.execute(select(User).where(or_(User.paddle_subscription_id == sub_id, User.user_id.in_(known))).with_for_update())
    ).scalars().first()


REFUND_ACTIONS = {"refund", "chargeback", "chargeback_reverse"}


async def apply_adjustment(session: AsyncSession, http: httpx.AsyncClient, payload: dict, settings: Settings) -> BillingResult:
    """A full refund or a chargeback of the period that runs now ends the access. It does not cancel the
    subscription: Paddle keeps renewing it until somebody cancels it, and a paid renewal opens access again.

    Raises PaddleError when the refunded transaction cannot be read, so Paddle sends the event again."""
    adj = payload.get("data") or {}
    action, sub_id = adj.get("action"), str(adj.get("subscription_id") or "")
    if action not in REFUND_ACTIONS or adj.get("status") not in ("approved", None) or not sub_id:
        return BillingResult("ignored", "not_a_refund")
    if action == "refund" and adj.get("type") != "full":
        return BillingResult("ignored", "partial_refund")
    txn = await paddle_call(http, settings, "GET", f"/transactions/{adj.get('transaction_id')}")
    if txn.get("origin") == "subscription_update":
        return BillingResult("ignored", "refund_of_a_change")  # only the difference of an upgrade was given back

    user = await _user_of(session, sub_id)
    if user is None:
        return BillingResult("ignored", "unknown_user")
    now = datetime.now(UTC)
    row = (await _rows(session, user)).get(sub_id)
    if row is None:
        return BillingResult("ignored", "unknown_subscription", user.user_id)
    until = _dt((txn.get("billing_period") or {}).get("ends_at")) or row.access_until
    if action == "chargeback_reverse":
        row.refunded_until = None
    elif until and until > _aware(row.refunded_until):
        row.refunded_until = until
    if user.paddle_subscription_id != sub_id:
        await session.commit()
        return BillingResult("ignored", "other_subscription", user.user_id)
    _use(user, row, now)
    await session.commit()
    return BillingResult("updated", None, user.user_id, user.subscription_tier, user.subscription_expires_at)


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


async def paddle_call(http: httpx.AsyncClient, settings: Settings, method: str, path: str, body: dict | None = None) -> dict:
    """`data` of Paddle's answer. PaddleError: paddle_not_configured | paddle_unreachable | paddle_error."""
    if not settings.paddle_api_key:
        raise PaddleError("paddle_not_configured")
    try:
        r = await http.request(method, paddle_api_base(settings) + path, json=body,
                               headers={"Authorization": f"Bearer {settings.paddle_api_key}"})
    except httpx.HTTPError as exc:
        raise PaddleError("paddle_unreachable") from exc
    if r.status_code not in (200, 201):
        try:
            code = str(r.json()["error"]["code"])
        except (ValueError, KeyError, TypeError):
            code = "?"
        log.error("paddle: %s %s failed with HTTP %s (%s)", method, path.split("/")[1], r.status_code, code)
        raise PaddleError("paddle_error")
    try:
        return r.json().get("data") or {}
    except ValueError as exc:
        raise PaddleError("paddle_error") from exc


def _open_checkout_key(user_id: uuid.UUID) -> str:
    return f"billing:checkout:{user_id}"


OPEN_CHECKOUT_TTL = 2 * 3600


async def create_checkout(http: httpx.AsyncClient, settings: Settings, user: User, tier: SubscriptionTier,
                          redis: Redis | None = None) -> str:
    """Creates a Paddle transaction for the tier and returns its hosted checkout URL.
    Needs a default payment link set in Paddle (Checkout -> Checkout settings).

    An unpaid checkout the player opened before is used again (with the package chosen now), so two open
    browser tabs cannot become two subscriptions. A paid one whose webhook is still on its way: payment_processing."""
    if tier not in PAID_TIERS:
        raise ValueError("not_a_paid_tier")
    price = price_for_tier(settings, tier)
    if not settings.paddle_api_key or price is None:
        raise PaddleError("paddle_not_configured")
    items = [{"price_id": price, "quantity": 1}]
    key, data = _open_checkout_key(user.user_id), None
    try:
        open_id = await redis.get(key) if redis is not None else None
    except Exception:  # noqa: BLE001  without Redis a second subscription is still noticed by the webhook
        redis, open_id = None, None
    if open_id:
        try:
            before = await paddle_call(http, settings, "GET", f"/transactions/{open_id}")
            if before.get("status") in ("paid", "completed"):
                raise PaddleError("payment_processing")
            if before.get("status") in ("draft", "ready"):
                data = await paddle_call(http, settings, "PATCH", f"/transactions/{open_id}", {"items": items})
        except PaddleError as exc:
            if str(exc) == "payment_processing":
                raise
    if data is None:
        body: dict = {"items": items, "custom_data": {"user_id": str(user.user_id)}}
        if user.paddle_customer_id:
            body["customer_id"] = user.paddle_customer_id
        if settings.paddle_checkout_url:
            body["checkout"] = {"url": settings.paddle_checkout_url}
        data = await paddle_call(http, settings, "POST", "/transactions", body)
    url = (data.get("checkout") or {}).get("url")
    if not url:
        raise PaddleError("paddle_no_checkout_url")
    if redis is not None and data.get("id"):
        try:
            await redis.set(key, str(data["id"]), ex=OPEN_CHECKOUT_TTL)
        except Exception as exc:  # noqa: BLE001
            log.warning("paddle: open checkout not remembered (%s)", type(exc).__name__)
    return url


async def forget_checkout(redis: Redis, user_id: uuid.UUID) -> None:
    try:
        await redis.delete(_open_checkout_key(user_id))
    except Exception as exc:  # noqa: BLE001
        log.warning("paddle: open checkout not forgotten (%s)", type(exc).__name__)


# ---- changing the package of a running subscription --------------------------

class ChangeRefused(Exception):
    """Why the package cannot be changed now: already_subscribed | cancel_scheduled | payment_due |
    renewal_in_progress | no_subscription."""


async def live_subscription(session: AsyncSession, user: User) -> str | None:
    """The subscription Paddle still runs for the player. A paused one gives no access and is not counted:
    if the player buys again, it is cancelled as a second one."""
    if not user.paddle_subscription_id or user.subscription_tier == SubscriptionTier.free:
        return None
    row = await session.get(BillingSubscription, user.paddle_subscription_id)
    return None if row is not None and row.status not in ACCESS_STATUSES else user.paddle_subscription_id


async def _change_body(session: AsyncSession, http: httpx.AsyncClient, settings: Settings, user: User,
                       tier: SubscriptionTier) -> tuple[str, bool, dict, dict]:
    sub_id = await live_subscription(session, user)
    if sub_id is None:
        raise ChangeRefused("no_subscription")
    price = price_for_tier(settings, tier)
    if price is None:
        raise PaddleError("paddle_not_configured")
    # Asked at Paddle and not in our table: a webhook may still be on its way.
    sub = await paddle_call(http, settings, "GET", f"/subscriptions/{sub_id}")
    if sub.get("status") == "past_due":
        raise ChangeRefused("payment_due")
    if sub.get("status") not in ("active", "trialing"):
        raise ChangeRefused("no_subscription")
    if sub.get("scheduled_change"):
        raise ChangeRefused("cancel_scheduled")
    now_tier = tier_for_items(sub.get("items") or [], settings.paddle_price_tiers)
    if now_tier == tier:
        raise ChangeRefused("already_subscribed")
    renews = _dt(sub.get("next_billed_at"))
    if renews and renews - datetime.now(UTC) < timedelta(minutes=31):  # Paddle: not within 30 minutes
        raise ChangeRefused("renewal_in_progress")
    # Items that are not ours stay; what is left out of the list Paddle removes.
    keep = [{"price_id": it["price"]["id"], "quantity": it.get("quantity", 1)} for it in sub.get("items") or []
            if (it.get("price") or {}).get("id") and it["price"]["id"] not in settings.paddle_price_tiers]
    up = now_tier is None or TIER_RANK[tier] > TIER_RANK[now_tier]
    return sub_id, up, {
        "items": [*keep, {"price_id": price, "quantity": 1}],
        # Up: the difference for the rest of the month is paid now. Down: it is taken off the next bill.
        "proration_billing_mode": "prorated_immediately" if up else "prorated_next_billing_period",
        "on_payment_failure": "prevent_change",
    }, sub


def _money(txn: dict | None) -> dict | None:
    t = ((txn or {}).get("details") or {}).get("totals") or {}
    if t.get("grand_total") is None or not t.get("currency_code"):
        return None
    return {"amount": str(t["grand_total"]), "currency": t["currency_code"]}  # in the smallest unit, as Paddle sends it


async def preview_change(session, http, settings: Settings, user: User, tier: SubscriptionTier) -> dict:
    sub_id, up, body, sub = await _change_body(session, http, settings, user, tier)
    p = await paddle_call(http, settings, "PATCH", f"/subscriptions/{sub_id}/preview", body)
    return {"direction": "upgrade" if up else "downgrade", "due_now": _money(p.get("immediate_transaction")),
            "next_bill": _money(p.get("next_transaction")), "then": _money(p.get("recurring_transaction_details")),
            "renews_at": sub.get("next_billed_at")}


async def change_package(session, http, settings: Settings, user: User, tier: SubscriptionTier) -> BillingResult:
    """Replaces the package inside the same Paddle subscription, so there is never a second one."""
    sub_id, _, body, _ = await _change_body(session, http, settings, user, tier)
    data = await paddle_call(http, settings, "PATCH", f"/subscriptions/{sub_id}", body)
    # Paddle's answer is the subscription as it is now; the webhook that follows says the same again.
    return await apply_event(session, {"event_type": "subscription.updated", "data": data}, settings)


# ---- a second subscription ---------------------------------------------------

async def stop_surplus(sessions, http: httpx.AsyncClient, settings: Settings, user_id: uuid.UUID | None = None) -> int:
    """Cancels, at the end of the paid period, every subscription that runs next to the player's own one.
    Nothing is refunded here: the log names it and the owner decides. Returns how many are left for the next try."""
    async with sessions() as s:
        q = select(BillingSubscription).where(BillingSubscription.surplus, BillingSubscription.status.in_(LIVE_STATUSES))
        rows = list(await s.scalars(q.where(BillingSubscription.user_id == user_id) if user_id else q))
        left = 0
        for r in rows:
            try:
                now = await paddle_call(http, settings, "GET", f"/subscriptions/{r.subscription_id}")
                if now.get("status") != "canceled" and (now.get("scheduled_change") or {}).get("action") != "cancel":
                    # Paddle cancels a paused subscription only at once; it gives no access anyway.
                    when = "immediately" if now.get("status") == "paused" else "next_billing_period"
                    await paddle_call(http, settings, "POST", f"/subscriptions/{r.subscription_id}/cancel", {"effective_from": when})
                r.surplus, r.ends = False, True
                await s.commit()
                log.error("paddle: second subscription %s of user %s was cancelled; check if a refund is due", r.subscription_id, r.user_id)
            except PaddleError as exc:
                left += 1
                log.error("paddle: second subscription %s of user %s still runs (%s)", r.subscription_id, r.user_id, exc)
        return left
