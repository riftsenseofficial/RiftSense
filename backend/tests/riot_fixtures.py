"""Small, realistic Riot API / Data Dragon payloads for tests."""

DD = "ddragon.leagueoflegends.com"
VERSION = "16.23.1"
CHAMPS = {"Ahri": "103", "Zed": "238", "Yasuo": "157", "Lux": "99", "Jinx": "222", "LeeSin": "64",
          "Garen": "86", "Thresh": "412", "Darius": "122", "Ezreal": "81"}
TAGS = {"Ahri": (["Mage", "Assassin"], 550), "Zed": (["Assassin"], 125), "Yasuo": (["Fighter", "Assassin"], 175),
        "Lux": (["Mage", "Support"], 550), "Jinx": (["Marksman"], 525), "LeeSin": (["Fighter", "Assassin"], 125),
        "Garen": (["Fighter", "Tank"], 175), "Thresh": (["Support", "Tank"], 450), "Darius": (["Fighter", "Tank"], 175),
        "Ezreal": (["Marksman", "Mage"], 550)}


def ddragon_routes() -> dict:
    return {
        f"{DD}/api/versions.json": (200, [VERSION, "16.22.1"]),
        f"{DD}/cdn/{VERSION}/data/en_US/champion.json": (
            200, {"data": {n: {"id": n, "key": k, "name": n, "tags": TAGS[n][0], "stats": {"attackrange": TAGS[n][1]}}
                       for n, k in CHAMPS.items()}}),
        f"{DD}/cdn/{VERSION}/data/en_US/item.json": (
            200, {"data": {"3157": {"name": "Zhonya's Hourglass"}, "3020": {"name": "Sorcerer's Shoes"},
                           "3089": {"name": "Rabadon's Deathcap"}, "6655": {"name": "Luden's Companion"}}}),
        f"{DD}/cdn/{VERSION}/data/en_US/runesReforged.json": (200, [
            {"id": 8100, "name": "Domination", "slots": [{"runes": [{"id": 8112, "name": "Electrocute"}]},
                                                         {"runes": [{"id": 8143, "name": "Sudden Impact"}]}]},
            {"id": 8200, "name": "Sorcery", "slots": [{"runes": [{"id": 8229, "name": "Arcane Comet"}]},
                                                      {"runes": [{"id": 8226, "name": "Manaflow Band"}]}]},
            {"id": 8000, "name": "Precision", "slots": [{"runes": [{"id": 8010, "name": "Conqueror"}]}]},
        ]),
        f"{DD}/cdn/{VERSION}/data/en_US/summoner.json": (200, {"data": {
            "SummonerFlash": {"key": "4", "name": "Flash"}, "SummonerDot": {"key": "14", "name": "Ignite"},
            "SummonerTeleport": {"key": "12", "name": "Teleport"}, "SummonerExhaust": {"key": "3", "name": "Exhaust"},
            "SummonerBarrier": {"key": "21", "name": "Barrier"}}}),
    }


def account_route(puuid: str, name="Me", tag="EUW") -> dict:
    return {f"europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/{name}/{tag}":
            (200, {"puuid": puuid, "gameName": name, "tagLine": tag})}


def participant(pid, puuid, champ, team, pos, win, *, k=5, d=5, a=5, cs=200, vision=20, items=(3020,)):
    p = {"participantId": pid, "puuid": puuid, "championName": champ, "teamId": team, "teamPosition": pos,
         "win": win, "kills": k, "deaths": d, "assists": a, "totalMinionsKilled": cs, "neutralMinionsKilled": 0,
         "visionScore": vision, "goldEarned": 10000}
    for i in range(7):
        p[f"item{i}"] = items[i] if i < len(items) else 0
    return p
