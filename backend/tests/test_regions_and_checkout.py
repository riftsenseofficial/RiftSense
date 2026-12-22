import json
import uuid

from tests.conftest import auth, register
from tests.riot_fixtures import account_route, ddragon_routes

SANDBOX = "sandbox-api.paddle.com/transactions"


# ---- multi-region ---------------------------------------------------------

async def test_register_with_platform_and_default(client):
    uid = uuid.uuid4()
    r = await client.post("/api/v1/users/me", json={"riot_id": "Faker#KR1", "platform": "KR"}, headers=auth(uid))
    assert r.status_code == 201 and r.json()["riot_platform"] == "kr"
    other = await register(client)
    assert (await client.get("/api/v1/users/me", headers=auth(other))).json()["riot_platform"] == "euw1"


async def test_register_detects_server_from_riot(client, http_routes):
    http_routes.update(account_route("puuid-na", name="Doublelift", tag="NA1"))
    http_routes["europe.api.riotgames.com/riot/account/v1/region/by-game/lol/by-puuid/puuid-na"] = (
        200, {"puuid": "puuid-na", "game": "lol", "region": "na1"})
    r = await client.post("/api/v1/users/me", json={"riot_id": "Doublelift#NA1"}, headers=auth(uuid.uuid4()))
    assert r.status_code == 201 and r.json()["riot_platform"] == "na1"
    # Riot unavailable -> default server
    r = await client.post("/api/v1/users/me", json={"riot_id": "Ghost#EUW"}, headers=auth(uuid.uuid4()))
    assert r.json()["riot_platform"] == "euw1"


async def test_unknown_platform_rejected(client):
    r = await client.post("/api/v1/users/me", json={"riot_id": "A#B", "platform": "mars1"}, headers=auth(uuid.uuid4()))
    assert r.status_code == 422 and r.json()["detail"] == "unknown_platform"


async def test_regions_list_has_all_main_servers(client):
    regions = {r["platform"]: r["region"] for r in (await client.get("/api/v1/regions")).json()}
    for p in ("euw1", "eun1", "na1", "kr", "br1", "jp1", "la1", "la2", "oc1", "tr1", "ru", "me1", "sg2", "tw2", "vn2"):
        assert p in regions
    assert regions["eun1"] == "europe" and regions["na1"] == "americas" and regions["kr"] == "asia"


async def test_update_me_changes_server_and_riot_id(client, app):
    uid = await register(client, "Old#EUW")
    r = await client.patch("/api/v1/users/me", json={"platform": "eun1", "riot_id": "New#EUNE"}, headers=auth(uid))
    assert r.status_code == 200 and r.json()["riot_platform"] == "eun1" and r.json()["riot_id"] == "New#EUNE"
    assert (await client.patch("/api/v1/users/me", json={"platform": "xx"}, headers=auth(uid))).status_code == 422
    taken = await register(client, "Taken#EUW")
    r = await client.patch("/api/v1/users/me", json={"riot_id": "New#EUNE"}, headers=auth(taken))
    assert r.status_code == 409


async def test_coach_uses_users_saved_server(client, http_routes):
    """Scouting for an EUNE user hits eun1 without the client passing ?platform=."""
    from tests.conftest import set_tier
    uid = uuid.uuid4()
    await client.post("/api/v1/users/me", json={"riot_id": "Me#EUNE", "platform": "eun1"}, headers=auth(uid))
    await set_tier(client, uid, "standard")
    http_routes.update(account_route("puuid-me", tag="EUNE"))
    http_routes.update(ddragon_routes())
    hits = []

    def spectator(req):
        hits.append(req.url.host)
        return 404, {"status": {"message": "not in game"}}

    http_routes["eun1.api.riotgames.com/lol/spectator/v5/active-games/by-summoner/puuid-me"] = spectator
    r = await client.get("/api/v1/coach/scouting", headers=auth(uid))
    assert r.status_code == 404 and hits == ["eun1.api.riotgames.com"]


# ---- paywall plans + checkout ---------------------------------------------

async def test_plans_are_public_and_list_three_packages(client):
    plans = (await client.get("/api/v1/billing/plans")).json()
    assert [p["tier"] for p in plans] == ["basic", "standard", "premium"]
    assert plans[0]["price_label"] == "4,99 € / mjesec"
    assert all(p["available"] is False for p in plans)  # no Paddle API key in tests


async def test_checkout_not_configured(client):
    uid = await register(client)
    r = await client.post("/api/v1/billing/checkout", json={"tier": "basic"}, headers=auth(uid))
    assert r.status_code == 503 and r.json()["detail"] == "paddle_not_configured"


async def test_checkout_creates_paddle_transaction(client, app, http_routes):
    uid = await register(client)
    app.state.settings.paddle_api_key = "pdl_sdbx_apikey_test"
    seen = {}

    def txn(req):
        seen["auth"] = req.headers["authorization"]
        seen["body"] = json.loads(req.content)
        return 201, {"data": {"id": "txn_1", "checkout": {"url": "https://pay.example/checkout?_ptxn=txn_1"}}}

    http_routes[SANDBOX] = txn
    try:
        r = await client.post("/api/v1/billing/checkout", json={"tier": "premium"}, headers=auth(uid))
        assert r.status_code == 200 and r.json()["checkout_url"].endswith("txn_1")
        assert seen["auth"] == "Bearer pdl_sdbx_apikey_test"
        assert seen["body"]["items"] == [{"price_id": "pri_premium", "quantity": 1}]
        assert seen["body"]["custom_data"] == {"user_id": str(uid)}
        assert (await client.get("/api/v1/billing/plans")).json()[2]["available"] is True
        assert (await client.post("/api/v1/billing/checkout", json={"tier": "free"}, headers=auth(uid))).status_code == 422
        http_routes[SANDBOX] = (500, {"error": {}})
        assert (await client.post("/api/v1/billing/checkout", json={"tier": "basic"}, headers=auth(uid))).status_code == 502
    finally:
        app.state.settings.paddle_api_key = None


async def test_checkout_requires_login_but_not_a_riot_id(client):
    assert (await client.post("/api/v1/billing/checkout", json={"tier": "basic"})).status_code == 401
    # No account row yet: it is made on the spot; here Paddle isn't configured, so 503 (not 403).
    r = await client.post("/api/v1/billing/checkout", json={"tier": "basic"}, headers=auth(uuid.uuid4()))
    assert r.status_code == 503 and r.json()["detail"] == "paddle_not_configured"


async def test_cors_for_desktop_app_on_paywall_reply(client):
    r = await client.get("/api/v1/coach/meta/champions", headers={"Origin": "http://tauri.localhost"})
    assert r.status_code == 401 and r.headers["access-control-allow-origin"] == "http://tauri.localhost"
    r = await client.options("/api/v1/coach/postgame", headers={
        "Origin": "http://localhost:1420", "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type"})
    assert r.status_code == 200


# ---- Supabase asymmetric (JWKS) tokens -----------------------------------

async def test_es256_token_verified_with_jwks(client, app, monkeypatch):
    import time

    import jwt as pyjwt
    from cryptography.hazmat.primitives.asymmetric import ec

    from app import auth as auth_mod

    key = ec.generate_private_key(ec.SECP256R1())
    jwk = pyjwt.PyJWK.from_dict({**json.loads(pyjwt.algorithms.ECAlgorithm.to_jwk(key.public_key())), "kid": "k1"})

    class FakeJWKS:
        def get_signing_key_from_jwt(self, token):
            assert pyjwt.get_unverified_header(token)["kid"] == "k1"
            return jwk

    monkeypatch.setattr(auth_mod, "_jwks", lambda url, apikey=None: FakeJWKS())
    uid = uuid.uuid4()
    token = pyjwt.encode({"sub": str(uid), "aud": "authenticated", "exp": int(time.time()) + 600,
                          "iss": "https://proj.supabase.co/auth/v1"}, key,
                         algorithm="ES256", headers={"kid": "k1"})
    hdr = {"Authorization": f"Bearer {token}"}
    # Without SUPABASE_URL an ES256 token is rejected.
    assert (await client.post("/api/v1/users/me", json={"riot_id": "Es#EUW"}, headers=hdr)).status_code == 401
    app.state.settings.supabase_url = "https://proj.supabase.co"
    try:
        assert auth_mod.jwks_url(app.state.settings) == "https://proj.supabase.co/auth/v1/.well-known/jwks.json"
        r = await client.post("/api/v1/users/me", json={"riot_id": "Es#EUW"}, headers=hdr)
        assert r.status_code == 201 and r.json()["user_id"] == str(uid)
        other = ec.generate_private_key(ec.SECP256R1())
        forged = pyjwt.encode({"sub": str(uuid.uuid4()), "aud": "authenticated", "exp": int(time.time()) + 600},
                              other, algorithm="ES256", headers={"kid": "k1"})
        assert (await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {forged}"})).status_code == 401
    finally:
        app.state.settings.supabase_url = None
