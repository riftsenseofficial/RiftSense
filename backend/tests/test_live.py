import uuid

import httpx
import pytest
from fakeredis import FakeAsyncRedis
from qdrant_client import AsyncQdrantClient
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import create_app
from app.models import SubscriptionTier
from app.services.live_coach import CoachSettings, LiveCoachSession, LiveEvent, LivePlayer, LiveSnapshot
from tests.conftest import ADMIN, auth, make_token


class FakeTTS:
    def __init__(self):
        self.calls = []

    async def synthesize(self, text):
        self.calls.append(text)
        return b"ID3audio", "audio/mpeg"


def snap(t, **kw):
    return LiveSnapshot(game_time=t, champion=kw.pop("champion", "Ahri"), **kw)


def dead(n, respawn=30):
    return [LivePlayer(champion=f"E{i}", is_dead=i < n, respawn_timer=respawn if i < n else 0) for i in range(5)]


def kinds(out):
    return [o["card"]["kind"] for o in out if o["type"] == "card"]


# ---- engine ---------------------------------------------------------------

async def test_quiet_when_nothing_happens():
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), tts=FakeTTS())
    assert await s.handle(snap(400, health_pct=0.9, current_gold=300, enemies=dead(0))) == []


async def test_silent_in_loading_screen():
    # v2.8.2: Live Client answers during loading with the clock at 0: no cards, no voice.
    tts = FakeTTS()
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), tts=tts)
    assert await s.handle(snap(0, health_pct=0.1, current_gold=5000)) == []
    assert await s.handle(snap(1.5, health_pct=0.1)) == []
    assert tts.calls == []
    assert kinds(await s.handle(snap(400, health_pct=0.1))) == ["low_hp"]


async def test_low_hp_is_critical_with_voice_for_premium():
    tts = FakeTTS()
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), tts=tts)
    out = await s.handle(snap(400, health_pct=0.1))
    assert kinds(out) == ["low_hp"]
    voice = [o for o in out if o["type"] == "voice"]
    assert len(voice) == 1 and voice[0]["audio_b64"] and voice[0]["mime"] == "audio/mpeg"
    assert tts.calls == ["Imaš 10% HP-a."]


@pytest.mark.parametrize("tier", [SubscriptionTier.basic, SubscriptionTier.standard])
async def test_basic_and_standard_get_text_cards_but_never_voice(tier):
    tts = FakeTTS()
    s = LiveCoachSession(tier, CoachSettings(), tts=tts)
    out = await s.handle(snap(400, health_pct=0.1))
    assert kinds(out) == ["low_hp"] and not [o for o in out if o["type"] == "voice"]
    assert tts.calls == []


async def test_same_card_respects_cooldown():
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings(card_cooldown=120))
    assert kinds(await s.handle(snap(400, health_pct=0.1))) == ["low_hp"]
    assert kinds(await s.handle(snap(410, health_pct=0.1))) == []
    # v2.9.1: still low but not losing HP (recalled / healing) is not a new card...
    for t in (515, 520, 525):
        assert kinds(await s.handle(snap(t, health_pct=0.1))) == []
    # ...losing HP again after the cooldown is.
    assert kinds(await s.handle(snap(528, health_pct=0.5))) == []
    assert kinds(await s.handle(snap(530, health_pct=0.1))) == ["low_hp"]


async def test_low_hp_not_repeated_while_healing_up():
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings(card_cooldown=4))
    assert kinds(await s.handle(snap(400, health_pct=0.15))) == ["low_hp"]
    assert kinds(await s.handle(snap(405, health_pct=0.18))) == []  # HP going up


async def test_numbers_call_needs_you_alive_and_three_up():
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings())
    assert kinds(await s.handle(snap(700, enemies=dead(2), is_dead=True))) == []
    allies = [LivePlayer(champion=f"A{i}", is_dead=i < 3) for i in range(4)]  # 1 ally + you up
    assert kinds(await s.handle(snap(705, enemies=dead(2), allies=allies))) == []
    allies = [LivePlayer(champion=f"A{i}", is_dead=i < 1) for i in range(4)]
    assert kinds(await s.handle(snap(710, enemies=dead(2), allies=allies))) == ["numbers_dragon"]


async def test_numbers_advantage_dragon_and_baron():
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings())
    assert kinds(await s.handle(snap(700, enemies=dead(2)))) == ["numbers_dragon"]
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings())
    assert kinds(await s.handle(snap(1500, enemies=dead(3)))) == ["numbers_baron"]
    # Dragon just taken (respawns at 900+300): two dead enemies is not a dragon call.
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings())
    out = await s.handle(snap(1000, enemies=dead(2), events=[LiveEvent(name="DragonKill", time=900)]))
    assert kinds(out) == []
    # Short respawn timers are not an opening.
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings())
    assert kinds(await s.handle(snap(700, enemies=dead(3, respawn=5)))) == []


async def test_objective_soon_warning_and_min_gap():
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings(min_gap=15))
    out = await s.handle(snap(255, health_pct=0.4, current_gold=1500))  # dragon at 300 -> 45s
    assert kinds(out) == ["dragon_soon:300"]  # 'back' suppressed by min_gap in the same tick
    out = await s.handle(snap(272, health_pct=0.4, current_gold=1500))
    assert kinds(out) == ["back"]


async def test_voice_cooldown_limits_talking():
    tts = FakeTTS()
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(voice_cooldown=45), tts=tts)
    await s.handle(snap(700, enemies=dead(2)))
    await s.handle(snap(710, health_pct=0.1))
    assert len(tts.calls) == 1  # second critical card shown, but not spoken
    await s.handle(snap(895, health_pct=0.5, enemies=dead(0)))
    await s.handle(snap(900, health_pct=0.1, enemies=dead(0)))
    assert len(tts.calls) == 2


async def test_memory_reminder_once_at_start(app, client):
    from tests.conftest import paid_user

    uid = await paid_user(client)
    memory = app.state.memory_store.for_player(uid)
    from app.schemas import MistakeIn

    await memory.add_mistake(MistakeIn(text="Ahri: rana faza, umro na lane jer sam pushao bez vizije", champion="Ahri"))
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings(), memory=memory)
    out = await s.handle(snap(60))
    assert kinds(out) == ["memory:start"] and "pushao" in out[0]["card"]["text"]
    assert kinds(await s.handle(snap(90))) == []


# ---- websocket endpoint ---------------------------------------------------

@pytest.fixture
def ws_app(settings):
    offline = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(404)))
    application = create_app(settings, redis=FakeAsyncRedis(decode_responses=True),
                             qdrant=AsyncQdrantClient(location=":memory:"), http=offline)
    with TestClient(application) as tc:
        tc.app_state = application.state
        yield tc


def _user(tc, tier):
    uid = uuid.uuid4()
    assert tc.post("/api/v1/users/me", json={"riot_id": f"P{uid.hex[:6]}#EUW"}, headers=auth(uid)).status_code == 201
    if tier != "free":
        r = tc.put(f"/api/v1/admin/users/{uid}/subscription", headers={"X-Admin-Key": ADMIN},
                   json={"subscription_tier": tier, "subscription_expires_at": "2099-01-01T00:00:00Z"})
        assert r.status_code == 200
    return uid


def _close_code(tc, url, **kw):
    with pytest.raises(WebSocketDisconnect) as exc:
        with tc.websocket_connect(url, **kw) as ws:
            ws.receive_json()
    return exc.value.code


def test_ws_rejects_without_token_and_free_users(ws_app):
    assert _close_code(ws_app, "/api/v1/coach/live") == 4401
    assert _close_code(ws_app, "/api/v1/coach/live?token=garbage") == 4401
    # A valid token without an account row gets a free row: closed as "no package", not 4403.
    assert _close_code(ws_app, f"/api/v1/coach/live?token={make_token(uuid.uuid4())}") == 4402
    free = _user(ws_app, "free")
    assert _close_code(ws_app, f"/api/v1/coach/live?token={make_token(free)}") == 4402


def test_ws_basic_is_post_game_only(ws_app):
    uid = _user(ws_app, "basic")
    assert _close_code(ws_app, f"/api/v1/coach/live?token={make_token(uid)}") == 4409


def test_ws_standard_gets_card_without_voice(ws_app):
    uid = _user(ws_app, "standard")
    with ws_app.websocket_connect("/api/v1/coach/live", headers=auth(uid)) as ws:
        ws.send_json({"type": "snapshot", "data": {"game_time": 400, "champion": "Ahri", "health_pct": 0.1}})
        msg = ws.receive_json()
        assert msg["type"] == "card" and msg["card"]["kind"] == "low_hp"
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "error", "detail": "expected_snapshot"}  # no voice was queued


def test_ws_premium_gets_voice_and_validates(ws_app):
    uid = _user(ws_app, "premium")
    with ws_app.websocket_connect(f"/api/v1/coach/live?token={make_token(uid)}") as ws:
        ws.send_json({"type": "snapshot", "data": {"game_time": 400, "champion": "Ahri", "health_pct": 0.1}})
        assert ws.receive_json()["type"] == "card"
        voice = ws.receive_json()
        assert voice["type"] == "voice" and voice["text"] and voice["audio_b64"] is None  # no TTS key in tests
        assert voice["kind"] == "low_hp"
        ws.send_json({"type": "snapshot", "data": {"game_time": -5}})
        assert ws.receive_json()["detail"] == "invalid_snapshot"


def test_ws_survives_bad_frames(ws_app):
    uid = _user(ws_app, "standard")
    with ws_app.websocket_connect("/api/v1/coach/live", headers=auth(uid)) as ws:
        for send_bad in (lambda: ws.send_text("{not json"), lambda: ws.send_bytes(b"\x00\x01")):
            send_bad()
            assert ws.receive_json() == {"type": "error", "detail": "invalid_json"}
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["detail"] == "expected_snapshot"


def test_ws_refuses_an_oversized_snapshot(ws_app):
    uid = _user(ws_app, "standard")
    with ws_app.websocket_connect("/api/v1/coach/live", headers=auth(uid)) as ws:
        for data in ({"champion": "x" * 65}, {"champion": "Ahri", "enemies": [{"champion": "Zed"}] * 21}):
            ws.send_json({"type": "snapshot", "data": {"game_time": 400, **data}})
            assert ws.receive_json()["detail"] == "invalid_snapshot"
