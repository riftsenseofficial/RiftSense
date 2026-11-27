from app.services.memory import HashingEmbedder
from tests.conftest import auth, paid_user

URL = "/api/v1/coach/memory"


def test_embedder_is_deterministic_and_normalised():
    e = HashingEmbedder(64)
    a, b = e.embed("missed wave before dragon"), e.embed("missed wave before dragon")
    assert a == b and len(a) == 64
    assert abs(sum(v * v for v in a) - 1.0) < 1e-9
    assert any(e.embed(""))  # never an all-zero vector


async def add(client, uid, text, **kw):
    r = await client.post(f"{URL}/mistakes", json={"text": text, **kw}, headers=auth(uid))
    assert r.status_code == 201, r.text
    return r.json()


async def test_add_and_list(client):
    uid = await paid_user(client)
    m = await add(client, uid, "Overextended without vision at 14:00", category="vision", champion="Ahri",
                  match_id="EUW1_1", game_time_seconds=840)
    assert m["category"] == "vision" and m["game_time_seconds"] == 840
    listed = (await client.get(f"{URL}/mistakes", headers=auth(uid))).json()
    assert [x["id"] for x in listed] == [m["id"]]
    assert "user_id" not in listed[0]


async def test_search_finds_relevant_mistake(client):
    uid = await paid_user(client)
    await add(client, uid, "Died to gank while pushing the wave without vision", champion="Ahri")
    await add(client, uid, "Bought boots too late, wasted gold", champion="Ahri")
    await add(client, uid, "Missed the dragon fight timing", champion="Zed")
    r = await client.get(f"{URL}/search", params={"q": "pushing wave without vision"}, headers=auth(uid))
    hits = r.json()
    assert hits[0]["text"].startswith("Died to gank")
    r = await client.get(f"{URL}/search", params={"q": "dragon", "champion": "Ahri"}, headers=auth(uid))
    assert all(h["champion"] == "Ahri" for h in r.json())


async def test_players_are_isolated(client):
    alice, bob = await paid_user(client), await paid_user(client)
    await add(client, alice, "Alice secret mistake about baron")
    assert (await client.get(f"{URL}/mistakes", headers=auth(bob))).json() == []
    r = await client.get(f"{URL}/search", params={"q": "Alice secret mistake about baron"}, headers=auth(bob))
    assert r.json() == []

    # Bob wiping his memory must not touch Alice's.
    assert (await client.delete(f"{URL}/mistakes", headers=auth(bob))).status_code == 204
    assert len((await client.get(f"{URL}/mistakes", headers=auth(alice))).json()) == 1


async def test_delete_all_own(client):
    uid = await paid_user(client)
    await add(client, uid, "one mistake")
    await add(client, uid, "two mistakes")
    assert (await client.delete(f"{URL}/mistakes", headers=auth(uid))).status_code == 204
    assert (await client.get(f"{URL}/mistakes", headers=auth(uid))).json() == []
