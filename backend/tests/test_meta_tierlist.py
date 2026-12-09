from app.services.meta_collector import MetaCollector, parse_match, patch_of
from app.services.tierlist import display_patch, tier_for
from tests.riot_fixtures import CHAMPS, ddragon_routes, participant

EUW = "euw1.api.riotgames.com"
EU = "europe.api.riotgames.com"
POS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]
BLUE = ["Garen", "LeeSin", "Ahri", "Jinx", "Thresh"]
RED = ["Darius", "Zed", "Lux", "Ezreal", "Yasuo"]


PERKS = {"statPerks": {"offense": 5008, "flex": 5008, "defense": 5011},
         "styles": [{"style": 8100, "selections": [{"perk": 8112}, {"perk": 8143}, {"perk": 8138}, {"perk": 8106}]},
                    {"style": 8200, "selections": [{"perk": 8226}, {"perk": 8210}]}]}


def match(mid, *, blue_win=True, version="16.23.735.1", duration=1800, queue=420, bans=(157, 238)):
    parts = []
    for i, (champ, pos) in enumerate(zip(BLUE, POS)):
        p = participant(i + 1, f"b{i}", champ, 100, pos, blue_win, items=(3020, 6655, 3089))
        p["championId"] = int(CHAMPS[champ])
        p.update(summoner1Id=4, summoner2Id=14, perks=PERKS)
        parts.append(p)
    for i, (champ, pos) in enumerate(zip(RED, POS)):
        p = participant(i + 6, f"r{i}", champ, 200, pos, not blue_win)
        p["championId"] = int(CHAMPS[champ])
        p.update(summoner1Id=12, summoner2Id=4)
        parts.append(p)
    return {
        "metadata": {"matchId": mid},
        "info": {
            "gameVersion": version, "gameDuration": duration, "queueId": queue,
            "gameEndTimestamp": 1795800000000, "participants": parts,
            "teams": [{"teamId": 100, "bans": [{"championId": b} for b in bans]},
                      {"teamId": 200, "bans": [{"championId": -1}]}],
        },
    }


CHAMP_IDS = {int(k): n for n, k in CHAMPS.items()}


def test_patch_helpers():
    assert patch_of("16.23.735.1234") == "16.23"
    assert patch_of("garbage") is None
    assert display_patch("16.23") == "26.23"
    assert display_patch("26.1") == "26.1"
    assert tier_for(0, 20) == "S+" and tier_for(2, 20) == "S" and tier_for(6, 20) == "A"
    assert tier_for(11, 20) == "B" and tier_for(15, 20) == "C" and tier_for(19, 20) == "D"


def test_parse_match_skips_remakes_and_other_queues():
    game, picks = parse_match(match("EUW1_1"), "euw1", CHAMP_IDS)
    assert game["patch"] == "16.23" and game["bans"] == [157, 238]
    assert {p["role"] for p in picks} == set(POS) and len(picks) == 10
    assert sum(p["win"] for p in picks) == 5
    assert parse_match(match("EUW1_2", duration=200), "euw1", CHAMP_IDS) is None
    assert parse_match(match("EUW1_3", queue=450), "euw1", CHAMP_IDS) is None
    ahri = next(p for p in picks if p["champion"] == "Ahri")
    assert ahri["spells"] == [4, 14] and ahri["primary_style"] == 8100 and ahri["sub_style"] == 8200
    assert ahri["perks"] == [8112, 8143, 8138, 8106, 8226, 8210, 5008, 5008, 5011]
    assert ahri["items"] == [3020, 6655, 3089]
    lux = next(p for p in picks if p["champion"] == "Lux")
    assert lux["perks"] == [] and lux["items"] == [3020]


MODES = {"ranked": [420], "aram": [450], "arena": [1700], "arena_3v3": []}


def test_parse_match_other_modes():
    game, picks = parse_match(match("EUW1_4", queue=450), "euw1", CHAMP_IDS, MODES)
    assert game["queue_id"] == 450 and {p["role"] for p in picks} == {"ALL"} and sum(p["win"] for p in picks) == 5
    arena = match("EUW1_5", queue=1700)
    for i, p in enumerate(arena["info"]["participants"]):
        p["placement"] = i // 2 + 1  # 5 duos here: places 1..5, top half (<= 2.5) wins
    _, picks = parse_match(arena, "euw1", CHAMP_IDS, MODES)
    assert [p["win"] for p in picks] == [True] * 4 + [False] * 6
    assert parse_match(match("EUW1_6", queue=900), "euw1", CHAMP_IDS, MODES) is None


async def test_collector_and_tierlist(app, client, settings, http_routes):
    settings.meta_platforms = ["euw1"]
    settings.meta_players_per_cycle = 2
    settings.meta_request_interval = 0
    settings.meta_tier_min_games = 3
    settings.meta_sample_ok = 100
    http_routes.update(ddragon_routes())
    http_routes[f"{EUW}/lol/league/v4/challengerleagues/by-queue/RANKED_SOLO_5x5"] = (
        200, {"entries": [{"puuid": "p1", "leaguePoints": 1500}, {"puuid": "p2", "leaguePoints": 1400}]})
    # Grandmaster ladder missing: skipped.
    ids = {"p1": ["EUW1_10", "EUW1_11", "EUW1_12"], "p2": ["EUW1_12", "EUW1_13", "EUW1_14"]}
    for puuid, mids in ids.items():
        http_routes[f"{EU}/lol/match/v5/matches/by-puuid/{puuid}/ids"] = (200, mids)
    # Blue wins 4 of 5 games; one game is a remake and must be ignored.
    for n, mid in enumerate(["EUW1_10", "EUW1_11", "EUW1_12", "EUW1_13"]):
        http_routes[f"{EU}/lol/match/v5/matches/{mid}"] = (200, match(mid, blue_win=n != 3))
    http_routes[f"{EU}/lol/match/v5/matches/EUW1_14"] = (200, match("EUW1_14", duration=120))

    st = app.state
    collector = MetaCollector(settings, st.riot, st.ddragon, st.redis, st.sessionmaker)
    assert await collector.run_cycle() == 4
    assert await collector.run_cycle() == 0  # same players again (2-player ladder), nothing new

    r = await client.get("/api/v1/meta/tierlist")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["patch"] == "16.23" and body["display_patch"] == "26.23"
    assert body["games"] == 4 and body["platforms"] == ["euw1"] and body["sample_ok"] is False
    mid = body["roles"]["MIDDLE"]
    assert [e["champion"] for e in mid] == ["Ahri", "Lux"]
    ahri = mid[0]
    assert ahri["tier"] == "S+" and ahri["games"] == 4 and ahri["wins"] == 3 and ahri["win_rate"] == 0.75
    assert ahri["pick_rate"] == 1.0
    yasuo = body["roles"]["UTILITY"][1] if body["roles"]["UTILITY"][0]["champion"] == "Thresh" else None
    assert yasuo and yasuo["champion"] == "Yasuo" and yasuo["ban_rate"] == 1.0
    assert body["champion_roles"]["Ahri"] == ["MIDDLE"]

    only = (await client.get("/api/v1/meta/tierlist", params={"role": "TOP"})).json()
    assert list(only["roles"]) == ["TOP"]

    # Real build stats of Ahri mid from the same games (min 3 games).
    settings.meta_build_min_games = 3
    b = (await client.get("/api/v1/meta/builds", params={"champion_key": CHAMPS["Ahri"], "role": "MIDDLE"})).json()
    assert b["games"] == 4 and b["wins"] == 3
    assert b["spells"][0]["ids"] == [4, 14] and b["spells"][0]["games"] == 4
    assert b["runes"][0]["perks"][0] == 8112 and b["runes"][0]["primary_style"] == 8100
    assert {i["id"] for i in b["items"]} == {3020, 6655, 3089}

    # v2.4.0 smart items: Bayesian delta vs Ahri's base win rate (3/4), threat matrix from the draft.
    smart = (await client.post("/api/v1/meta/smart-items", json={
        "champion_key": CHAMPS["Ahri"], "role": "MIDDLE",
        "enemy": {"picked": 5, "ad_share": 30, "ap_share": 70, "burst": 2}})).json()
    assert smart["layer"] == "draft" and smart["base_win_rate"] == 0.75 and smart["games"] == 4
    assert {i["id"] for i in smart["items"]} == {3020, 6655, 3089}
    assert all(abs(i["delta"]) < 1e-9 for i in smart["items"])  # every item was in every game
    assert len(smart["next_two"]) == 2 and "pp WR vs base" in smart["next_two"][0]["reason"]
    live = (await client.post("/api/v1/meta/smart-items", json={
        "champion_key": CHAMPS["Ahri"], "owned": [3020],
        "live": [{"champion": "Zed", "gold": 9000, "kills": 8, "burst": True, "ap_share": 0},
                 {"champion": "Lux", "gold": 3000, "deaths": 4, "ap_share": 100}]})).json()
    assert live["layer"] == "live" and live["threats"][0]["champion"] == "Zed"
    assert 3020 not in {i["id"] for i in live["items"]}

    # ARAM has no sampled games yet: an empty list for "ALL"; Arena 3v3 has no queue configured.
    aram = (await client.get("/api/v1/meta/tierlist", params={"mode": "aram"})).json()
    assert aram["mode"] == "aram" and aram["games"] == 0 and list(aram["roles"]) == ["ALL"] and aram["available"]
    a3 = (await client.get("/api/v1/meta/tierlist", params={"mode": "arena_3v3"})).json()
    assert a3["available"] is False
    modes = (await client.get("/api/v1/meta/modes")).json()["modes"]
    assert {m["id"]: m["available"] for m in modes}["arena_3v3"] is False

    status = (await client.get("/api/v1/meta/status")).json()
    assert status["patches"] == [{"patch": "16.23", "display_patch": "26.23", "games": 4}]


async def test_empty_tierlist(client):
    body = (await client.get("/api/v1/meta/tierlist")).json()
    assert body["games"] == 0 and body["patch"] is None and body["roles"]["TOP"] == []


TIP = {"game": "lol", "patch": "26.23", "name": "Annie", "kind": "champion", "tag": "buff",
       "changes": [{"group": "R - Summon: Tibbers", "attr": "Tibbers Health", "before": "1150 - 3500",
                    "after": "1275 - 4000"}]}


async def test_patch_tip_rules_fallback(client):
    r = await client.post("/api/v1/meta/patch-tip", json=TIP)
    assert r.status_code == 200, r.text
    tip = r.json()
    assert tip["source"] == "rules" and "Annie" in tip["title"]
    assert "Tibbers Health: 1150 - 3500 → 1275 - 4000" in tip["text"]


class FakeLLM:
    def __init__(self):
        self.calls = 0

    async def generate_json(self, **kw):
        self.calls += 1
        assert kw["data"]["name"] == "Annie" and kw["data"]["verdict"] == "buff"
        return {"title": "Tibbers je tenk", "text": "Annie sad bolje drži front sa Tibbersom."}


async def test_patch_tip_gemini_is_cached_and_capped(app, client, settings):
    llm = FakeLLM()
    app.state.llm = llm
    first = (await client.post("/api/v1/meta/patch-tip", json=TIP)).json()
    again = (await client.post("/api/v1/meta/patch-tip", json=TIP)).json()
    assert first == again == {"title": "Tibbers je tenk", "text": "Annie sad bolje drži front sa Tibbersom.",
                              "source": "gemini"}
    assert llm.calls == 1
    settings.meta_tip_daily_limit = 1
    other = {**TIP, "name": "Bard"}
    assert (await client.post("/api/v1/meta/patch-tip", json=other)).json()["source"] == "rules"
    assert llm.calls == 1


async def test_patch_tip_validates_input(client):
    bad = {**TIP, "changes": []}
    assert (await client.post("/api/v1/meta/patch-tip", json=bad)).status_code == 422
    assert (await client.post("/api/v1/meta/patch-tip", json={**TIP, "patch": "x"})).status_code == 422
