"""Billing edge cases, Redis outage, per-IP address on Render, and bad WebSocket input."""

from datetime import UTC, datetime, timedelta

import pytest
from redis.exceptions import ConnectionError as RedisDown

from app.cache import get_subscription, invalidate_subscription
from app.models import SubscriptionTier
from tests.conftest import auth, register
from tests.test_billing import COACH, event, iso, me, send


def past_due(uid, *, started_days_ago, ends_in, sub_id="sub_9001"):
    e = event(uid, kind="subscription.past_due", status="past_due", sub_id=sub_id, period_ends_in=ends_in)
    e["data"]["current_billing_period"]["starts_at"] = iso(datetime.now(UTC) - timedelta(days=started_days_ago))
    return e


async def expiry(client, uid):
    return datetime.fromisoformat((await me(client, uid))["subscription_expires_at"])


async def test_failed_renewal_does_not_give_the_unpaid_month(client):
    uid = await register(client)
    await send(client, event(uid, period_ends_in=0.001))
    # Renewal failed just now; Paddle already shows the new, unpaid period.
    await send(client, past_due(uid, started_days_ago=0, ends_in=30))
    first = await expiry(client, uid)
    assert timedelta(days=2) < first - datetime.now(UTC) <= timedelta(days=3)
    # A retry of the payment must not extend it.
    await send(client, past_due(uid, started_days_ago=1, ends_in=29))
    assert await expiry(client, uid) <= first


async def test_past_due_after_grace_has_no_access_but_still_blocks_deletion(client):
    uid = await register(client)
    await send(client, past_due(uid, started_days_ago=5, ends_in=25))
    assert (await client.get(COACH, headers=auth(uid))).status_code == 402
    r = await client.request("DELETE", "/api/v1/users/me", json={"confirm": "DELETE"}, headers=auth(uid))
    assert r.status_code == 409  # Paddle may still charge this subscription


async def test_past_due_keeps_time_already_paid_for(client):
    uid = await register(client)
    await send(client, event(uid, period_ends_in=20))
    await send(client, past_due(uid, started_days_ago=10, ends_in=20))
    assert await expiry(client, uid) > datetime.now(UTC) + timedelta(days=19)


async def test_old_cheaper_subscription_renewing_does_not_downgrade(client):
    uid = await register(client)
    await send(client, event(uid, price="pri_basic", sub_id="sub_old"))
    await send(client, event(uid, price="pri_premium", sub_id="sub_new"))
    r = await send(client, event(uid, kind="subscription.updated", price="pri_basic", sub_id="sub_old"))
    assert r.json()["reason"] == "other_subscription"
    assert (await me(client, uid))["subscription_tier"] == "premium"


async def test_same_or_lower_package_cannot_be_bought_twice(client):
    uid = await register(client)
    await send(client, event(uid, price="pri_standard"))
    for tier in ("basic", "standard"):
        r = await client.post("/api/v1/billing/checkout", json={"tier": tier}, headers=auth(uid))
        assert r.status_code == 409 and r.json()["detail"] == "already_subscribed"
    # An upgrade still reaches Paddle (not configured in tests).
    r = await client.post("/api/v1/billing/checkout", json={"tier": "premium"}, headers=auth(uid))
    assert r.status_code == 503


class DeadRedis:
    def __getattr__(self, name):
        async def fail(*a, **k):
            raise RedisDown("down")
        return fail


async def test_paying_player_keeps_access_when_redis_is_down(client, app):
    uid = await register(client)
    await send(client, event(uid, price="pri_premium"))
    live, app.state.redis = app.state.redis, DeadRedis()
    try:
        status = await get_subscription(uid, app.state.redis, app.state.sessionmaker, 60)
        assert status.tier == SubscriptionTier.premium
        assert (await client.get(COACH, headers=auth(uid))).status_code == 200
        with pytest.raises(RedisDown):  # the webhook must fail loudly so Paddle retries it
            await invalidate_subscription(uid, app.state.redis)
    finally:
        app.state.redis = live


async def lookup(client, headers):
    return (await client.get("/api/v1/players/lookup", params={"game_name": "Some One", "tag_line": "EUW"},
                             headers=headers)).status_code


async def test_players_behind_one_cloudflare_edge_do_not_share_a_limit_on_render(client, monkeypatch):
    from app.routers.players import LIMIT_LOOKUPS

    monkeypatch.setenv("RENDER", "true")
    edge = "104.22.17.40"
    for i in range(LIMIT_LOOKUPS + 1):
        code = await lookup(client, {"X-Forwarded-For": f"203.0.113.{i}, {edge}", "CF-Connecting-IP": f"203.0.113.{i}"})
        assert code != 429
    codes = [await lookup(client, {"X-Forwarded-For": f"10.0.{i}.1, 198.51.100.7, {edge}",
                                   "CF-Connecting-IP": "198.51.100.7"}) for i in range(LIMIT_LOOKUPS + 1)]
    assert codes[-1] == 429


async def test_cf_header_is_not_trusted_outside_render(client, monkeypatch):
    from app.routers.players import LIMIT_LOOKUPS

    monkeypatch.delenv("RENDER", raising=False)
    codes = [await lookup(client, {"X-Forwarded-For": "198.51.100.8", "CF-Connecting-IP": f"10.1.{i}.1"})
             for i in range(LIMIT_LOOKUPS + 1)]
    assert codes[-1] == 429
