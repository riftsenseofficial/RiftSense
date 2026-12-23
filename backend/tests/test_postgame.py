from sqlalchemy import func, select

from app.models import MatchSummary
from tests.conftest import auth, register, set_tier
from tests.riot_fixtures import account_route, ddragon_routes, participant

URL = "/api/v1/coach/postgame"
EU = "europe.api.riotgames.com"
ME = "puuid-me"
MATCH = "EUW1_7000000001"


def match_payload(match_id=MATCH, *, deaths=9, cs=120, vision=5, win=False, items=(3020, 3089)):
    parts = [participant(1, ME, "Ahri", 100, "MIDDLE", win, d=deaths, cs=cs, vision=vision, items=items)]
    parts += [participant(i, f"ally{i}", "Lux", 100, pos, win) for i, pos in zip(range(2, 6), ["TOP", "JUNGLE", "BOTTOM", "UTILITY"])]
    parts += [participant(6, "opp", "Zed", 200, "MIDDLE", not win)]
    parts += [participant(i, f"enemy{i}", "Garen", 200, pos, not win) for i, pos in zip(range(7, 11), ["TOP", "JUNGLE", "BOTTOM", "UTILITY"])]
    return {
        "metadata": {"matchId": match_id},
        "info": {"gameDuration": 1800, "gameVersion": "16.23.712.1234", "queueId": 420,
                 "gameEndTimestamp": 1795700000000, "participants": parts},
    }


def timeline_payload():
    kill = lambda t: {"type": "CHAMPION_KILL", "victimId": 1, "killerId": 6, "timestamp": t}
    frames = [
        {"timestamp": 0, "events": [], "participantFrames": {}},
        {"timestamp": 300_000, "events": [kill(185_000), kill(290_000)], "participantFrames": {}},
        {"timestamp": 600_000, "events": [kill(540_000)],
         "participantFrames": {"1": {"minionsKilled": 38, "jungleMinionsKilled": 2}}},
        {"timestamp": 1_200_000, "events": [
            kill(1_100_000),
            {"type": "ELITE_MONSTER_KILL", "killerTeamId": 200, "monsterType": "DRAGON", "timestamp": 1_130_000},
            {"type": "ELITE_MONSTER_KILL", "killerTeamId": 100, "monsterType": "DRAGON", "timestamp": 1_150_000},
        ], "participantFrames": {}},
    ]
    return {"info": {"participants": [{"participantId": 1, "puuid": ME}], "frames": frames}}


async def user_with(client, http_routes, tier):
    uid = await register(client, "Me#EUW")
    await set_tier(client, uid, tier)
    http_routes.update(ddragon_routes())
    http_routes.update(account_route(ME))
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, match_payload())
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}/timeline"] = (200, timeline_payload())
    return uid


async def test_basic_gets_three_mistakes_without_times(client, http_routes, app):
    uid = await user_with(client, http_routes, "basic")
    r = await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["deep"] is False and body["cs_at_10"] is None
    assert body["benchmarks"]["source"] == "default"
    cats = [m["category"] for m in body["mistakes"]]
    assert len(cats) == 3 and set(cats) <= {"deaths", "objective", "farming", "vision", "build"}
    assert all(m["times_seconds"] == [] for m in body["mistakes"])
    assert not any(":" in m["text"] and "Smrti" in m["text"] for m in body["mistakes"])

    # Written into the player's own memory, one entry per mistake.
    mem = (await client.get("/api/v1/coach/memory/mistakes", headers=auth(uid))).json()
    assert sorted(m["category"] for m in mem) == sorted(cats)
    assert all(m["match_id"] == MATCH and m["champion"] == "Ahri" for m in mem)


async def test_premium_gets_deep_analysis_with_times(client, http_routes):
    uid = await user_with(client, http_routes, "premium")
    # Good vision this game, so deaths, objective deaths and farming are the top 3.
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, match_payload(vision=40))
    body = (await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["deep"] is True and body["cs_at_10"] == 40
    by_cat = {m["category"]: m for m in body["mistakes"]}
    assert by_cat["deaths"]["times_seconds"] == [185, 290, 540, 1100]
    assert "3:05" in by_cat["deaths"]["text"] and "prije 10:00" in by_cat["deaths"]["text"]
    assert set(by_cat) == {"deaths", "objective", "farming"}
    assert "Na 10:00 si imao 40 CS" in by_cat["farming"]["text"]
    assert "18:20" in by_cat["objective"]["text"] and "dragon" in by_cat["objective"]["text"]
    mem = (await client.get("/api/v1/coach/memory/mistakes", headers=auth(uid))).json()
    assert any(m["game_time_seconds"] == 185 for m in mem)


async def test_rerun_does_not_duplicate_memory_or_stats(client, http_routes, app):
    uid = await user_with(client, http_routes, "premium")
    for _ in range(2):
        assert (await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))).status_code == 200
    assert len((await client.get("/api/v1/coach/memory/mistakes", headers=auth(uid))).json()) == 3
    async with app.state.sessionmaker() as s:
        rows = (await s.execute(select(MatchSummary).where(MatchSummary.match_id == MATCH))).scalars().all()
    assert len(rows) == 1
    row = rows[0]
    assert (row.champion, row.opponent_champion, row.role, row.patch) == ("Ahri", "Zed", "MIDDLE", "16.23")
    assert (row.deaths, row.cs, row.vision_score, row.items) == (9, 120, 5, [3020, 3089])


async def test_collective_benchmarks_used_when_enough_games(client, http_routes, app):
    uid = await user_with(client, http_routes, "standard")
    other = await register(client)
    for i in range(3):  # postgame_min_games=3 in tests
        g = {"match_id": f"EUW1_9{i}", "patch": "16.23", "role": "MIDDLE", "champion": "Ahri", "win": True,
             "duration_seconds": 1800, "played_at": "2026-11-20T10:00:00Z", "deaths": 2, "cs": 270, "vision_score": 30,
             "items": [3157]}
        assert (await client.post("/api/v1/matches", json=g, headers=auth(other))).status_code == 201
    body = (await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))).json()
    b = body["benchmarks"]
    assert b["source"] == "collective" and b["games"] == 3
    assert abs(b["cs_per_min"] - 9.0) < 1e-6 and abs(b["deaths"] - 2.0) < 1e-6
    assert body["mistakes"][0]["category"] == "deaths"


async def test_clean_game_has_no_mistakes(client, http_routes):
    uid = await user_with(client, http_routes, "basic")
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, match_payload(deaths=1, cs=250, vision=40, win=True))
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}/timeline"] = (200, {"info": {"participants": [], "frames": []}})
    body = (await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["mistakes"] == []


async def test_player_not_in_match(client, http_routes):
    uid = await user_with(client, http_routes, "basic")
    http_routes.update(account_route("someone-else"))
    r = await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))
    assert r.status_code == 403 and r.json()["detail"] == "player_not_in_match"


async def test_unknown_match_and_bad_id(client, http_routes):
    uid = await user_with(client, http_routes, "basic")
    r = await client.post(URL, json={"match_id": "EUW1_1"}, headers=auth(uid))
    assert r.status_code == 404 and r.json()["detail"] == "match_not_found"
    assert (await client.post(URL, json={"match_id": "../etc"}, headers=auth(uid))).status_code == 422


async def test_free_is_paywalled(client):
    uid = await register(client)
    assert (await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))).status_code == 402


async def test_numeric_game_id_from_client_uses_users_server(client, http_routes):
    uid = await user_with(client, http_routes, "basic")
    r = await client.post(URL, json={"game_id": 7000000001}, headers=auth(uid))
    assert r.status_code == 200 and r.json()["match_id"] == MATCH
    assert (await client.post(URL, json={}, headers=auth(uid))).status_code == 422
    both = {"game_id": 1, "match_id": MATCH}
    assert (await client.post(URL, json=both, headers=auth(uid))).status_code == 422


async def test_a_remake_is_not_remembered(client, http_routes, app):
    uid = await user_with(client, http_routes, "premium")
    match = match_payload()
    for p in match["info"]["participants"]:
        p["gameEndedInEarlySurrender"] = True
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, match)
    r = await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))
    assert r.status_code == 200, r.text
    assert r.json()["mistakes"] == []
    async with app.state.sessionmaker() as s:
        assert await s.scalar(select(func.count()).select_from(MatchSummary)) == 0


async def test_a_match_without_a_timeline_is_still_analysed(client, http_routes):
    uid = await user_with(client, http_routes, "premium")
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}/timeline"] = (404, {})
    r = await client.post(URL, json={"match_id": MATCH}, headers=auth(uid))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["mistakes"] and body["cs_at_10"] is None
