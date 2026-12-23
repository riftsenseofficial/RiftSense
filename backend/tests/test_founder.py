"""v2.8.1 FOUNDER 100 guard: Riot ownership check, attempt limit, Supabase claim, founder Premium.

Runs without Postgres: a small app with only the founder router and fake Riot / Supabase answers.
"""

import json
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fakeredis import FakeAsyncRedis
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app import founder
from app.riot import RiotClient
from app.routers import founder as founder_router
from tests.conftest import auth

SUPA = "https://founder-test.supabase.co"
SUPA_HOST = "founder-test.supabase.co"
KEY = "service-role-test-key"
PUUID = "puuid-abc"
ACCOUNT = f"europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/Dukz/EUNE"
REGION = f"europe.api.riotgames.com/riot/account/v1/region/by-game/lol/by-puuid/{PUUID}"
SUMMONER = f"eun1.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/{PUUID}"
CLAIM = f"{SUPA_HOST}/rest/v1/rpc/claim_founder_verified"
TAKEN = f"{SUPA_HOST}/rest/v1/rpc/founder_riot_taken"
CLAIMS = f"{SUPA_HOST}/rest/v1/founder_claims"


@pytest.fixture
def settings(settings):
    settings.supabase_url = SUPA
    settings.supabase_service_role_key = KEY
    settings.riot_platform = "eun1"
    return settings


@pytest.fixture
def riot(http_routes):
    """A level 120 account on EUNE whose icon is `state["icon"]`."""
    state = {"icon": 4, "level": 120}
    http_routes[ACCOUNT] = (200, {"puuid": PUUID, "gameName": "Dukz", "tagLine": "EUNE"})
    http_routes[REGION] = (200, {"puuid": PUUID, "game": "lol", "region": "eun1"})
    http_routes[SUMMONER] = lambda _r: (200, {"puuid": PUUID, "profileIconId": state["icon"],
                                              "summonerLevel": state["level"]})
    http_routes[TAKEN] = (200, False)
    return state


@pytest.fixture
def claims(http_routes):
    """Fake claim_founder_verified(): first free number, one spot per user, records the calls."""
    calls: list[dict] = []
    held: dict[str, int] = {}

    def handler(request: httpx.Request):
        body = json.loads(request.content)
        assert request.headers["apikey"] == KEY and request.headers["authorization"] == f"Bearer {KEY}"
        calls.append(body)
        if body["p_user"] in held:
            return 200, {"ok": True, "already": True, "number": held[body["p_user"]], "pro_until": "2027-01-14T00:00:00+00:00"}
        n = min(set(range(1, 101)) - set(held.values()))
        held[body["p_user"]] = n
        return 200, {"ok": True, "already": False, "number": n, "pro_until": "2027-01-14T00:00:00+00:00"}

    http_routes[CLAIM] = handler
    return calls


@pytest.fixture
async def fclient(settings, http_client):
    app = FastAPI()
    app.include_router(founder_router.router)
    app.state.settings = settings
    app.state.redis = FakeAsyncRedis(decode_responses=True)
    app.state.http = http_client
    app.state.riot = RiotClient(http_client, settings.riot_api_key)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        c.app = app
        yield c


async def challenge(c, uid, riot_id="Dukz#EUNE"):
    return await c.post("/api/v1/founder/challenge", json={"riot_id": riot_id, "platform": "eun1"}, headers=auth(uid))


async def test_full_flow_icon_proves_the_account(fclient, riot, claims):
    uid = uuid.uuid4()
    r = await challenge(fclient, uid)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["riot_id"] == "Dukz#EUNE" and body["platform"] == "eun1" and body["level"] == 120
    icon = body["icon_id"]
    assert 0 <= icon <= 28 and icon != 4

    # Not changed yet: no claim.
    r = await fclient.post("/api/v1/founder/verify", headers=auth(uid))
    assert r.status_code == 409 and r.json() == {"detail": "icon_not_changed", "icon_id": icon}
    assert claims == []

    riot["icon"] = icon
    r = await fclient.post("/api/v1/founder/verify", headers=auth(uid))
    assert r.status_code == 200, r.text
    assert r.json()["number"] == 1
    assert claims == [{"p_user": str(uid), "p_puuid": PUUID, "p_riot_id": "Dukz#EUNE"}]

    # The challenge is used up.
    r = await fclient.post("/api/v1/founder/verify", headers=auth(uid))
    assert r.status_code == 410 and r.json()["detail"] == "challenge_expired"


async def test_signed_out_is_rejected(fclient, riot):
    r = await fclient.post("/api/v1/founder/challenge", json={"riot_id": "Dukz#EUNE"})
    assert r.status_code == 401


async def test_low_level_account_is_refused(fclient, riot, settings):
    riot["level"] = settings.founder_min_level - 1
    r = await challenge(fclient, uuid.uuid4())
    assert r.status_code == 422
    assert r.json() == {"detail": "riot_level_low", "min_level": settings.founder_min_level,
                        "level": settings.founder_min_level - 1}


async def test_unknown_riot_id(fclient, http_routes):
    r = await challenge(fclient, uuid.uuid4(), "Nobody#EUNE")
    assert r.status_code == 404 and r.json()["detail"] == "riot_not_found"


@pytest.mark.parametrize("bad", ["NoTag", "ab#EUNE", "Dukz#", "Dukz#TOOLONG1"])
async def test_bad_riot_id(fclient, riot, bad):
    r = await challenge(fclient, uuid.uuid4(), bad)
    assert r.status_code == 422 and r.json()["detail"] == "bad_riot_id"


async def test_riot_account_used_by_someone_else(fclient, riot, http_routes):
    calls = []

    def taken(request):
        calls.append(json.loads(request.content))
        return 200, True

    http_routes[TAKEN] = taken
    uid = uuid.uuid4()
    r = await challenge(fclient, uid)
    assert r.status_code == 409 and r.json()["detail"] == "riot_used"
    assert calls == [{"p_user": str(uid), "p_puuid": PUUID}]


@pytest.mark.parametrize("reason,status", [("email_not_confirmed", 403), ("email_blocked", 403), ("banned", 403),
                                           ("riot_used", 409), ("full", 409), ("no_account", 403)])
async def test_supabase_refusals_reach_the_app(fclient, riot, http_routes, reason, status):
    http_routes[CLAIM] = (200, {"ok": False, "reason": reason})
    uid = uuid.uuid4()
    riot["icon"] = (await challenge(fclient, uid)).json()["icon_id"]
    r = await fclient.post("/api/v1/founder/verify", headers=auth(uid))
    assert r.status_code == status and r.json()["detail"] == reason


async def test_supabase_down_fails_closed(fclient, riot, http_routes):
    http_routes[CLAIM] = (500, {"message": "boom"})
    uid = uuid.uuid4()
    riot["icon"] = (await challenge(fclient, uid)).json()["icon_id"]
    r = await fclient.post("/api/v1/founder/verify", headers=auth(uid))
    assert r.status_code == 503 and r.json()["detail"] == "founder_unavailable"


async def test_attempts_are_limited(fclient, riot, settings):
    settings.founder_attempts_per_hour = 3
    uid = uuid.uuid4()
    for _ in range(3):
        assert (await challenge(fclient, uid)).status_code == 200
    r = await challenge(fclient, uid)
    assert r.status_code == 429 and r.json()["detail"] == "too_many_attempts"
    assert int(r.headers["retry-after"]) >= 60
    # Another player is not affected.
    assert (await challenge(fclient, uuid.uuid4())).status_code == 200


async def test_without_service_key_nothing_can_be_claimed(fclient, riot, settings):
    settings.supabase_service_role_key = None
    r = await challenge(fclient, uuid.uuid4())
    assert r.status_code == 503 and r.json()["detail"] == "founder_unavailable"


async def test_riot_rate_limit_is_reported(fclient, http_routes):
    http_routes[ACCOUNT] = (429, {})
    r = await challenge(fclient, uuid.uuid4())
    assert r.status_code == 503 and r.json()["detail"] == "riot_busy"


def test_pick_icon_never_returns_the_current_one():
    for current in range(0, 29):
        assert all(founder.pick_icon(current) != current for _ in range(50))


# --- founder Premium for the paywall --------------------------------------------------------------

def pro_route(http_routes, until: str | None, calls: list | None = None):
    def handler(request):
        if calls is not None:
            calls.append(request)
        return 200, ([{"pro_until": until}] if until else [])

    http_routes[CLAIMS] = handler


async def test_founder_month_counts_as_premium(settings, http_routes, http_client):
    calls: list = []
    pro_route(http_routes, (datetime.now(UTC) + timedelta(days=12)).isoformat(), calls)
    uid = uuid.uuid4()
    redis = FakeAsyncRedis(decode_responses=True)
    assert await founder.has_founder_pro(uid, settings, redis, http_client) is True
    assert await founder.has_founder_pro(uid, settings, redis, http_client) is True
    assert len(calls) == 1  # cached
    assert calls[0].url.params["user_id"] == f"eq.{uid}" and calls[0].url.params["select"] == "pro_until"


async def test_expired_founder_month_is_not_premium(settings, http_routes, http_client):
    pro_route(http_routes, (datetime.now(UTC) - timedelta(minutes=1)).isoformat())
    assert await founder.has_founder_pro(uuid.uuid4(), settings, FakeAsyncRedis(decode_responses=True), http_client) is False


async def test_not_a_founder(settings, http_routes, http_client):
    pro_route(http_routes, None)
    assert await founder.has_founder_pro(uuid.uuid4(), settings, FakeAsyncRedis(decode_responses=True), http_client) is False


async def test_founder_lookup_error_fails_closed(settings, http_routes, http_client):
    http_routes[CLAIMS] = (500, {"message": "boom"})
    assert await founder.has_founder_pro(uuid.uuid4(), settings, FakeAsyncRedis(decode_responses=True), http_client) is False


async def test_claim_clears_the_cached_answer(fclient, riot, claims, http_routes):
    uid = uuid.uuid4()
    redis = fclient.app.state.redis
    pro_route(http_routes, None)
    settings = fclient.app.state.settings
    assert await founder.has_founder_pro(uid, settings, redis, fclient.app.state.http) is False
    riot["icon"] = (await challenge(fclient, uid)).json()["icon_id"]
    assert (await fclient.post("/api/v1/founder/verify", headers=auth(uid))).status_code == 200
    pro_route(http_routes, (datetime.now(UTC) + timedelta(days=30)).isoformat())
    assert await founder.has_founder_pro(uid, settings, redis, fclient.app.state.http) is True


async def test_paywall_lets_an_active_founder_through(settings, http_routes, http_client, monkeypatch):
    """PaywallMiddleware with a free stored package: the founder month opens a paywalled route."""
    from fastapi import Request

    from app import access
    from app.cache import SubscriptionStatus
    from app.entitlements import Entitlements
    from app.models import SubscriptionTier
    from app.paywall import PaywallMiddleware

    async def free_status(*_a, **_k):
        return SubscriptionStatus(tier=SubscriptionTier.free, expires_at=None)

    monkeypatch.setattr(access, "get_subscription", free_status)
    http_routes[f"{SUPA_HOST}/rest/v1/user_flags"] = (200, [])
    founders: dict[str, str] = {}
    http_routes[CLAIMS] = lambda r: (200, [{"pro_until": founders[k]} for k in founders
                                           if r.url.params.get("user_id") == f"eq.{k}"])

    app = FastAPI()
    app.state.settings = settings
    app.state.redis = FakeAsyncRedis(decode_responses=True)
    app.state.http = http_client
    app.state.sessionmaker = None
    app.state.entitlements = Entitlements()
    app.add_middleware(PaywallMiddleware)

    @app.get("/api/v1/coach/x")
    async def x(request: Request):
        return {"tier": request.state.subscription_tier.value}

    member, stranger, lapsed = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    founders[str(member)] = (datetime.now(UTC) + timedelta(days=10)).isoformat()
    founders[str(lapsed)] = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        r = await c.get("/api/v1/coach/x", headers=auth(member))
        assert r.status_code == 200 and r.json() == {"tier": "premium"}
        assert (await c.get("/api/v1/coach/x", headers=auth(stranger))).status_code == 402
        assert (await c.get("/api/v1/coach/x", headers=auth(lapsed))).status_code == 402
