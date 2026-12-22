"""Player page API (app/services/player_profile.py): same JSON shape as src-tauri/src/riot.rs.

Self-contained (fake Riot over httpx.MockTransport + fakeredis), no database needed.
"""

import json
import httpx
import pytest
from fakeredis import FakeAsyncRedis

from app.riot import RiotClient, RiotError, RiotNotFound, RiotRateLimited
from app.services import player_profile as pp

EU = "europe.api.riotgames.com"
EUW = "euw1.api.riotgames.com"
ME = "puuid-me-0000000000"


def part(pid, puuid, team, win, champ=103, pos="MIDDLE", name="P", tag="EUW"):
    return {
        "participantId": pid, "puuid": puuid, "teamId": team, "win": win, "championId": champ,
        "teamPosition": pos, "riotIdGameName": name, "riotIdTagline": tag, "kills": 3, "deaths": 2,
        "assists": 7, "totalMinionsKilled": 180, "neutralMinionsKilled": 12, "goldEarned": 11000,
        "totalDamageDealtToChampions": 20000, "visionScore": 22, "champLevel": 15, "summoner1Id": 4,
        "summoner2Id": 14, "item0": 6655, "perks": {"styles": [{"style": 8100, "selections": [{"perk": 8112}]},
                                                              {"style": 8200, "selections": []}]},
    }


def game(mid, end):
    parts = [part(1, ME, 100, True, name="Me")] + [part(i, f"p{i}-xxxxxxxxxx", 100 if i <= 5 else 200, i <= 5)
                                                   for i in range(2, 11)]
    return {"metadata": {"matchId": mid},
            "info": {"gameId": int(mid.split("_")[1]), "gameCreation": end - 1800000, "gameDuration": 1800,
                     "gameEndTimestamp": end, "queueId": 420, "gameMode": "CLASSIC", "participants": parts,
                     "teams": [{"teamId": 100, "win": True, "objectives": {"tower": {"kills": 9}}},
                               {"teamId": 200, "win": False, "objectives": {"dragon": {"kills": 2}}}]}}


def riot_with(routes: dict) -> RiotClient:
    def handler(req: httpx.Request) -> httpx.Response:
        hit = routes.get(req.url.host + req.url.path)
        if hit is None:
            return httpx.Response(404, json={})
        return httpx.Response(hit[0], json=hit[1])

    return RiotClient(httpx.AsyncClient(transport=httpx.MockTransport(handler)), "RGAPI-test")


def test_parse_match_shape():
    m = pp.parse_match(game("EUW1_1", 1_800_000_000_000), ME)
    assert m["matchId"] == "EUW1_1" and m["win"] and m["cs"] == 192 and m["lane"] == "MIDDLE"
    assert len(m["players"]) == 10 and m["players"][0]["isMe"] and m["players"][0]["keystone"] == 8112
    assert m["players"][0]["subStyle"] == 8200
    assert m["roster"][0]["name"] == "Me#EUW" and m["teams"][0]["towers"] == 9 and m["teams"][1]["dragons"] == 2
    assert pp.parse_match(game("EUW1_1", 1), "someone-else") is None


def test_parse_timeline():
    t = pp.parse_timeline({"info": {"frames": [{
        "timestamp": 60000,
        "participantFrames": {"1": {"totalGold": 900, "minionsKilled": 8, "jungleMinionsKilled": 0},
                              "6": {"totalGold": 700}},
        "events": [{"type": "CHAMPION_KILL", "timestamp": 61000, "killerId": 6, "victimId": 1},
                   {"type": "BUILDING_KILL", "teamId": 100, "killerId": 7, "buildingType": "TOWER_BUILDING"},
                   {"type": "ITEM_PURCHASED"}],
    }]}}, 1)
    assert t["frames"] == [{"tMs": 60000, "goldBlue": 900, "goldRed": 700, "myGold": 900, "myCs": 8}]
    assert [e["kind"] for e in t["events"]] == ["kill", "building"]
    assert t["events"][0]["teamId"] == 200 and t["events"][1]["teamId"] == 200


async def test_lookup_and_pages():
    routes = {
        f"{EU}/riot/account/v1/accounts/by-riot-id/Me/EUW": (200, {"puuid": ME, "gameName": "Me", "tagLine": "EUW"}),
        f"{EU}/riot/account/v1/region/by-game/lol/by-puuid/{ME}": (200, {"region": "euw1"}),
        f"{EUW}/lol/summoner/v4/summoners/by-puuid/{ME}": (200, {"summonerLevel": 321, "profileIconId": 7}),
        f"{EUW}/lol/league/v4/entries/by-puuid/{ME}": (200, [{"queueType": "RANKED_SOLO_5x5", "tier": "GOLD",
                                                             "rank": "II", "leaguePoints": 40, "wins": 30,
                                                             "losses": 25}]),
        f"{EU}/lol/match/v5/matches/by-puuid/{ME}/ids": (200, ["EUW1_1", "EUW1_2"]),
        f"{EU}/lol/match/v5/matches/EUW1_1": (200, game("EUW1_1", 1_000)),
        f"{EU}/lol/match/v5/matches/EUW1_2": (200, game("EUW1_2", 2_000)),
    }
    riot, redis = riot_with(routes), FakeAsyncRedis(decode_responses=True)
    prof = await pp.lookup(riot, redis, "Me", "EUW", None)
    assert prof["platform"] == "euw1" and prof["summonerLevel"] == 321 and prof["matchesOk"]
    assert prof["ranked"][0] == {"queue": "RANKED_SOLO_5x5", "tier": "GOLD", "division": "II", "leaguePoints": 40,
                                 "wins": 30, "losses": 25}
    assert [m["matchId"] for m in prof["matches"]] == ["EUW1_2", "EUW1_1"]  # newest first

    page = await pp.match_page(riot, redis, ME, "euw1", 20, None, [420])
    assert page["fetched"] == 2 and page["allOk"]
    one = await pp.single_match(riot, redis, "EUW1_1", "p6-xxxxxxxxxx")
    assert one["participantId"] == 6 and not one["win"]


async def test_lookup_not_found():
    with pytest.raises(RiotNotFound):
        await pp.lookup(riot_with({}), FakeAsyncRedis(decode_responses=True), "Nobody", "000", None)


async def test_full_match_has_all_players_without_names_and_survives_a_missing_timeline():
    routes = {f"{EU}/lol/match/v5/matches/EUW1_1": (200, game("EUW1_1", 1_000))}
    out = await pp.full_match(riot_with(routes), FakeAsyncRedis(decode_responses=True), "EUW1_1")
    info = out["match"]["info"]
    assert out["timeline"] is None and len(info["participants"]) == 10 and len(info["teams"]) == 2
    text = json.dumps(out)
    assert ME not in text and "Me" not in text and "puuid" not in text and "riotId" not in text

    frames = {"info": {"frames": [{"timestamp": 0, "participantFrames": {"1": {"totalGold": 500}}, "events": [], "x": 1}]},
              "metadata": {"participants": [ME]}}
    routes[f"{EU}/lol/match/v5/matches/EUW1_1/timeline"] = (200, frames)
    redis = FakeAsyncRedis(decode_responses=True)
    out = await pp.full_match(riot_with(routes), redis, "EUW1_1")
    assert out["timeline"] == {"frames": [{"timestamp": 0, "participantFrames": {"1": {"totalGold": 500}}, "events": []}]}
    # The second request needs no Riot call.
    assert (await pp.full_match(riot_with({}), redis, "EUW1_1")) == out


async def test_full_match_passes_a_riot_limit_on():
    routes = {f"{EU}/lol/match/v5/matches/EUW1_1": (200, game("EUW1_1", 1_000)),
              f"{EU}/lol/match/v5/matches/EUW1_1/timeline": (429, {})}
    with pytest.raises(RiotRateLimited):
        await pp.full_match(riot_with(routes), FakeAsyncRedis(decode_responses=True), "EUW1_1")


def tft_game(match_id: str) -> dict:
    row = {"placement": 3, "level": 8, "gold_left": 4, "last_round": 30, "players_eliminated": 1, "total_damage_to_players": 77,
           "companion": {"x": 1}, "traits": [{"name": "TFT19_A", "num_units": 4, "tier_current": 2, "style": 1}],
           "units": [{"character_id": "TFT19_B", "tier": 2, "itemNames": ["TFT_Item_C"], "rarity": 3}]}
    return {"metadata": {"match_id": match_id, "participants": [ME, "other"]},
            "info": {"game_datetime": 1, "tft_set_number": 19, "queue_id": 1100, "game_version": "16.24", "participants": [
                {**row, "puuid": "other", "riotIdGameName": "Rival", "placement": 1}, {**row, "puuid": ME, "riotIdGameName": "Me"}]}}


def tft_routes() -> dict:
    return {f"{EU}/riot/account/v1/accounts/by-riot-id/Me/EUW": (200, {"puuid": ME}),
            f"{EU}/riot/account/v1/region/by-game/tft/by-puuid/{ME}": (200, {"region": "euw1"}),
            f"{EU}/tft/match/v1/matches/by-puuid/{ME}/ids": (200, ["EUW1_7", "EUW1_8"]),
            f"{EU}/tft/match/v1/matches/EUW1_7": (200, tft_game("EUW1_7"))}


async def test_tft_matches_hold_only_the_players_own_row():
    redis = FakeAsyncRedis(decode_responses=True)
    out = await pp.tft_matches(riot_with(tft_routes()), redis, "Me", "EUW", None, 0, 20)
    assert out["fetched"] == 2 and not out["allOk"] and len(out["matches"]) == 1  # EUW1_8 is missing at Riot
    row, = out["matches"][0]["info"]["participants"]
    assert row["placement"] == 3 and row["total_damage_to_players"] == 77 and row["units"][0]["itemNames"] == ["TFT_Item_C"]
    text = json.dumps([out, [await redis.get(k) for k in await redis.keys("player:tft:*")]])
    assert "other" not in text and "Rival" not in text and "riotId" not in text and "companion" not in text


async def test_tft_matches_without_a_region_or_key():
    routes = tft_routes()
    del routes[f"{EU}/riot/account/v1/region/by-game/tft/by-puuid/{ME}"]
    redis = FakeAsyncRedis(decode_responses=True)
    with pytest.raises(RiotNotFound):
        await pp.tft_matches(riot_with(routes), redis, "Me", "EUW", None, 0, 20)
    assert (await pp.tft_matches(riot_with(routes), redis, "Me", "EUW", "euw1", 0, 20))["platform"] == "euw1"
    routes[f"{EU}/tft/match/v1/matches/by-puuid/{ME}/ids"] = (403, {})
    with pytest.raises(RiotError):
        await pp.tft_matches(riot_with(routes), redis, "Me", "EUW", "euw1", 0, 20)
