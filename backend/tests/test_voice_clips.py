"""Phase 4 of the smarter Coach: short name clips (champions, items, objectives) made once, kept,
and served instantly; server TTS only for the rest of a line."""

from app.services import voice_clips
from app.services.edge_voice import EdgeVoice
from tests.conftest import ADMIN
from tests.riot_fixtures import ddragon_routes
from tests.test_tts import FakeSynth


async def setup(app, http_routes):
    http_routes.update(ddragon_routes())
    fake = FakeSynth()
    app.state.edge_voice = EdgeVoice(fake)
    return fake


def test_vocabulary_and_segments_without_network():
    vocab = voice_clips.vocabulary("sr")
    assert vocab["objective:dragon"].text == "Zmaj" and voice_clips.vocabulary("en")["objective:dragon"].text == "Dragon"
    assert all(c.kind == "objective" for c in vocab.values())
    en = voice_clips.vocabulary("en")
    segs = voice_clips.segments("Elder Dragon za 30 sekundi, pa Dragon.", en)
    assert segs == [{"clip": "objective:elder", "text": "Elder Dragon"}, {"text": " za 30 sekundi, pa "},
                    {"clip": "objective:dragon", "text": "Dragon"}, {"text": "."}]
    assert voice_clips.segments("Baroness", en) == [{"text": "Baroness"}]  # whole words only
    assert voice_clips.exact("Baron!", en).id == "objective:baron" and voice_clips.exact("Baron sada", en) is None


async def test_manifest_clip_is_made_once_and_kept(client, app, http_routes):
    fake = await setup(app, http_routes)
    m = (await client.get("/api/v1/tts/clips", params={"lang": "en"})).json()
    ids = {c["id"] for c in m["clips"]}
    assert {"champion:Ahri", "item:3157", "objective:baron"} <= ids and m["ready"] == 0
    r = await client.get("/api/v1/tts/clips/en/item:3157")
    assert r.status_code == 200 and r.headers["content-type"] == "audio/mpeg"
    assert r.content == b"ID3Zhonya's Hourglass" and r.headers["x-tts-clip"] == "new"
    # A new voice object (like a restart: the in-memory cache is gone) still gets the stored clip.
    app.state.edge_voice = EdgeVoice(FakeSynth())
    r = await client.get("/api/v1/tts/clips/en/item:3157")
    assert r.headers["x-tts-clip"] == "hit" and r.content == b"ID3Zhonya's Hourglass" and len(fake.calls) == 1
    assert (await client.get("/api/v1/tts/clips", params={"lang": "en", "kind": "item"})).json()["ready"] == 1
    assert (await client.get("/api/v1/tts/clips/en/item:9999")).status_code == 404
    assert (await client.get("/api/v1/tts/clips/de/item:3157")).status_code == 422


async def test_segments_and_single_name_lines(client, app, http_routes):
    fake = await setup(app, http_routes)
    await app.state.ddragon.load()  # names are cached now, as after the first manifest
    r = await client.post("/api/v1/tts/segments", json={"text": "Kupi Zhonya's Hourglass protiv Zed.", "lang": "sr"})
    assert r.json() == [{"text": "Kupi ", "clip": None}, {"text": "Zhonya's Hourglass", "clip": "item:3157"},
                        {"text": " protiv ", "clip": None}, {"text": "Zed", "clip": "champion:Zed"},
                        {"text": ".", "clip": None}]
    # A /tts line that is only a name comes from the clip store.
    r = await client.post("/api/v1/tts", json={"text": "Baron", "lang": "sr"})
    assert r.status_code == 200 and r.headers["x-tts-clip"] == "new"
    r = await client.post("/api/v1/tts", json={"text": "Baron.", "lang": "sr"})
    assert r.headers["x-tts-clip"] == "hit" and len(fake.calls) == 1
    # Anything else is a normal line.
    r = await client.post("/api/v1/tts", json={"text": "Baron za 30 sekundi.", "lang": "sr"})
    assert "x-tts-clip" not in r.headers


async def test_admin_recording_and_warm(client, app, http_routes):
    fake = await setup(app, http_routes)
    url = "/api/v1/tts/clips/sr/objective:baron"
    assert (await client.put(url, content=b"ID3real", headers={"X-Admin-Key": "nope"})).status_code == 403
    assert (await client.put(url, content=b"not audio", headers={"X-Admin-Key": ADMIN})).status_code == 422
    assert (await client.put(url, content=b"ID3real", headers={"X-Admin-Key": ADMIN})).status_code == 204
    r = await client.get(url)
    assert r.content == b"ID3real" and r.headers["x-clip-source"] == "recorded" and fake.calls == []
    w = (await client.post("/api/v1/tts/clips/warm", params={"lang": "sr", "limit": 3},
                           headers={"X-Admin-Key": ADMIN})).json()
    assert w["made"] == 3 and len(fake.calls) == 3
    m = (await client.get("/api/v1/tts/clips", params={"lang": "sr"})).json()
    assert m["ready"] == 4 and w["missing"] == m["total"] - 4
