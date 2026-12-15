"""FOUNDER 100 free month (founder_claims.pro_until) unlocks the paywall and /users/me (needs Postgres)."""

from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import auth, register

URL = "/api/v1/coach/meta/champions"
SUPA = "https://founder-pw.supabase.co"
HOST = "founder-pw.supabase.co"


@pytest.fixture
def settings(settings):
    settings.supabase_url = SUPA
    settings.supabase_service_role_key = "service-role-test-key"
    return settings


def routes(http_routes, founders: dict[str, datetime]):
    http_routes[f"{HOST}/rest/v1/user_flags"] = (200, [])

    def claims(request):
        uid = request.url.params.get("user_id", "").removeprefix("eq.")
        until = founders.get(uid)
        return 200, ([{"pro_until": until.isoformat()}] if until else [])

    http_routes[f"{HOST}/rest/v1/founder_claims"] = claims


async def test_active_founder_passes_the_paywall(client, http_routes):
    uid = await register(client)
    routes(http_routes, {str(uid): datetime.now(UTC) + timedelta(days=20)})
    assert (await client.get(URL, headers=auth(uid))).status_code == 200
    me = (await client.get("/api/v1/users/me", headers=auth(uid))).json()
    assert me["subscription_tier"] == "premium" and me["has_active_subscription"] is True and me["is_vip"] is False


async def test_expired_founder_is_free_again(client, http_routes):
    uid = await register(client)
    routes(http_routes, {str(uid): datetime.now(UTC) - timedelta(days=1)})
    assert (await client.get(URL, headers=auth(uid))).status_code == 402
    me = (await client.get("/api/v1/users/me", headers=auth(uid))).json()
    assert me["subscription_tier"] == "free"


async def test_other_players_founder_month_does_not_leak(client, http_routes):
    founder = await register(client)
    other = await register(client)
    routes(http_routes, {str(founder): datetime.now(UTC) + timedelta(days=20)})
    assert (await client.get(URL, headers=auth(other))).status_code == 402
