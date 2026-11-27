import uuid

from tests.conftest import ADMIN, auth, register, set_tier


async def test_register_starts_on_free(client):
    uid = uuid.uuid4()
    r = await client.post("/api/v1/users/me", json={"riot_id": "Faker#KR1"}, headers=auth(uid))
    assert r.status_code == 201
    body = r.json()
    assert body["user_id"] == str(uid)
    assert body["subscription_tier"] == "free"
    assert body["has_active_subscription"] is False


async def test_register_twice_and_duplicate_riot_id(client):
    uid = await register(client, "Dup#EUW")
    assert (await client.post("/api/v1/users/me", json={"riot_id": "x#y"}, headers=auth(uid))).status_code == 409
    other = uuid.uuid4()
    r = await client.post("/api/v1/users/me", json={"riot_id": "Dup#EUW"}, headers=auth(other))
    assert r.status_code == 409 and r.json()["detail"] == "riot_id_taken"


async def test_riot_id_must_have_tag(client):
    r = await client.post("/api/v1/users/me", json={"riot_id": "NoTag"}, headers=auth(uuid.uuid4()))
    assert r.status_code == 422


async def test_requires_token(client):
    assert (await client.get("/api/v1/users/me")).status_code == 401


async def test_admin_route_needs_key(client):
    uid = await register(client)
    body = {"subscription_tier": "premium", "subscription_expires_at": "2099-01-01T00:00:00Z"}
    r = await client.put(f"/api/v1/admin/users/{uid}/subscription", json=body)
    assert r.status_code == 403
    r = await client.put(f"/api/v1/admin/users/{uid}/subscription", json=body, headers={"X-Admin-Key": "wrong"})
    assert r.status_code == 403


async def test_paid_tier_requires_expiry(client):
    uid = await register(client)
    r = await client.put(
        f"/api/v1/admin/users/{uid}/subscription",
        json={"subscription_tier": "basic", "subscription_expires_at": None},
        headers={"X-Admin-Key": ADMIN},
    )
    assert r.status_code == 422


async def test_upgrade_shows_active(client):
    uid = await register(client)
    body = await set_tier(client, uid, "standard")
    assert body["subscription_tier"] == "standard" and body["has_active_subscription"] is True
    me = (await client.get("/api/v1/users/me", headers=auth(uid))).json()
    assert me["has_active_subscription"] is True
