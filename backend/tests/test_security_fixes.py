"""Regression tests for the 2026-12-21 critical / high fixes:

1. Paddle webhook also writes the package to Supabase `profiles` (billing split-brain).
2. No start with placeholder secrets; HS256 tokens refused without a real JWT_SECRET.
3. A valid token without a `users` row gets a free row; VIP is checked before any 403.
4. `?token=` never reaches the logs; per-IP limits ignore the spoofable X-Forwarded-For part.
5. POST /api/v1/matches refuses impossible stats and floods.
6. DELETE /api/v1/users/me deletes the account and the player's data.
"""

import json
import logging
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import jwt
import pytest
from fakeredis import FakeAsyncRedis
from qdrant_client import AsyncQdrantClient

from app.auth import AuthError, decode_user_id
from app.config import InsecureConfig, Settings, check_secrets
from app.main import create_app
from app.models import User
from app.net import RedactTokens, redact
from tests.conftest import ADMIN, SECRET, auth, register
from tests.test_billing import event, send
from tests.test_matches_and_meta import game

SUPA = "https://sec-test.supabase.co"
HOST = "sec-test.supabase.co"
SERVICE_KEY = "service-role-test-key"


@pytest.fixture
def settings(settings):
    settings.supabase_url = SUPA
    settings.supabase_service_role_key = SERVICE_KEY
    return settings


def profiles_route(http_routes, calls: list, status: int = 201):
    def handler(request: httpx.Request):
        calls.append(request)
        return status, b""

    http_routes[f"{HOST}/rest/v1/profiles"] = handler


# --- 1. billing split-brain ---------------------------------------------------------------------

async def test_webhook_writes_package_to_supabase_profiles(client, http_routes):
    calls = []
    profiles_route(http_routes, calls)
    uid = await register(client)
    r = await send(client, event(uid, price="pri_premium"))
    assert r.status_code == 200 and r.json()["status"] == "updated" and r.json()["profile_synced"] is True
    assert len(calls) == 1
    req = calls[0]
    assert req.method == "POST" and req.url.params["on_conflict"] == "id"
    assert req.headers["Authorization"] == f"Bearer {SERVICE_KEY}"
    assert "resolution=merge-duplicates" in req.headers["Prefer"]
    body = json.loads(req.content)
    assert body["id"] == str(uid) and body["subscription_tier"] == "premium"
    assert datetime.fromisoformat(body["subscription_expires_at"]) > datetime.now(UTC)
    # Only the package columns: the app's own columns (riot_id, email) and is_admin are never sent.
    assert set(body) == {"id", "subscription_tier", "subscription_expires_at"}


async def test_cancel_writes_free_to_profiles(client, http_routes):
    calls = []
    profiles_route(http_routes, calls)
    uid = await register(client)
    await send(client, event(uid))
    later = datetime.now(UTC) + timedelta(seconds=5)
    r = await send(client, event(uid, kind="subscription.canceled", status="canceled", updated=later))
    assert r.json()["tier"] == "free"
    last = json.loads(calls[-1].content)
    assert last["subscription_tier"] == "free" and last["subscription_expires_at"] is None


async def test_supabase_down_makes_paddle_retry(client, http_routes, app):
    calls = []
    profiles_route(http_routes, calls, status=500)
    uid = await register(client)
    r = await send(client, event(uid))
    assert r.status_code == 503 and r.json()["detail"] == "profile_sync_failed"
    # The retry (Supabase back) applies the same event again and syncs it.
    profiles_route(http_routes, calls, status=204)
    r = await send(client, event(uid))
    assert r.status_code == 200 and r.json()["profile_synced"] is True


async def test_without_service_key_webhook_still_answers_200(client, http_routes, app):
    app.state.settings.supabase_service_role_key = None
    uid = await register(client)
    r = await send(client, event(uid))
    assert r.status_code == 200 and r.json()["profile_synced"] is False


async def test_admin_package_change_is_mirrored(client, http_routes):
    calls = []
    profiles_route(http_routes, calls)
    uid = await register(client)
    exp = (datetime.now(UTC) + timedelta(days=30)).isoformat()
    r = await client.put(f"/api/v1/admin/users/{uid}/subscription",
                         json={"subscription_tier": "standard", "subscription_expires_at": exp},
                         headers={"X-Admin-Key": ADMIN})
    assert r.status_code == 200
    assert json.loads(calls[-1].content)["subscription_tier"] == "standard"


# --- 2. secrets ---------------------------------------------------------------------------------

def _s(**kw) -> Settings:
    base = {"admin_api_key": "a" * 32, "jwt_secret": None}
    return Settings(_env_file=None, **{**base, **kw})


def test_check_secrets_rules():
    check_secrets(_s())  # ES256-only project: no JWT_SECRET is fine
    check_secrets(_s(jwt_secret=SECRET))
    for bad in (None, "", "change-me-admin", "short"):
        with pytest.raises(InsecureConfig, match="ADMIN_API_KEY"):
            check_secrets(_s(admin_api_key=bad))
    for bad in ("change-me", "too-short-secret"):
        with pytest.raises(InsecureConfig, match="JWT_SECRET"):
            check_secrets(_s(jwt_secret=bad))


async def test_server_refuses_to_start_with_placeholder_secret():
    app = create_app(_s(admin_api_key="change-me-admin"), redis=FakeAsyncRedis(decode_responses=True),
                     qdrant=AsyncQdrantClient(location=":memory:"))
    with pytest.raises(InsecureConfig):
        async with app.router.lifespan_context(app):
            pass


def test_token_forged_with_old_default_secret_is_refused():
    now = datetime.now(UTC)
    forged = jwt.encode({"sub": str(uuid.uuid4()), "aud": "authenticated", "iat": now,
                         "exp": now + timedelta(hours=1)}, "change-me", algorithm="HS256")
    with pytest.raises(AuthError, match="JWT_SECRET is not set"):
        decode_user_id(forged, _s())


async def test_admin_route_closed_without_key(client, app):
    app.state.settings.admin_api_key = None
    r = await client.put(f"/api/v1/admin/users/{uuid.uuid4()}/subscription",
                         json={"subscription_tier": "free"}, headers={"X-Admin-Key": "change-me-admin"})
    assert r.status_code == 403


# --- 3. auto row + VIP before 403 ---------------------------------------------------------------

async def test_vip_without_account_row_gets_in(client, http_routes, app):
    uid = uuid.uuid4()
    http_routes[f"{HOST}/rest/v1/user_flags"] = (200, [{"vip": True, "tester": False}])
    r = await client.get("/api/v1/coach/meta/champions", headers=auth(uid))
    assert r.status_code == 200, r.text
    async with app.state.sessionmaker() as s:
        assert await s.get(User, uid) is not None


async def test_register_fills_riot_id_of_auto_row(client):
    uid = uuid.uuid4()
    assert (await client.get("/api/v1/users/me", headers=auth(uid))).json()["riot_id"] is None
    r = await client.post("/api/v1/users/me", json={"riot_id": "Late#EUW", "platform": "euw1"}, headers=auth(uid))
    assert r.status_code == 201 and r.json()["riot_id"] == "Late#EUW"
    r = await client.post("/api/v1/users/me", json={"riot_id": "Other#EUW", "platform": "euw1"}, headers=auth(uid))
    assert r.status_code == 409 and r.json()["detail"] == "already_registered"


# --- 4. logs + client address -------------------------------------------------------------------

def test_ws_token_is_redacted_from_log_lines():
    assert redact("WebSocket /api/v1/coach/live?token=eyJabc.def.ghi&x=1") == \
        "WebSocket /api/v1/coach/live?token=[redacted]&x=1"
    rec = logging.LogRecord("uvicorn.error", logging.INFO, "", 0, '%s - "WebSocket %s" [accepted]',
                            ("1.2.3.4:5", "/api/v1/coach/live?token=eyJsecret"), None)
    RedactTokens().filter(rec)
    assert "eyJsecret" not in rec.getMessage() and "[redacted]" in rec.getMessage()


async def test_rate_limit_ignores_spoofed_forwarded_for(client):
    from app.routers.players import LIMIT_LOOKUPS

    codes = []
    for i in range(LIMIT_LOOKUPS + 1):
        # The client writes a new fake address each time; Render appends the real one on the right.
        r = await client.get("/api/v1/players/lookup", params={"game_name": "Some One", "tag_line": "EUW"},
                             headers={"X-Forwarded-For": f"10.0.{i}.1, 203.0.113.7"})
        codes.append(r.status_code)
    assert codes[-1] == 429


# --- 5. match ingest ----------------------------------------------------------------------------

async def test_impossible_stats_are_refused(client):
    uid = await register(client)
    bad = [
        {**game("EUW1_1", "Ahri", True), "kills": 500},
        {**game("EUW1_2", "Ahri", True), "cs": 2000, "duration_seconds": 600},
        {**game("EUW1_3", "Ahri", True), "gold_earned": 150_000, "duration_seconds": 900},
        {**game("EUW1_4", "Ahri", True), "role": "SUPPORTER"},
        {**game("EUW1_5", "Ahri", True), "patch": "latest"},
        {**game("EUW1_6", "<script>", True)},
        {**game("not-a-match", "Ahri", True)},
        {**game("EUW1_7", "Ahri", True), "played_at": (datetime.now(UTC) + timedelta(days=2)).isoformat()},
    ]
    for g in bad:
        r = await client.post("/api/v1/matches", json=g, headers=auth(uid))
        assert r.status_code == 422, g
    ok = {**game("EUW1_8", "Ahri", True), "kills": 12, "cs": 250, "gold_earned": 14000, "role": "middle"}
    assert (await client.post("/api/v1/matches", json=ok, headers=auth(uid))).status_code == 201


async def test_match_flood_is_limited(client, app):
    app.state.settings.match_ingest_per_hour = 3
    uid = await register(client)
    codes = [(await client.post("/api/v1/matches", json=game(f"EUW1_{i + 1}", "Ahri", True),
                                headers=auth(uid))).status_code for i in range(4)]
    assert codes == [201, 201, 201, 429]


# --- 6. account deletion ------------------------------------------------------------------------

async def test_delete_account_removes_user_memory_and_supabase(client, http_routes, app):
    deleted = []
    uid = await register(client)

    def supa(request: httpx.Request):
        deleted.append(request)
        return 200, {}

    http_routes[f"{HOST}/auth/v1/admin/users/{uid}"] = supa
    await client.post("/api/v1/matches", json=game("EUW1_1", "Ahri", True), headers=auth(uid))

    assert (await client.request("DELETE", "/api/v1/users/me", json={"confirm": "yes"},
                                 headers=auth(uid))).status_code == 422
    r = await client.request("DELETE", "/api/v1/users/me", json={"confirm": "DELETE"}, headers=auth(uid))
    assert r.status_code == 200, r.text
    assert r.json() == {"deleted": True, "complete": True, "supabase": "deleted", "notes": []}
    assert len(deleted) == 1 and deleted[0].method == "DELETE"
    assert deleted[0].headers["Authorization"] == f"Bearer {SERVICE_KEY}"
    async with app.state.sessionmaker() as s:
        assert await s.get(User, uid) is None
        from sqlalchemy import select

        from app.models import MatchSummary
        owners = (await s.execute(select(MatchSummary.user_id))).scalars().all()
    assert owners == [None]  # the game stays only as an anonymous row


async def test_delete_blocked_while_paid_subscription_runs(client, http_routes):
    profiles_route(http_routes, [])
    uid = await register(client)
    await send(client, event(uid))
    r = await client.request("DELETE", "/api/v1/users/me", json={"confirm": "DELETE"}, headers=auth(uid))
    assert r.status_code == 409 and r.json()["detail"] == "active_subscription"


async def test_delete_reports_incomplete_when_supabase_fails(client, http_routes):
    uid = await register(client)
    http_routes[f"{HOST}/auth/v1/admin/users/{uid}"] = (500, {})
    r = await client.request("DELETE", "/api/v1/users/me", json={"confirm": "DELETE"}, headers=auth(uid))
    assert r.status_code == 200 and r.json()["complete"] is False and r.json()["supabase"] == "failed"
