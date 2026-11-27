from datetime import UTC, datetime, timedelta

from app.services.scouting import EnemyScout, build_tips
from tests.conftest import auth, register, set_tier
from tests.riot_fixtures import CHAMPS, account_route, ddragon_routes

URL = "/api/v1/coach/scouting"
P = "euw1.api.riotgames.com"
ME = "puuid-me"
ENEMIES = [("e1", "Zed", "Shadow#EUW"), ("e2", "LeeSin", "Kick#EUW"), ("e3", "Jinx", "Boom#EUW"),
           ("e4", "Thresh", "Hook#EUW"), ("e5", "Garen", "Spin#EUW")]


def game_routes():
    parts = [{"puuid": ME, "teamId": 100, "championId": int(CHAMPS["Ahri"]), "riotId": "Me#EUW"}]
    parts += [{"puuid": f"a{i}", "teamId": 100, "championId": int(CHAMPS["Lux"]), "riotId": f"Ally{i}#EUW"} for i in range(4)]
    parts += [{"puuid": p, "teamId": 200, "championId": int(CHAMPS[c]), "riotId": r} for p, c, r in ENEMIES]
    routes = {f"{P}/lol/spectator/v5/active-games/by-summoner/{ME}": (200, {"gameId": 1, "participants": parts})}
    # Zed main with 420k mastery, Kick on a hot streak, Boom has a bad season.
    routes[f"{P}/lol/champion-mastery/v4/champion-masteries/by-puuid/e1/by-champion/{CHAMPS['Zed']}"] = (
        200, {"championPoints": 420_000})
    for p, _, _ in ENEMIES:
        routes.setdefault(f"{P}/lol/league/v4/entries/by-puuid/{p}", (200, []))
    routes[f"{P}/lol/league/v4/entries/by-puuid/e2"] = (
        200, [{"queueType": "RANKED_SOLO_5x5", "tier": "EMERALD", "rank": "II", "wins": 30, "losses": 20, "hotStreak": True}])
    routes[f"{P}/lol/league/v4/entries/by-puuid/e3"] = (
        200, [{"queueType": "RANKED_SOLO_5x5", "tier": "GOLD", "rank": "I", "wins": 40, "losses": 60, "hotStreak": False}])
    return routes


async def standard_user(client, http_routes, tier="standard"):
    uid = await register(client, "Me#EUW")
    await set_tier(client, uid, tier)
    http_routes.update(ddragon_routes())
    http_routes.update(account_route(ME))
    return uid


async def seed_matchup(client, champion, opponent, wins, games, items=(3020,)):
    uid = await register(client)
    t0 = datetime(2026, 11, 20, tzinfo=UTC)
    for i in range(games):
        g = {"match_id": f"EUW1_{champion}{opponent}{i}", "patch": "16.23", "champion": champion,
             "opponent_champion": opponent, "items": list(items), "win": i < wins, "duration_seconds": 1800,
             "played_at": (t0 + timedelta(minutes=i)).isoformat()}
        assert (await client.post("/api/v1/matches", json=g, headers=auth(uid))).status_code == 201


async def test_basic_tier_cannot_scout(client):
    uid = await register(client)
    await set_tier(client, uid, "basic")
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 403
    assert r.json()["detail"] == {"detail": "upgrade_required", "required": "standard", "tier": "basic"}


async def test_free_tier_blocked_by_paywall(client):
    uid = await register(client)
    assert (await client.get(URL, headers=auth(uid))).status_code == 402


async def test_scouting_returns_three_ranked_tips(client, http_routes):
    uid = await standard_user(client, http_routes, "premium")
    http_routes.update(game_routes())
    await seed_matchup(client, "Ahri", "Zed", wins=3, games=10, items=(3157,))  # 30%: a hard matchup

    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["champion"] == "Ahri"
    assert [e["champion"] for e in body["enemies"]] == ["Zed", "LeeSin", "Jinx", "Thresh", "Garen"]
    zed = body["enemies"][0]
    assert zed["mastery_points"] == 420_000 and zed["matchup_games"] == 10
    tips = body["tips"]
    assert len(tips) == 3
    assert tips[0]["kind"] == "matchup" and "Zed" in tips[0]["text"] and "30%" in tips[0]["text"]
    assert {t["kind"] for t in tips} <= {"matchup", "one_trick", "hot_streak", "item", "weak_link"}
    assert all(len(t["text"]) <= 140 for t in tips)


async def test_puuid_is_cached_on_user(client, http_routes, app):
    uid = await standard_user(client, http_routes)
    http_routes.update(game_routes())
    calls = []
    key = next(iter(account_route(ME)))
    http_routes[key] = lambda req: calls.append(1) or (200, {"puuid": ME})
    await client.get(URL, headers=auth(uid))
    await client.get(URL, headers=auth(uid))
    assert len(calls) == 1


async def test_not_in_game_404(client, http_routes):
    uid = await standard_user(client, http_routes)
    r = await client.get(URL, headers=auth(uid))  # no spectator route -> Riot 404
    assert r.status_code == 404 and r.json()["detail"] == "not_in_game"


async def test_riot_rate_limit_503(client, http_routes):
    uid = await standard_user(client, http_routes)
    http_routes[f"{P}/lol/spectator/v5/active-games/by-summoner/{ME}"] = (429, {})
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 503 and r.json()["detail"] == "riot_rate_limited"


async def test_missing_riot_key_503(client, http_routes, app):
    uid = await standard_user(client, http_routes)
    app.state.riot.api_key = None
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 503 and r.json()["detail"] == "riot_not_configured"


async def test_unknown_platform_422(client, http_routes):
    uid = await standard_user(client, http_routes)
    assert (await client.get(URL, params={"platform": "mars1"}, headers=auth(uid))).status_code == 422


def test_build_tips_falls_back_to_generic():
    tips = build_tips("Ahri", [EnemyScout(riot_id=None, champion="Zed")], {})
    assert len(tips) == 3 and {t.kind for t in tips} == {"objective", "vision", "tempo"}


def test_build_tips_ranking():
    enemies = [
        EnemyScout(riot_id="A#1", champion="Zed", matchup_winrate=0.40, matchup_games=50),
        EnemyScout(riot_id="B#1", champion="Lux", mastery_points=200_000),
        EnemyScout(riot_id="C#1", champion="Jinx", hot_streak=True),
        EnemyScout(riot_id="D#1", champion="Garen", season_winrate=0.44, season_games=80),
    ]
    tips = build_tips("Ahri", enemies, {"Zed": "Zhonya's Hourglass"})
    assert [t.kind for t in tips] == ["matchup", "hot_streak", "item"]
