"""Phase 1-9 review: what a player sees while Redis, Qdrant, ElevenLabs or Supabase's key list does not answer."""

import asyncio
import threading
import time

import httpx
import pytest
from qdrant_client.http.exceptions import ResponseHandlingException
from redis.exceptions import ConnectionError as RedisDown

from app import auth as auth_mod
from app.net import bump, over_limit
from app.riot import RiotClient, RiotRateLimited
from app.schemas import MistakeIn
from app.services import memory as memory_mod
from app.services.edge_voice import EdgeVoice
from app.services.llm_gateway import schema_error
from app.services.tts import ElevenLabsTTS
from tests.conftest import auth, paid_user, register

GAME = {"match_id": "EUW1_71234", "patch": "26.1", "queue_id": 420, "role": "MIDDLE", "champion": "Ahri", "items": [3157], "win": True,
        "duration_seconds": 1800, "played_at": "2026-02-01T10:00:00Z", "kills": 5, "deaths": 2, "assists": 7, "cs": 200, "vision_score": 20, "gold_earned": 12000}


class DeadRedis:
    def __getattr__(self, name):
        async def fail(*a, **k):
            raise RedisDown("down")
        return fail


class DeadQdrant:
    def __getattr__(self, name):
        async def fail(*a, **k):
            raise ResponseHandlingException(httpx.ConnectError("down"))
        return fail


@pytest.fixture
def no_redis(app):
    live, app.state.redis = app.state.redis, DeadRedis()
    yield
    app.state.redis = live


@pytest.fixture
def no_qdrant(app):
    store = app.state.memory_store
    live, store.client = store.client, DeadQdrant()
    yield
    store.client = live


async def test_public_answers_and_match_upload_survive_a_redis_outage(client, no_redis):
    uid = await register(client)
    assert (await client.post("/api/v1/matches", json=GAME, headers=auth(uid))).status_code == 201
    for path in ("/api/v1/gamedata/manifest", "/api/v1/meta/tierlist", "/api/v1/meta/builds?champion_key=103", "/api/v1/meta/status"):
        assert (await client.get(path)).status_code == 200, path


async def test_lesson_question_is_answered_without_redis(client, app):
    uid = await paid_user(client)
    live, app.state.redis = app.state.redis, DeadRedis()
    try:
        r = await client.post("/api/v1/coach/ask", json={"question": "Kako da zamrznem wave?", "role": "TOP"}, headers=auth(uid))
    finally:
        app.state.redis = live
    assert r.status_code == 200 and r.json()["answer"]


async def test_a_counter_that_lost_its_expiry_does_not_lock_out_for_good(app):
    r = app.state.redis
    await r.set("t:rl", 500)  # the connection broke after INCR and before EXPIRE
    assert await over_limit(r, "t:rl", 10, 60)
    assert 0 < await r.ttl("t:rl") <= 60
    await r.delete("t:new")
    assert [await bump(r, "t:new", 60), await bump(r, "t:new", 60)] == [1, 2]


async def test_brief_works_and_progress_says_so_without_the_player_memory(client, no_qdrant):
    uid = await paid_user(client)
    r = await client.get("/api/v1/coach/brief", params={"champion": "Ahri"}, headers=auth(uid))
    assert r.status_code == 200 and r.json()["recurring"] == []
    r = await client.get("/api/v1/coach/progress", headers=auth(uid))
    assert (r.status_code, r.json()) == (503, {"detail": "memory_unavailable"})


async def test_recent_mistakes_are_the_newest_ones(app, monkeypatch):
    import uuid

    monkeypatch.setattr(memory_mod, "SCROLL_PAGE", 4)
    mine = app.state.memory_store.for_player(uuid.uuid4())
    for i in range(15):
        await mine.add_mistake(MistakeIn(text=f"greška broj {i}", category="deaths"))
    assert [m.text for m in await mine.recent(limit=3)] == ["greška broj 14", "greška broj 13", "greška broj 12"]
    assert len(await mine.recent(limit=100)) == 15


async def test_elevenlabs_outage_gives_no_sound_instead_of_an_error():
    def handler(request):
        raise httpx.ConnectTimeout("slow")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        assert await ElevenLabsTTS(http, "k", "v", "m").synthesize("Zmaj") is None


async def test_a_cancelled_voice_request_does_not_leave_the_others_waiting():
    go = asyncio.Event()

    async def synth(text, voice, rate):
        await go.wait()
        return b"mp3"

    v = EdgeVoice(synth)
    first = asyncio.create_task(v.speak("Zmaj za minut", "sr"))
    await asyncio.sleep(0)
    second = asyncio.create_task(v.speak("Zmaj za minut", "sr"))
    await asyncio.sleep(0)
    first.cancel()
    go.set()
    assert await asyncio.wait_for(second, 1) == (b"mp3", True)
    assert v._inflight == {}


async def test_downloading_the_login_keys_does_not_stop_the_server(monkeypatch, settings):
    seen = {}

    def slow(token, s):
        seen["thread"] = threading.current_thread()
        time.sleep(0.2)
        raise auth_mod.AuthError("no")

    monkeypatch.setattr(auth_mod, "decode_user_id", slow)
    task = asyncio.create_task(auth_mod.verify_user_id("t", settings))
    ticks = 0
    while not task.done():
        await asyncio.sleep(0.01)
        ticks += 1
    with pytest.raises(auth_mod.AuthError):
        await task
    assert ticks > 5 and seen["thread"] is not threading.main_thread()


async def test_retry_after_may_be_a_date():
    http = httpx.AsyncClient(transport=httpx.MockTransport(
        lambda r: httpx.Response(429, headers={"Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT"})))
    async with http:
        with pytest.raises(RiotRateLimited) as e:
            await RiotClient(http, "key").match("euw1", "EUW1_1")
    assert e.value.retry_after == 10


def test_a_number_that_is_not_a_number_is_a_schema_error():
    for bad in (float("nan"), float("inf")):
        assert schema_error(bad, {"type": "INTEGER"}) and schema_error(bad, {"type": "NUMBER"})


async def test_vip_keeps_premium_in_the_answer_to_a_profile_change(client, monkeypatch):
    from app.routers import users

    async def vip(*a):
        return True
    uid = await register(client)
    monkeypatch.setattr(users, "has_vip_or_tester", vip)
    r = await client.patch("/api/v1/users/me", json={"platform": "eun1"}, headers=auth(uid))
    assert r.json()["is_vip"] is True and r.json() == (await client.get("/api/v1/users/me", headers=auth(uid))).json()


async def test_deleting_the_account_deletes_the_coach_conversations(client, app):
    uid, other = await register(client), await register(client)
    for u in (uid, other):
        await app.state.redis.set(f"coach:conv:{u}:abc", "{}")
    r = await client.request("DELETE", "/api/v1/users/me", json={"confirm": "DELETE"}, headers=auth(uid))
    assert r.status_code == 200
    assert await app.state.redis.get(f"coach:conv:{uid}:abc") is None
    assert await app.state.redis.get(f"coach:conv:{other}:abc") == "{}"
