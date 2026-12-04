"""VIP / Tester flags (Supabase public.user_flags) unlock every Premium feature, fail-closed."""

import logging
import uuid

import httpx
import pytest
from fakeredis import FakeAsyncRedis

from app.user_flags import has_vip_or_tester
from tests.conftest import auth, register, set_tier

URL = "/api/v1/coach/meta/champions"
SUPA = "https://flags-test.supabase.co"
FLAGS_KEY = "flags-test.supabase.co/rest/v1/user_flags"
SERVICE_KEY = "service-role-test-key"


@pytest.fixture
def settings(settings):
    settings.supabase_url = SUPA
    settings.supabase_service_role_key = SERVICE_KEY
    return settings


def flags_route(http_routes, flags: dict[str, dict], calls: list | None = None):
    """Fake PostgREST: answers user_flags?user_id=eq.<uuid> from `flags` (uuid -> {vip, tester})."""

    def handler(request: httpx.Request):
        if calls is not None:
            calls.append(request)
        uid = request.url.params.get("user_id", "").removeprefix("eq.")
        row = flags.get(uid)
        return 200, ([{"vip": row.get("vip", False), "tester": row.get("tester", False)}] if row else [])

    http_routes[FLAGS_KEY] = handler


async def test_free_user_with_vip_flag_gets_premium(client, http_routes):
    uid = await register(client)
    calls: list = []
    flags_route(http_routes, {str(uid): {"vip": True}}, calls)

    assert (await client.get(URL, headers=auth(uid))).status_code == 200
    me = (await client.get("/api/v1/users/me", headers=auth(uid))).json()
    assert me["subscription_tier"] == "premium" and me["has_active_subscription"] is True and me["is_vip"] is True

    req = calls[0]
    assert req.headers["apikey"] == SERVICE_KEY and req.headers["authorization"] == f"Bearer {SERVICE_KEY}"
    assert req.url.params["user_id"] == f"eq.{uid}" and req.url.params["select"] == "vip,tester"


async def test_tester_flag_unlocks_too(client, http_routes):
    uid = await register(client)
    flags_route(http_routes, {str(uid): {"tester": True}})
    assert (await client.get(URL, headers=auth(uid))).status_code == 200


async def test_flags_off_stays_locked(client, http_routes):
    uid = await register(client)
    flags_route(http_routes, {str(uid): {"vip": False, "tester": False}})
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 402 and r.json()["detail"] == "subscription_required"
    me = (await client.get("/api/v1/users/me", headers=auth(uid))).json()
    assert me["subscription_tier"] == "free" and me["is_vip"] is False


async def test_other_users_flag_does_not_leak(client, http_routes):
    vip = await register(client)
    other = await register(client)
    flags_route(http_routes, {str(vip): {"vip": True}})
    assert (await client.get(URL, headers=auth(other))).status_code == 402


async def test_basic_package_with_vip_is_raised_to_premium(client, http_routes):
    uid = await register(client)
    await set_tier(client, uid, "basic")
    flags_route(http_routes, {str(uid): {"vip": True}})
    me = (await client.get("/api/v1/users/me", headers=auth(uid))).json()
    assert me["subscription_tier"] == "premium"


async def test_active_premium_skips_the_lookup(client, http_routes):
    uid = await register(client)
    await set_tier(client, uid, "premium")
    calls: list = []
    flags_route(http_routes, {}, calls)
    assert (await client.get(URL, headers=auth(uid))).status_code == 200
    assert calls == []


@pytest.mark.parametrize("answer", [(500, {"message": "boom"}), (200, {"not": "a list"}), (401, [])])
async def test_supabase_error_fails_closed_and_logs(client, http_routes, caplog, answer):
    uid = await register(client)
    http_routes[FLAGS_KEY] = answer
    with caplog.at_level(logging.WARNING, logger="riftsense.user_flags"):
        assert (await client.get(URL, headers=auth(uid))).status_code == 402
    assert any("user_flags lookup failed" in m for m in caplog.messages)


async def test_answer_is_cached(client, http_routes):
    uid = await register(client)
    calls: list = []
    flags_route(http_routes, {str(uid): {"vip": True}}, calls)
    for _ in range(3):
        assert (await client.get(URL, headers=auth(uid))).status_code == 200
    assert len(calls) == 1


async def test_without_service_key_flags_are_not_read(settings):
    settings.supabase_service_role_key = None
    calls: list = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, json=[{"vip": True, "tester": True}])

    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    assert await has_vip_or_tester(uuid.uuid4(), settings, FakeAsyncRedis(decode_responses=True), http) is False
    assert calls == []


async def test_network_error_fails_closed(settings):
    def handler(request):
        raise httpx.ConnectError("down", request=request)

    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    assert await has_vip_or_tester(uuid.uuid4(), settings, FakeAsyncRedis(decode_responses=True), http) is False
