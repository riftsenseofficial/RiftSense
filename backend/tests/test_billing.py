import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta

from tests.conftest import LS_SECRET, auth, register

URL = "/api/v1/webhooks/lemonsqueezy"
COACH = "/api/v1/coach/meta/champions"


def iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def event(user_id, *, name="subscription_created", status="active", variant=102, sub_id="9001",
          renews_in=30, ends_in=None, updated=None, custom=True):
    now = datetime.now(UTC)
    attrs = {
        "status": status,
        "variant_id": variant,
        "customer_id": 555,
        "renews_at": iso(now + timedelta(days=renews_in)) if renews_in is not None else None,
        "ends_at": iso(now + timedelta(days=ends_in)) if ends_in is not None else None,
        "trial_ends_at": None,
        "updated_at": iso(updated or now),
    }
    meta = {"event_name": name, "custom_data": {"user_id": str(user_id)} if custom else None}
    return {"meta": meta, "data": {"type": "subscriptions", "id": sub_id, "attributes": attrs}}


async def send(client, payload, *, secret=LS_SECRET, signature=None):
    body = json.dumps(payload).encode()
    sig = signature if signature is not None else hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return await client.post(URL, content=body, headers={"X-Signature": sig, "Content-Type": "application/json"})


async def me(client, uid):
    return (await client.get("/api/v1/users/me", headers=auth(uid))).json()


async def test_payment_upgrades_user_and_opens_paywall(client):
    uid = await register(client)
    assert (await client.get(COACH, headers=auth(uid))).status_code == 402  # free, status now cached
    r = await send(client, event(uid, variant=103))
    assert r.status_code == 200 and r.json()["status"] == "updated" and r.json()["tier"] == "premium"
    body = await me(client, uid)
    assert body["subscription_tier"] == "premium" and body["has_active_subscription"]
    assert (await client.get(COACH, headers=auth(uid))).status_code == 200  # cache was invalidated


async def test_variants_map_to_tiers(client):
    for variant, tier in [(101, "basic"), (102, "standard"), (103, "premium")]:
        uid = await register(client)
        await send(client, event(uid, variant=variant, sub_id=f"s{variant}"))
        assert (await me(client, uid))["subscription_tier"] == tier


async def test_bad_or_missing_signature_rejected(client):
    uid = await register(client)
    assert (await send(client, event(uid), signature="deadbeef")).status_code == 401
    assert (await send(client, event(uid), secret="wrong-secret")).status_code == 401
    r = await client.post(URL, content=b"{}")
    assert r.status_code == 401
    assert (await me(client, uid))["subscription_tier"] == "free"


async def test_cancelled_keeps_access_until_period_end(client):
    uid = await register(client)
    await send(client, event(uid, variant=101))
    r = await send(client, event(uid, name="subscription_cancelled", status="cancelled", variant=101,
                                 renews_in=None, ends_in=10))
    assert r.json()["tier"] == "basic"
    body = await me(client, uid)
    assert body["has_active_subscription"]
    exp = datetime.fromisoformat(body["subscription_expires_at"])
    assert timedelta(days=9) < exp - datetime.now(UTC) < timedelta(days=11)


async def test_expired_drops_to_free(client):
    uid = await register(client)
    await send(client, event(uid, variant=103))
    assert (await client.get(COACH, headers=auth(uid))).status_code == 200
    await send(client, event(uid, name="subscription_expired", status="expired", renews_in=None))
    body = await me(client, uid)
    assert body["subscription_tier"] == "free" and body["subscription_expires_at"] is None
    assert (await client.get(COACH, headers=auth(uid))).status_code == 402


async def test_past_due_gets_grace_period(client):
    uid = await register(client)
    r = await send(client, event(uid, status="past_due", renews_in=-1))
    assert r.json()["tier"] == "standard"
    exp = datetime.fromisoformat((await me(client, uid))["subscription_expires_at"])
    assert exp > datetime.now(UTC) + timedelta(days=2)


async def test_later_events_found_by_subscription_id(client):
    uid = await register(client)
    await send(client, event(uid, variant=101, sub_id="777"))
    r = await send(client, event(uid, name="subscription_updated", variant=103, sub_id="777", custom=False))
    assert r.json()["status"] == "updated"
    assert (await me(client, uid))["subscription_tier"] == "premium"


async def test_out_of_order_event_ignored(client):
    uid = await register(client)
    now = datetime.now(UTC)
    await send(client, event(uid, variant=103, updated=now))
    r = await send(client, event(uid, status="expired", updated=now - timedelta(minutes=5)))
    assert r.json() == {"status": "ignored", "reason": "stale_event", "tier": None, "expires_at": None}
    assert (await me(client, uid))["subscription_tier"] == "premium"


async def test_unknown_variant_and_user_are_ignored_with_200(client):
    uid = await register(client)
    r = await send(client, event(uid, variant=999))
    assert r.status_code == 200 and r.json()["reason"] == "unknown_variant"
    assert (await me(client, uid))["subscription_tier"] == "free"

    import uuid
    r = await send(client, event(uuid.uuid4(), sub_id="nobody"))
    assert r.status_code == 200 and r.json()["reason"] == "unknown_user"


async def test_non_subscription_payload_ignored(client):
    payload = {"meta": {"event_name": "order_created"}, "data": {"type": "orders", "id": "1", "attributes": {}}}
    r = await send(client, payload)
    assert r.status_code == 200 and r.json()["status"] == "ignored"


async def test_webhook_not_configured(app, client):
    app.state.settings.lemonsqueezy_signing_secret = ""
    try:
        r = await client.post(URL, content=b"{}", headers={"X-Signature": "x"})
        assert r.status_code == 503
    finally:
        app.state.settings.lemonsqueezy_signing_secret = LS_SECRET
