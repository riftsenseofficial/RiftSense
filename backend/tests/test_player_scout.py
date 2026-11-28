"""Pre-game scouting for all 10 players: rank, champion stats, badges, positions, jungle ganks, advice."""

from app.services.player_scout import (
    GankProfile, PlayerScout, Seat, apply_history, assign_positions, gank_profile, lane_zone, make_badges,
    rules_advice,
)
from tests.conftest import auth
from tests.riot_fixtures import CHAMPS
from tests.test_scouting import ME, P, standard_user

EU = "europe.api.riotgames.com"
URL = "/api/v1/coach/scouting"
LOBBY = "/api/v1/coach/scouting/lobby"

# (puuid, champion, riot id, team, spells)
PLAYERS = [
    (ME, "Ahri", "Me#EUW", 100, (4, 14)),
    ("a1", "Garen", "Tank#EUW", 100, (4, 12)),
    ("a2", "LeeSin", "Jgl#EUW", 100, (4, 11)),
    ("a3", "Jinx", "Adc#EUW", 100, (4, 7)),
    ("a4", "Thresh", "Sup#EUW", 100, (4, 3)),
    ("e1", "Zed", "Shadow#EUW", 200, (4, 14)),
    ("e2", "Darius", "Axe#EUW", 200, (4, 12)),
    ("e3", "Yasuo", "Wind#EUW", 200, (4, 11)),  # smite: the enemy jungler
    ("e4", "Ezreal", "Blue#EUW", 200, (4, 7)),
    ("e5", "Lux", "Light#EUW", 200, (4, 3)),
]


def history(puuid, champ, pos, wins, *, games=10, k=5, d=5, a=5, other_champ="Garen", on_champ=None):
    """`wins`: list of booleans, newest first (len == games). `on_champ`: games on `champ` (default all)."""
    on_champ = games if on_champ is None else on_champ
    rows = []
    for i in range(games):
        rows.append({"puuid": puuid, "pid": 3, "champ": champ if i < on_champ else other_champ, "team": 100,
                     "pos": pos, "win": wins[i], "k": k, "d": d, "a": a})
    return rows


def match_payload(mid, row):
    p = {"puuid": row["puuid"], "participantId": row["pid"], "championName": row["champ"], "teamId": row["team"],
         "teamPosition": row["pos"], "win": row["win"], "kills": row["k"], "deaths": row["d"], "assists": row["a"]}
    return {"metadata": {"matchId": mid}, "info": {"gameDuration": 1800, "participants": [p]}}


def lobby_routes():
    parts = [{"puuid": p, "teamId": t, "championId": int(CHAMPS[c]), "riotId": r, "spell1Id": s[0], "spell2Id": s[1]}
             for p, c, r, t, s in PLAYERS]
    routes = {f"{P}/lol/spectator/v5/active-games/by-summoner/{ME}": (200, {"gameId": 77, "participants": parts})}
    hist = {
        # Zed one-trick on a 4 game win streak, KDA 6
        "e1": history("e1", "Zed", "MIDDLE", [True] * 4 + [False, True, True, False, True, False], k=8, d=2, a=4),
        # Darius tilted: 4 losses in a row, plays mostly mid -> autofill risk on top
        "e2": history("e2", "Darius", "MIDDLE", [False] * 4 + [True] * 6, on_champ=1, other_champ="Ahri"),
        # Yasuo jungle main
        "e3": history("e3", "Yasuo", "JUNGLE", [True, False] * 5),
        # Ezreal adc, never played Ezreal (first time)
        "e4": history("e4", "Ezreal", "BOTTOM", [False, True] * 5, on_champ=0, other_champ="Jinx"),
        "e5": history("e5", "Lux", "UTILITY", [True, False] * 5),
        ME: history(ME, "Ahri", "MIDDLE", [True, False] * 5),
        # Ally jungler is autofilled (smite, but plays support)
        "a2": history("a2", "LeeSin", "UTILITY", [True, False] * 5, on_champ=0, other_champ="Thresh"),
    }
    for puuid, rows in hist.items():
        ids = [f"EUW1_{puuid}_{i}" for i in range(len(rows))]
        routes[f"{EU}/lol/match/v5/matches/by-puuid/{puuid}/ids"] = (200, ids)
        for mid, row in zip(ids, rows):
            routes[f"{EU}/lol/match/v5/matches/{mid}"] = (200, match_payload(mid, row))
    for puuid, _, _, _, _ in PLAYERS:
        routes.setdefault(f"{P}/lol/league/v4/entries/by-puuid/{puuid}", (200, []))
    routes[f"{P}/lol/league/v4/entries/by-puuid/e1"] = (200, [
        {"queueType": "RANKED_SOLO_5x5", "tier": "DIAMOND", "rank": "II", "leaguePoints": 54, "wins": 80, "losses": 50,
         "hotStreak": True}])
    routes[f"{P}/lol/league/v4/entries/by-puuid/e2"] = (200, [
        {"queueType": "RANKED_SOLO_5x5", "tier": "GOLD", "rank": "IV", "leaguePoints": 3, "wins": 45, "losses": 60}])
    routes[f"{P}/lol/champion-mastery/v4/champion-masteries/by-puuid/e1/by-champion/{CHAMPS['Zed']}"] = (
        200, {"championPoints": 512_000, "championLevel": 42})
    # Yasuo's early takedowns: mostly bot side, first at ~3:20
    for i in range(10):
        mid = f"EUW1_e3_{i}"
        events = [
            {"type": "CHAMPION_KILL", "timestamp": 200_000, "killerId": 3, "victimId": 7, "assistingParticipantIds": [],
             "position": {"x": 12500, "y": 2000}},  # bot lane
            {"type": "CHAMPION_KILL", "timestamp": 400_000, "killerId": 8, "victimId": 9, "assistingParticipantIds": [3],
             "position": {"x": 13000, "y": 4500}},  # bot lane, assist
            {"type": "CHAMPION_KILL", "timestamp": 500_000, "killerId": 3, "victimId": 1, "assistingParticipantIds": [],
             "position": {"x": 1500, "y": 12000}},  # top lane
            {"type": "CHAMPION_KILL", "timestamp": 1_000_000, "killerId": 3, "victimId": 2, "assistingParticipantIds": [],
             "position": {"x": 7000, "y": 7000}},  # after 14:00: ignored
        ]
        routes[f"{EU}/lol/match/v5/matches/{mid}/timeline"] = (200, {"info": {"frames": [{"events": events}]}})
    return routes


def by_champ(team):
    return {p["champion"]: p for p in team}


async def test_scouting_all_ten_players(client, http_routes):
    uid = await standard_user(client, http_routes)
    http_routes.update(lobby_routes())
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["phase"] == "loading" and body["game_id"] == 77 and body["partial"] is False
    assert len(body["my_team"]) == 5 and len(body["enemy_team"]) == 5
    # old fields still there for older app versions
    assert [e["champion"] for e in body["enemies"]] == ["Zed", "Darius", "Yasuo", "Ezreal", "Lux"]

    enemy = by_champ(body["enemy_team"])
    zed = enemy["Zed"]
    assert zed["rank"] == "DIAMOND II" and zed["lp"] == 54 and zed["winrate"] == round(80 / 130, 4)
    assert zed["champion_games"] == 10 and zed["champion_winrate"] == 0.7 and zed["champion_kda"] == 6.0
    assert zed["streak"] == 4 and zed["position"] == "MIDDLE"
    assert {b["id"] for b in zed["badges"]} >= {"otp", "win_streak", "carry"}
    assert enemy["Darius"]["streak"] == -4
    assert "tilt" in {b["id"] for b in enemy["Darius"]["badges"]}
    assert enemy["Ezreal"]["champion_games"] == 0
    assert "first_time" in {b["id"] for b in enemy["Ezreal"]["badges"]}
    # roles: smite -> jungle; the rest from history (Darius plays mid, but Zed owns mid -> top)
    assert enemy["Yasuo"]["position"] == "JUNGLE" and enemy["Yasuo"]["position_source"] == "smite"
    assert enemy["Darius"]["position"] == "TOP"
    assert [p["position"] for p in body["enemy_team"]] == ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]

    gp = enemy["Yasuo"]["gank_profile"]
    assert gp["games"] == 4 and gp["favorite"] == "bot" and gp["bot"] == 8 and gp["top"] == 4
    assert gp["first_gank_seconds"] == 200

    ally = by_champ(body["my_team"])
    assert ally["Ahri"]["is_me"] and not ally["Garen"]["is_me"]
    assert "autofill" in {b["id"] for b in ally["LeeSin"]["badges"]}

    assert zed["threat"] > enemy["Darius"]["threat"]
    kinds = [a["kind"] for a in body["advice"]]
    assert kinds[0] == "lane" and "Zed" in body["advice"][0]["title"]
    assert "jungle" in kinds and "weak_link" in kinds and "ally" in kinds
    jungle = next(a for a in body["advice"] if a["kind"] == "jungle")
    assert "bot" in jungle["text"] and "3:20" in jungle["text"]
    assert all(len(a["text"]) <= 170 for a in body["advice"])
    assert body["advice_source"] == "rules"


async def test_report_and_matches_are_cached(client, http_routes):
    uid = await standard_user(client, http_routes)
    http_routes.update(lobby_routes())
    calls = []
    key = f"{EU}/lol/match/v5/matches/EUW1_e1_0"
    route = http_routes[key]
    http_routes[key] = lambda req: calls.append(1) or route
    assert (await client.get(URL, headers=auth(uid))).status_code == 200
    assert (await client.get(URL, headers=auth(uid))).status_code == 200
    assert calls == [1]


async def test_rate_limit_mid_scout_returns_partial(client, http_routes):
    uid = await standard_user(client, http_routes)
    http_routes.update(lobby_routes())
    for i in range(10):
        http_routes[f"{EU}/lol/match/v5/matches/EUW1_e1_{i}"] = (429, {})
    r = await client.get(URL, headers=auth(uid))
    assert r.status_code == 200
    body = r.json()
    assert body["partial"] is True and len(body["enemy_team"]) == 5


async def test_lobby_endpoint_champ_select(client, http_routes):
    uid = await standard_user(client, http_routes)
    http_routes.update(lobby_routes())
    players = [
        {"team": "ally", "puuid": ME, "riot_id": "Me#EUW", "champion_id": int(CHAMPS["Ahri"]), "position": "middle"},
        {"team": "ally", "puuid": "a2", "riot_id": "Jgl#EUW", "champion_id": int(CHAMPS["LeeSin"]), "position": "JUNGLE"},
        {"team": "ally", "puuid": "a1", "riot_id": "Tank#EUW", "champion_id": 0, "position": "TOP"},
        {"team": "enemy", "champion_id": int(CHAMPS["Zed"])},  # ranked: enemy names are hidden
        {"team": "enemy", "champion_id": 0},
    ]
    r = await client.post(LOBBY, json={"players": players}, headers=auth(uid))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["phase"] == "champ_select" and body["champion"] == "Ahri"
    me = next(p for p in body["my_team"] if p["is_me"])
    assert me["position"] == "MIDDLE" and me["position_source"] == "assigned"
    lee = next(p for p in body["my_team"] if p["champion"] == "LeeSin")
    assert {b["id"] for b in lee["badges"]} >= {"autofill"}
    tank = next(p for p in body["my_team"] if p["riot_id"] == "Tank#EUW")
    assert tank["champion"] is None and tank["position"] == "TOP"
    assert [e["champion"] for e in body["enemy_team"]][:1] == ["Zed"] or "Zed" in [e["champion"] for e in body["enemy_team"]]
    assert body["advice"]  # always some advice


async def test_lobby_requires_standard(client, http_routes):
    from tests.conftest import register, set_tier
    uid = await register(client)
    await set_tier(client, uid, "basic")
    r = await client.post(LOBBY, json={"players": [{"team": "ally"}]}, headers=auth(uid))
    assert r.status_code == 403


async def test_lobby_validates_body(client, http_routes):
    uid = await standard_user(client, http_routes)
    assert (await client.post(LOBBY, json={"players": []}, headers=auth(uid))).status_code == 422
    too_many = [{"team": "ally"}] * 11
    assert (await client.post(LOBBY, json={"players": too_many}, headers=auth(uid))).status_code == 422


async def test_gemini_advice_used_when_valid(client, http_routes, app):
    from tests.test_gemini import FakeLLM
    uid = await standard_user(client, http_routes)
    http_routes.update(lobby_routes())
    app.state.llm = FakeLLM(None, [
        {"kind": "lane", "title": "Zed je OTP", "text": "Igraj sigurno."},
        {"kind": "jungle", "title": "Yasuo ide bot", "text": "Ward bot reku do 3:00."},
        {"kind": "nešto", "title": "Darius tiltuje", "text": "Kazni ga."},
    ])
    body = (await client.get(URL, headers=auth(uid))).json()
    assert body["advice_source"] == "gemini" and body["source"] == "rules"
    assert [a["kind"] for a in body["advice"]] == ["lane", "jungle", "watch"]
    facts = app.state.llm.calls[1]["data"]
    assert len(facts["enemies"]) == 5 and facts["me"]["champion"] == "Ahri"
    yas = next(e for e in facts["enemies"] if e["champion"] == "Yasuo")
    assert yas["gank_profile"]["favorite"] == "bot"


# ---- pure functions ---------------------------------------------------------

def test_lane_zones():
    assert lane_zone(1000, 10000) == "top" and lane_zone(5000, 13500) == "top"
    assert lane_zone(13500, 3000) == "bot" and lane_zone(10000, 1000) == "bot"
    assert lane_zone(7400, 7400) == "mid"
    assert lane_zone(4000, 6500) is None  # blue jungle


def test_streak_and_champion_stats():
    p = PlayerScout(team="enemy", champion="Zed")
    rows = history("x", "Zed", "MIDDLE", [False, False, False, True, True], games=5, on_champ=3, k=3, d=3, a=3)
    matches = [{"players": [r]} for r in rows]
    apply_history(p, "x", matches, "Zed")
    assert p.streak == -3 and p.recent_games == 5 and p.champion_games == 3 and p.champion_wins == 0
    assert p.main_role == "MIDDLE" and p.recent_kda == 2.0


def test_remakes_are_ignored():
    p = PlayerScout(team="enemy", champion="Zed")
    rows = history("x", "Zed", "MIDDLE", [False, True], games=2)
    rows[0]["remake"] = True
    apply_history(p, "x", [{"players": [r]} for r in rows], "Zed")
    assert p.recent_games == 1 and p.streak == 1


def test_assign_positions_prefers_assigned_then_smite_then_history():
    seats = [Seat(team="ally", position="UTILITY"), Seat(team="ally", spells=(4, 11)), Seat(team="ally"),
             Seat(team="ally"), Seat(team="ally")]
    players = [PlayerScout(team="ally") for _ in seats]
    counts = [{"MIDDLE": 9}, {"MIDDLE": 9}, {"MIDDLE": 5, "TOP": 4}, {"BOTTOM": 8}, {"TOP": 1}]
    assign_positions(list(zip(seats, players, counts)))
    assert [p.position for p in players] == ["UTILITY", "JUNGLE", "MIDDLE", "BOTTOM", "TOP"]
    assert [p.position_source for p in players][:2] == ["assigned", "smite"]


def test_gank_profile_needs_two_lane_takedowns_for_a_favorite():
    gp = gank_profile({"m": 1}, {"m": [{"t": 1000, "x": 12000, "y": 1000, "killer": 1, "assists": []}]})
    assert gp.games == 1 and gp.bot == 1 and gp.favorite is None


def test_badges():
    p = PlayerScout(team="enemy", champion="Zed", recent_games=10, champion_games=7, streak=5, recent_kda=4.5,
                    champion_kda=4.2, position="MIDDLE", position_source="history", role_share=1.0)
    assert [b.id for b in make_badges(p)] == ["otp", "win_streak", "carry"]
    q = PlayerScout(team="enemy", champion="Ezreal", recent_games=10, champion_games=0, streak=-3,
                    position="JUNGLE", position_source="smite", role_share=0.0)
    assert [b.id for b in make_badges(q)] == ["tilt", "autofill", "first_time"]
    empty = PlayerScout(team="enemy", champion="Lux")
    assert make_badges(empty) == []


def test_rules_advice_without_data_still_helps():
    lines = rules_advice(None, [], [PlayerScout(team="enemy", champion="Lux")])
    assert [l.kind for l in lines] == ["jungle"]
    jg = PlayerScout(team="enemy", champion="Yasuo", position="JUNGLE",
                     gank_profile=GankProfile(games=3, top=1, bot=5, favorite="bot", favorite_pct=83, first_gank_seconds=185))
    lines = rules_advice(None, [], [jg])
    assert "bot" in lines[0].text and "3:05" in lines[0].text
