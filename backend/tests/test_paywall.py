import uuid

import pytest

from tests.conftest import auth, make_token, register, set_tier

URL = "/api/v1/coach/meta/champions"


async def test_no_token_401(client):
    r = await client.get(URL)
    assert r.status_code == 401 and r.json()["detail"] == "missing_token"


@pytest.mark.parametrize(
    "token",
    [
        "garbage",
        make_token(uuid.uuid4(), secret="another-secret-that-is-32-bytes-long"),
        make_token(uuid.uuid4(), expires_in=-120),  # beyond the 30 s clock leeway
        make_token(uuid.uuid4(), aud="anon"),
    ],
    ids=["malformed", "wrong-secret", "expired", "wrong-audience"],
)
async def test_bad_token_401(client, token):
    r = await client.get(URL, headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401 and r.json()["detail"] == "invalid_token"


async def test_valid_token_without_row_gets_free_row_and_402(client, app):
    """No more 403 user_not_registered: the row is made on the free package, then 402."""
    from app.models import User

    uid = uuid.uuid4()
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 402 and r.json() == {"detail": "subscription_required", "tier": "free", "expired": False}
    async with app.state.sessionmaker() as s:
        row = await s.get(User, uid)
    assert row is not None and row.subscription_tier.value == "free" and row.riot_id is None


async def test_free_user_402(client):
    uid = await register(client)
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 402
    assert r.json() == {"detail": "subscription_required", "tier": "free", "expired": False}


@pytest.mark.parametrize("tier", ["basic", "standard", "premium"])
async def test_active_paid_tiers_pass(client, tier):
    uid = await register(client)
    await set_tier(client, uid, tier)
    assert (await client.get(URL, headers=auth(uid))).status_code == 200


async def test_expired_paid_user_402(client):
    uid = await register(client)
    await set_tier(client, uid, "premium", expires_in_days=-1)
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 402 and r.json()["expired"] is True


async def test_downgrade_takes_effect_immediately(client):
    """Cached status must be invalidated when the package changes."""
    uid = await register(client)
    await set_tier(client, uid, "premium")
    assert (await client.get(URL, headers=auth(uid))).status_code == 200
    await set_tier(client, uid, "free", expires_in_days=None)
    assert (await client.get(URL, headers=auth(uid))).status_code == 402


async def test_cached_status_still_honours_expiry(client, app):
    """A cached status can't extend access past subscription_expires_at."""
    import json
    from datetime import UTC, datetime, timedelta

    uid = await register(client)
    await set_tier(client, uid, "basic")
    assert (await client.get(URL, headers=auth(uid))).status_code == 200  # status now cached
    past = (datetime.now(UTC) - timedelta(minutes=1)).isoformat()
    await app.state.redis.set(f"sub:{uid}", json.dumps({"tier": "basic", "exp": past}))
    assert (await client.get(URL, headers=auth(uid))).status_code == 402


async def test_paywall_covers_every_coach_route(client):
    uid = await register(client)
    h = auth(uid)
    for method, path in [
        ("GET", "/api/v1/coach/meta/champions/Ahri"),
        ("GET", "/api/v1/coach/memory/mistakes"),
        ("POST", "/api/v1/coach/memory/mistakes"),
        ("GET", "/api/v1/coach/memory/search?q=wave"),
        ("DELETE", "/api/v1/coach/memory/mistakes"),
        ("GET", "/api/v1/coach/does-not-exist"),
    ]:
        r = await client.request(method, path, headers=h, json={"text": "x"} if method == "POST" else None)
        assert r.status_code == 402, (method, path, r.status_code)


async def test_non_coach_routes_not_paywalled(client):
    assert (await client.get("/health")).status_code == 200
    uid = await register(client)
    assert (await client.get("/api/v1/users/me", headers=auth(uid))).status_code == 200


async def test_prefix_match_is_exact_segment(client):
    """/api/v1/coachX must not be treated as a coach route (and vice versa nothing leaks)."""
    r = await client.get("/api/v1/coachX")
    assert r.status_code == 404
