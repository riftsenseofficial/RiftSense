"""Two-way AI Voice Coach (Premium): the player asks, the coach answers out loud."""

import base64
import json

import httpx
import pytest
from fakeredis import FakeAsyncRedis
from qdrant_client import AsyncQdrantClient
from starlette.testclient import TestClient

from app.main import create_app
from app.models import SubscriptionTier
from app.services.live_coach import CoachSettings, LiveCoachSession
from app.services.llm import GeminiClient
from tests.conftest import make_token
from tests.test_live import FakeTTS, _user, dead, snap


class AskLLM:
    def __init__(self, answer):
        self.answer, self.calls = answer, []

    async def generate_json(self, *, task, data, schema, timeout=None, audio=None):
        self.calls.append({"task": task, "data": data, "timeout": timeout, "audio": audio})
        return self.answer


async def test_premium_text_question_gets_spoken_answer_with_game_context():
    llm, tts = AskLLM({"heard": "Da li da idem na zmaja?", "answer": "Da, dvojica su mrtva. Idi odmah sa jungleom."}), FakeTTS()
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), tts=tts, llm=llm)
    await s.handle(snap(700, enemies=dead(2), current_gold=900))
    out = await s.ask(text="  Da li da idem na zmaja?  ", now=100.0)
    assert out["type"] == "answer" and out["source"] == "gemini"
    assert out["question"] == "Da li da idem na zmaja?" and out["text"].startswith("Da, dvojica")
    assert out["audio_b64"] and out["mime"] == "audio/mpeg" and tts.calls[-1] == out["text"]
    game = llm.calls[-1]["data"]["game"]
    assert game["in_game"] and game["game_time_s"] == 700 and sum(e["dead"] for e in game["enemies"]) == 2
    assert llm.calls[-1]["audio"] is None and llm.calls[-1]["timeout"] == 8.0


async def test_voice_clip_is_passed_to_gemini():
    llm = AskLLM({"heard": "Šta da kupim?", "answer": "Kupi Zhonya, imaš 1300 golda."})
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), llm=llm)
    out = await s.ask(audio=(b"OggS...", "audio/ogg"), now=0.0)
    assert out["question"] == "Šta da kupim?" and llm.calls[0]["audio"] == (b"OggS...", "audio/ogg")
    assert llm.calls[0]["data"]["game"] == {"in_game": False} and out["audio_b64"] is None  # no TTS configured


@pytest.mark.parametrize("tier", [SubscriptionTier.basic, SubscriptionTier.standard])
async def test_two_way_voice_is_premium_only(tier):
    llm = AskLLM({"heard": "x", "answer": "y"})
    s = LiveCoachSession(tier, CoachSettings(), llm=llm)
    assert await s.ask(text="Šta sad?") == {"type": "error", "detail": "voice_requires_premium"}
    assert llm.calls == []


async def test_question_rate_limit_and_cap():
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(question_cooldown=3, max_questions=2),
                         llm=AskLLM({"heard": "q", "answer": "a"}))
    assert (await s.ask(text="1", now=10))["type"] == "answer"
    assert await s.ask(text="2", now=11) == {"type": "error", "detail": "question_too_fast"}
    assert (await s.ask(text="2", now=14))["type"] == "answer"
    assert await s.ask(text="3", now=30) == {"type": "error", "detail": "question_limit"}
    assert await s.ask(text="   ", now=40) == {"type": "error", "detail": "empty_question"}


async def test_without_gemini_the_coach_says_it_cannot_answer():
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), tts=FakeTTS(), llm=AskLLM(None))
    out = await s.ask(text="Gdje je jungler?", now=0)
    assert out["type"] == "answer" and out["source"] == "rules" and "ne može" in out["text"]
    assert out["question"] == "Gdje je jungler?"


async def test_gemini_request_carries_audio_inline():
    seen = {}

    def handler(request):
        seen["body"] = json.loads(request.content)
        reply = {"heard": "Gdje je jungler?", "answer": "Vjerovatno top, bio je tamo prije 20s."}
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps(reply)}]}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        out = await GeminiClient(http, "k", "gemini-3.5-flash").generate_json(
            task="t", data={"question": None}, schema={"type": "OBJECT"}, audio=(b"\x1aE\xdf\xa3", "audio/webm"))
    assert out["heard"] == "Gdje je jungler?"
    parts = seen["body"]["contents"][0]["parts"]
    assert parts[1] == {"inlineData": {"mimeType": "audio/webm", "data": base64.b64encode(b"\x1aE\xdf\xa3").decode()}}


# ---- websocket --------------------------------------------------------------

@pytest.fixture
def ws_llm_app(settings):
    offline = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(404)))
    application = create_app(settings, redis=FakeAsyncRedis(decode_responses=True),
                             qdrant=AsyncQdrantClient(location=":memory:"), http=offline)
    with TestClient(application) as tc:
        llm = AskLLM({"heard": "Šta sad?", "answer": "Vrati se u bazu."})
        application.state.llm = llm
        tc.llm = llm
        yield tc


def test_ws_premium_asks_by_text_and_voice(ws_llm_app):
    uid = _user(ws_llm_app, "premium")
    with ws_llm_app.websocket_connect(f"/api/v1/coach/live?token={make_token(uid)}") as ws:
        ws.send_json({"type": "question", "text": "Šta sad?"})
        out = ws.receive_json()
        assert out["type"] == "answer" and out["text"] == "Vrati se u bazu."
        ws.send_json({"type": "question", "audio_b64": "!!notbase64", "mime": "audio/webm"})
        assert ws.receive_json() == {"type": "error", "detail": "invalid_audio"}
        ws.send_json({"type": "question", "audio_b64": "AAAA", "mime": "video/mp4"})
        assert ws.receive_json() == {"type": "error", "detail": "unsupported_audio"}
        ws.send_json({"type": "question", "audio_b64": "A" * 2_100_000, "mime": "audio/webm"})
        assert ws.receive_json() == {"type": "error", "detail": "audio_too_large"}
    assert len(ws_llm_app.llm.calls) == 1


def test_ws_standard_cannot_ask(ws_llm_app):
    uid = _user(ws_llm_app, "standard")
    with ws_llm_app.websocket_connect(f"/api/v1/coach/live?token={make_token(uid)}") as ws:
        ws.send_json({"type": "question", "text": "Šta sad?"})
        assert ws.receive_json() == {"type": "error", "detail": "voice_requires_premium"}
    assert ws_llm_app.llm.calls == []
