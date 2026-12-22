from datetime import UTC, datetime, timedelta

from app.services.meta import wilson_lower_bound
from tests.conftest import auth, paid_user, register

T0 = datetime(2026, 11, 20, tzinfo=UTC)


def game(match_id, champion, win, *, opponent=None, items=(), patch="26.23", minutes=30, offset=0, role="MIDDLE"):
    return {
        "match_id": match_id,
        "patch": patch,
        "queue_id": 420,
        "role": role,
        "champion": champion,
        "opponent_champion": opponent,
        "items": list(items),
        "win": win,
        "duration_seconds": minutes * 60,
        "played_at": (T0 + timedelta(minutes=offset)).isoformat(),
    }


async def post_games(client, uid, games):
    for g in games:
        r = await client.post("/api/v1/matches", json=g, headers=auth(uid))
        assert r.status_code == 201, r.text


def test_wilson_prefers_large_samples():
    assert wilson_lower_bound(550, 1000) > wilson_lower_bound(3, 3)
    assert wilson_lower_bound(0, 0) == 0.0
    assert 0 <= wilson_lower_bound(5, 10) <= 0.5


async def test_free_user_can_contribute_matches(client):
    uid = await register(client)
    r = await client.post("/api/v1/matches", json=game("EUW1_1", "Ahri", True), headers=auth(uid))
    assert r.status_code == 201 and r.json() == {"stored": True, "duplicate": False}


async def test_duplicate_match_is_ignored(client):
    uid = await register(client)
    await post_games(client, uid, [game("EUW1_1", "Ahri", True)])
    r = await client.post("/api/v1/matches", json=game("EUW1_1", "Ahri", True), headers=auth(uid))
    assert r.status_code == 200 and r.json()["duplicate"] is True


async def test_same_match_from_two_players_counts_twice(client):
    a, b = await register(client), await register(client)
    await post_games(client, a, [game("EUW1_9", "Ahri", True)])
    await post_games(client, b, [game("EUW1_9", "Zed", False)])
    stats = await _champs(client)
    assert {s["champion"] for s in stats} == {"Ahri", "Zed"}


async def test_signed_in_without_riot_id_can_ingest(client):
    import uuid

    r = await client.post("/api/v1/matches", json=game("EUW1_1", "Ahri", True), headers=auth(uuid.uuid4()))
    assert r.status_code == 201


async def test_match_validation(client):
    uid = await register(client)
    bad = [
        {**game("EUW1_1", "Ahri", True), "duration_seconds": 10},
        {**game("EUW1_2", "Ahri", True), "items": [1, 2, 3, 4, 5, 6, 7, 8]},
        {**game("EUW1_3", "Ahri", True), "items": [-1]},
    ]
    for g in bad:
        assert (await client.post("/api/v1/matches", json=g, headers=auth(uid))).status_code == 422


async def _champs(client, **params):
    viewer = await paid_user(client)
    r = await client.get("/api/v1/coach/meta/champions", params=params, headers=auth(viewer))
    assert r.status_code == 200, r.text
    return r.json()


async def test_champion_ranking_uses_latest_patch_and_wilson(client):
    uid = await register(client)
    games = []
    # Ahri 7/10 on the current patch, Zed 2/2 (tiny sample), Yasuo 2/10.
    games += [game(f"EUW1_1{i}", "Ahri", i < 7, offset=i) for i in range(10)]
    games += [game(f"EUW1_2{i}", "Zed", True, offset=20 + i) for i in range(2)]
    games += [game(f"EUW1_3{i}", "Yasuo", i < 2, offset=30 + i) for i in range(10)]
    # Old patch, played earlier: must be ignored by default.
    games += [game(f"EUW1_4{i}", "Yasuo", True, patch="26.22", offset=-1000 + i) for i in range(30)]
    await post_games(client, uid, games)

    stats = await _champs(client)
    assert [s["champion"] for s in stats] == ["Ahri", "Zed", "Yasuo"]
    ahri = stats[0]
    assert ahri["games"] == 10 and ahri["wins"] == 7 and abs(ahri["winrate"] - 0.7) < 1e-9

    old = await _champs(client, patch="26.22")
    assert [s["champion"] for s in old] == ["Yasuo"] and old[0]["games"] == 30


async def test_min_games_filter(client):
    uid = await register(client)
    await post_games(client, uid, [game("EUW1_11", "Ahri", True), game("EUW1_12", "Ahri", False), game("EUW1_21", "Zed", True)])
    stats = await _champs(client, min_games=2)
    assert [s["champion"] for s in stats] == ["Ahri"]


async def test_champion_detail_items_and_matchups(client):
    uid = await register(client)
    games = []
    # Ahri vs Zed: with item 3157 (Zhonya) wins 4/4, without it 0/4.
    games += [game(f"EUW1_2{i}", "Ahri", True, opponent="Zed", items=[3157, 3020, 3157], offset=i) for i in range(4)]
    games += [game(f"EUW1_5{i}", "Ahri", False, opponent="Zed", items=[3020], offset=10 + i) for i in range(4)]
    # Ahri vs Yasuo: 3/4
    games += [game(f"EUW1_3{i}", "Ahri", i < 3, opponent="Yasuo", items=[3020], offset=20 + i) for i in range(4)]
    await post_games(client, uid, games)
    viewer = await paid_user(client, "basic")

    r = await client.get("/api/v1/coach/meta/champions/Ahri", headers=auth(viewer))
    body = r.json()
    assert body["games"] == 12 and body["patch"] == "26.23"
    assert [m["opponent_champion"] for m in body["matchups"]] == ["Yasuo", "Zed"]

    r = await client.get("/api/v1/coach/meta/champions/Ahri", params={"opponent": "Zed"}, headers=auth(viewer))
    body = r.json()
    assert body["games"] == 8 and body["matchups"] == []
    items = {i["item_id"]: i for i in body["best_items"]}
    assert items[3157]["games"] == 4  # doubled Zhonya counted once per game
    assert items[3157]["winrate"] == 1.0
    assert items[3020]["games"] == 8 and items[3020]["winrate"] == 0.5
    assert body["best_items"][0]["item_id"] == 3157


async def test_meta_empty_database(client):
    assert await _champs(client) == []
