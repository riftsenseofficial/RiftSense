"""v2.8.0 VALORANT service: preview data shapes, stability and the Riot fallback (no DB needed)."""

from datetime import UTC, datetime

import httpx
import pytest

from app.services.valorant import (
    AGENTS,
    MAPS,
    NullTacticalAdvisor,
    PreviewProvider,
    RiotProvider,
    make_provider,
    preview_agent_stats,
    preview_leaderboard,
    preview_profile,
)


def test_agent_stats_cover_every_agent_and_are_stable():
    a = preview_agent_stats("all", "all")
    b = preview_agent_stats("all", "all")
    assert a == b
    assert {r["agentId"] for r in a["rows"]} == set(AGENTS)
    assert abs(sum(r["pickRate"] for r in a["rows"]) - 100) < 1.5
    for r in a["rows"]:
        assert 40 < r["winRate"] < 60
        assert r["tier"] in {"S", "A", "B", "C", "D"}
        assert r["kda"] >= r["kd"]
    assert a["source"] == "preview"


def test_map_filter_favours_map_specialists():
    breeze = {r["agentId"]: r for r in preview_agent_stats("all", "breeze")["rows"]}
    overall = {r["agentId"]: r for r in preview_agent_stats("all", "all")["rows"]}
    assert breeze["viper"]["pickRate"] > overall["viper"]["pickRate"]


def test_leaderboard_is_sorted_and_unique():
    lb = preview_leaderboard("eu")
    ratings = [p["rating"] for p in lb["players"]]
    assert ratings == sorted(ratings, reverse=True)
    names = [p["gameName"] for p in lb["players"]]
    assert len(names) == len(set(names)) == 200
    assert lb["players"][0]["position"] == 1


def test_profile_aggregates_match_its_matches():
    now = datetime(2026, 12, 15, 12, tzinfo=UTC)
    p = preview_profile("Tester", "EUW", now=now)
    assert p == preview_profile("Tester", "EUW", now=now)
    ranked = [m for m in p["matches"] if m["mode"] != "deathmatch"]
    assert p["overview"]["matches"] == len(ranked)
    assert sum(a["matches"] for a in p["agents"]) == len(ranked)
    assert sum(m["matches"] for m in p["maps"]) == len(ranked)
    assert {m["mapId"] for m in p["maps"]} <= set(MAPS)
    hd = p["hitDistribution"]
    assert abs(hd["head"] + hd["body"] + hd["legs"] - 100) < 0.2
    assert p["weapons"][0]["kills"] >= p["weapons"][-1]["kills"]


def test_provider_without_key_is_preview():
    assert isinstance(make_provider(None, None), PreviewProvider)
    assert make_provider(None, None).source == "preview"


@pytest.mark.asyncio
async def test_riot_leaderboard_falls_back_to_preview_on_error():
    transport = httpx.MockTransport(lambda req: httpx.Response(403, json={"status": {"message": "Forbidden"}}))
    async with httpx.AsyncClient(transport=transport) as http:
        lb = await RiotProvider(http, "RGAPI-test").leaderboard("eu", "Current act")
    assert lb["source"] == "preview"
    assert len(lb["players"]) == 200


@pytest.mark.asyncio
async def test_riot_leaderboard_maps_val_ranked_v1():
    def handler(req: httpx.Request) -> httpx.Response:
        assert req.headers["X-Riot-Token"] == "RGAPI-test"
        if req.url.path.endswith("/contents"):
            return httpx.Response(200, json={"acts": [{"id": "old", "type": "act", "isActive": False}, {"id": "act-1", "type": "act", "isActive": True}]})
        assert req.url.path.endswith("/leaderboards/by-act/act-1")
        return httpx.Response(200, json={"players": [
            {"leaderboardRank": 1, "gameName": "Alpha", "tagLine": "EUW", "rankedRating": 1100, "numberOfWins": 150, "competitiveTier": 27},
        ]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        lb = await RiotProvider(http, "RGAPI-test").leaderboard("eu", "Current act")
    assert lb["source"] == "riot"
    assert lb["players"][0]["gameName"] == "Alpha"
    assert lb["players"][0]["rating"] == 1100


@pytest.mark.asyncio
async def test_tactical_advisor_extension_point_is_off_by_default():
    plan = await NullTacticalAdvisor().plan("sova", "ascent", "attack")
    assert plan["available"] is False
