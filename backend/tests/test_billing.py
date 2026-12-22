import hashlib
import hmac
import json
import time
import uuid
from datetime import UTC, datetime, timedelta

from app.services.billing import verify_signature
from tests.conftest import PADDLE_SECRET, auth, register

URL = "/api/v1/webhooks/paddle"
COACH = "/api/v1/coach/meta/champions"


def iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def event(user_id, *, kind="subscription.created", status="active", price="pri_standard", sub_id="sub_9001",
          period_ends_in=30, updated=None, custom=True):
    now = datetime.now(UTC)
    data = {
        "id": sub_id,
        "status": status,
        "customer_id": "ctm_555",
        "custom_data": {"user_id": str(user_id)} if custom else None,
        "items": [{"status": "active", "quantity": 1, "price": {"id": price, "product_id": "pro_coach"}}],
        "current_billing_period": (
            {"starts_at": iso(now - timedelta(days=1)), "ends_at": iso(now + timedelta(days=period_ends_in))}
            if period_ends_in is not None else None
        ),
        "next_billed_at": None,
        "scheduled_change": None,
        "updated_at": iso(updated or now),
    }
    return {"event_id": f"evt_{uuid.uuid4().hex}", "event_type": kind, "occurred_at": iso(now), "data": data}


def sign(body: bytes, secret=PADDLE_SECRET, ts=None) -> str:
    ts = str(int(ts if ts is not None else time.time()))
    return f"ts={ts};h1=" + hmac.new(secret.encode(), ts.encode() + b":" + body, hashlib.sha256).hexdigest()


async def send(client, payload, *, secret=PADDLE_SECRET, signature=None):
    body = json.dumps(payload).encode()
    sig = signature if signature is not None else sign(body, secret)
    return await client.post(URL, content=body, headers={"Paddle-Signature": sig, "Content-Type": "application/json"})


async def me(client, uid):
    return (await client.get("/api/v1/users/me", headers=auth(uid))).json()


def test_signature_rules():
    body = b'{"a":1}'
    assert verify_signature(PADDLE_SECRET, body, sign(body))
    # secret rotation: any matching h1 is fine
    assert verify_signature(PADDLE_SECRET, body, sign(body).replace("h1=", "h1=00ff;h1="))
    assert not verify_signature(PADDLE_SECRET, body + b" ", sign(body))
    assert not verify_signature(PADDLE_SECRET, body, sign(body, ts=time.time() - 3600))  # replay
    assert not verify_signature(PADDLE_SECRET, body, "h1=abc")
    assert not verify_signature("", body, sign(body))


async def test_payment_upgrades_user_and_opens_paywall(client):
    uid = await register(client)
    assert (await client.get(COACH, headers=auth(uid))).status_code == 402  # free, status now cached
    r = await send(client, event(uid, price="pri_premium"))
    assert r.status_code == 200 and r.json()["status"] == "updated" and r.json()["tier"] == "premium"
    body = await me(client, uid)
    assert body["subscription_tier"] == "premium" and body["has_active_subscription"]
    assert (await client.get(COACH, headers=auth(uid))).status_code == 200  # cache was invalidated


async def test_prices_map_to_tiers(client):
    for price, tier in [("pri_basic", "basic"), ("pri_standard", "standard"), ("pri_premium", "premium")]:
        uid = await register(client)
        await send(client, event(uid, price=price, sub_id=f"sub_{price}"))
        assert (await me(client, uid))["subscription_tier"] == tier


async def test_bad_or_missing_signature_rejected(client):
    uid = await register(client)
    assert (await send(client, event(uid), signature="ts=1;h1=deadbeef")).status_code == 401
    assert (await send(client, event(uid), secret="wrong-secret")).status_code == 401
    assert (await client.post(URL, content=b"{}")).status_code == 401
    assert (await me(client, uid))["subscription_tier"] == "free"


async def test_scheduled_cancel_keeps_access_until_period_end(client):
    uid = await register(client)
    p = event(uid, kind="subscription.updated", price="pri_basic", period_ends_in=10)
    p["data"]["scheduled_change"] = {"action": "cancel", "effective_at": p["data"]["current_billing_period"]["ends_at"]}
    assert (await send(client, p)).json()["tier"] == "basic"
    exp = datetime.fromisoformat((await me(client, uid))["subscription_expires_at"])
    assert timedelta(days=9) < exp - datetime.now(UTC) < timedelta(days=11)


async def test_canceled_and_paused_drop_to_free(client):
    for status in ("canceled", "paused"):
        uid = await register(client)
        await send(client, event(uid, price="pri_premium", sub_id=f"sub_{status}"))
        assert (await client.get(COACH, headers=auth(uid))).status_code == 200
        await send(client, event(uid, kind=f"subscription.{status}", status=status, sub_id=f"sub_{status}",
                                 period_ends_in=None))
        body = await me(client, uid)
        assert body["subscription_tier"] == "free" and body["subscription_expires_at"] is None
        assert (await client.get(COACH, headers=auth(uid))).status_code == 402


async def test_trialing_gives_access(client):
    uid = await register(client)
    r = await send(client, event(uid, kind="subscription.trialing", status="trialing", period_ends_in=7))
    assert r.json()["tier"] == "standard"


async def test_past_due_gets_grace_period(client):
    uid = await register(client)
    r = await send(client, event(uid, status="past_due", period_ends_in=-1))
    assert r.json()["tier"] == "standard"
    exp = datetime.fromisoformat((await me(client, uid))["subscription_expires_at"])
    # 3 days from the renewal that failed (a day ago), not from every retry
    assert timedelta(days=1, hours=23) < exp - datetime.now(UTC) < timedelta(days=2)


async def test_later_events_found_by_subscription_id(client):
    uid = await register(client)
    await send(client, event(uid, price="pri_basic", sub_id="sub_777"))
    r = await send(client, event(uid, kind="subscription.updated", price="pri_premium", sub_id="sub_777", custom=False))
    assert r.json()["status"] == "updated"
    assert (await me(client, uid))["subscription_tier"] == "premium"


async def test_old_subscription_ending_does_not_cancel_new_one(client):
    uid = await register(client)
    await send(client, event(uid, price="pri_basic", sub_id="sub_old"))
    await send(client, event(uid, price="pri_premium", sub_id="sub_new"))
    r = await send(client, event(uid, kind="subscription.canceled", status="canceled", sub_id="sub_old"))
    assert r.json()["reason"] == "other_subscription"
    assert (await me(client, uid))["subscription_tier"] == "premium"


async def test_out_of_order_event_ignored(client):
    uid = await register(client)
    now = datetime.now(UTC)
    await send(client, event(uid, price="pri_premium", updated=now))
    r = await send(client, event(uid, status="canceled", updated=now - timedelta(minutes=5)))
    assert r.json() == {"status": "ignored", "reason": "stale_event", "tier": None, "expires_at": None, "profile_synced": None}
    assert (await me(client, uid))["subscription_tier"] == "premium"


async def test_unknown_price_and_user_are_ignored_with_200(client):
    uid = await register(client)
    r = await send(client, event(uid, price="pri_unknown"))
    assert r.status_code == 200 and r.json()["reason"] == "unknown_price"
    assert (await me(client, uid))["subscription_tier"] == "free"
    r = await send(client, event(uuid.uuid4(), sub_id="sub_nobody"))
    assert r.status_code == 200 and r.json()["reason"] == "unknown_user"


async def test_non_subscription_event_ignored(client):
    r = await send(client, {"event_type": "transaction.completed", "data": {"id": "txn_1"}})
    assert r.status_code == 200 and r.json()["status"] == "ignored"


async def test_webhook_not_configured(app, client):
    app.state.settings.paddle_webhook_secret = ""
    try:
        r = await client.post(URL, content=b"{}", headers={"Paddle-Signature": "ts=1;h1=x"})
        assert r.status_code == 503
    finally:
        app.state.settings.paddle_webhook_secret = PADDLE_SECRET
