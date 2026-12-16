"""v2.9.0 VALORANT match sampler and real agent statistics (needs the test database)."""

import pytest

from app.services.valorant_collector import Catalog, ValorantApi, ValorantCollector, app_id, parse_val_match

EU = "eu.api.riotgames.com"
JETT, SOVA, OMEN, SAGE, KAYO = "add6443a-41bd-e414-f6ad-e58d267f4e95", "320b2a48-4d9b-a075-30f1-1f93a9b638fa", \
    "8e253930-4c05-31dd-1b6c-968525494517", "569fdd95-4d10-43ab-ca70-79becc718b46", "601dbbe7-43ce-be57-2a40-4abd24953621"
ASCENT = "/Game/Maps/Ascent/Ascent"
CONTENT = {
    "characters": [{"id": JETT.upper(), "name": "Jett"}, {"id": SOVA, "name": "Sova"}, {"id": OMEN, "name": "Omen"},
                   {"id": SAGE, "name": "Sage"}, {"id": KAYO, "name": "KAY/O"}],
    "maps": [{"id": "7eaecc1b", "name": "Ascent", "assetPath": ASCENT}],
    "acts": [{"id": "act-1", "name": "V26: ACT VI", "isActive": True, "type": "act"}],
}


def match(mid: str, *, red_wins: bool = True, rounds: int = 22, queue: str = "competitive", tier: int = 18) -> dict:
    agents = [JETT, SOVA, OMEN, SAGE, KAYO]
    players = []
    for team in ("Red", "Blue"):
        for i, agent in enumerate(agents):
            players.append({
                "puuid": f"{mid}-{team}-{i}", "gameName": "Someone", "tagLine": "EUW", "teamId": team,
                "characterId": agent, "competitiveTier": 27 if (team == "Red" and i == 0) else tier,
                "stats": {"score": 4400, "roundsPlayed": rounds, "kills": 20, "deaths": 10, "assists": 5},
            })
    hit = [{"puuid": p["puuid"], "damage": [{"receiver": "x", "damage": 150, "headshots": 1, "bodyshots": 3, "legshots": 0}]}
           for p in players]
    return {
        "matchInfo": {"matchId": mid, "mapId": ASCENT, "queueId": queue, "isCompleted": True, "seasonId": "ACT-1",
                      "gameStartMillis": 1_765_800_000_000, "gameLengthMillis": 2_400_000},
        "players": players,
        "teams": [{"teamId": "Red", "won": red_wins, "roundsPlayed": rounds, "roundsWon": 13 if red_wins else rounds - 13},
                  {"teamId": "Blue", "won": not red_wins, "roundsPlayed": rounds, "roundsWon": rounds - 13 if red_wins else 13}],
        "roundResults": [{"playerStats": hit}] * rounds,
    }


def test_app_ids():
    assert app_id("KAY/O") == "kayo"
    assert app_id("Ascent") == "ascent"


def test_parse_keeps_facts_and_drops_identities():
    game, picks = parse_val_match(match("m1"), "eu", Catalog(CONTENT))
    assert game["map_id"] == "ascent" and game["act_id"] == "act-1" and game["rounds"] == 22
    assert len(picks) == 10
    assert {p["agent"] for p in picks} == {"jett", "sova", "omen", "sage", "kayo"}
    assert sum(p["won"] for p in picks) == 5
    assert picks[0]["damage"] == 150 * 22 and picks[0]["headshots"] == 22
    assert all("puuid" not in p and "gameName" not in p for p in picks)


@pytest.mark.parametrize("kwargs", [{"queue": "unrated"}, {"rounds": 8}])
def test_parse_skips_other_queues_and_remakes(kwargs):
    assert parse_val_match(match("m1", **kwargs), "eu", Catalog(CONTENT)) is None


def test_parse_skips_unknown_agents():
    m = match("m1")
    m["players"][0]["characterId"] = "new-agent"
    assert parse_val_match(m, "eu", Catalog(CONTENT)) is None


async def test_collector_and_real_agent_stats(app, client, settings, http_routes):
    settings.valorant_request_interval = 0
    settings.valorant_api_key = "RGAPI-val"
    settings.valorant_min_matches = 3
    http_routes[f"{EU}/val/content/v1/contents"] = (200, CONTENT)
    http_routes[f"{EU}/val/match/v1/recent-matches/by-queue/competitive"] = (200, {"currentTime": 1, "matchIds": ["m1", "m2", "m3", "m4"]})
    http_routes[f"{EU}/val/match/v1/matches/m1"] = (200, match("m1", red_wins=True))
    http_routes[f"{EU}/val/match/v1/matches/m2"] = (200, match("m2", red_wins=True))
    http_routes[f"{EU}/val/match/v1/matches/m3"] = (200, match("m3", red_wins=False))
    http_routes[f"{EU}/val/match/v1/matches/m4"] = (200, match("m4", rounds=5))  # remake: ignored

    st = app.state
    collector = ValorantCollector(settings, ValorantApi(st.http, "RGAPI-val"), st.redis, st.sessionmaker)
    assert await collector.run_cycle() == 3
    assert await collector.run_cycle() == 0  # same recent matches again: nothing new

    r = await client.get("/api/v1/valorant/agents/stats")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["source"] == "riot"
    assert data["matches"] == 3
    assert data["patch"] == "V26: ACT VI"
    rows = {row["agentId"]: row for row in data["rows"]}
    assert set(rows) == {"jett", "sova", "omen", "sage", "kayo"}
    assert rows["jett"]["pickRate"] == 20.0
    assert rows["jett"]["winRate"] == 50.0  # one Jett per team, each team won some
    assert rows["sova"]["avgScore"] == 200  # 4400 / 22
    assert rows["sova"]["avgDamage"] == 150
    assert rows["sova"]["headshot"] == 25.0
    assert rows["sova"]["kd"] == 2.0 and rows["sova"]["kda"] == 2.5

    # Rank filter: only the Radiant Jett on the red team, which won 2 of 3.
    radiant = (await client.get("/api/v1/valorant/agents/stats", params={"rank": "immortal+"})).json()
    assert radiant["source"] == "riot" and radiant["matches"] == 3
    assert [row["agentId"] for row in radiant["rows"]] == ["jett"]
    assert radiant["rows"][0]["winRate"] == 66.7
    status = (await client.get("/api/v1/valorant/status")).json()
    assert status["collector"]["stored_since_start"] == 3


async def test_agent_stats_stay_preview_until_enough_matches(client, settings):
    settings.valorant_api_key = "RGAPI-val"
    settings.valorant_min_matches = 50
    data = (await client.get("/api/v1/valorant/agents/stats")).json()
    assert data["source"] == "preview"
