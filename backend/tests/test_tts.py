"""Free Voice Alerts speech: POST /api/v1/tts and app/services/edge_voice.py.

No network and no database: Microsoft's service is replaced by a fake synth, Redis by fakeredis.
"""

import asyncio

import pytest
from fakeredis import FakeAsyncRedis
from httpx import ASGITransport, AsyncClient
from qdrant_client import AsyncQdrantClient

from app.main import create_app
from app.routers import tts as tts_router
from app.services import edge_voice as ev
from app.services.edge_voice import EdgeVoice

EN = '<lang xml:lang="en-US">{}</lang>'
ZHONYA = EN.format("Zhonya's Hourglass")


class FakeSynth:
    def __init__(self, fail_ssml: bool = False, fail: bool = False) -> None:
        self.calls: list[tuple[str, str, str, bool]] = []
        self.fail_ssml, self.fail = fail_ssml, fail

    async def __call__(self, text: str, voice: str, rate: str, raw_ssml: bool) -> bytes:
        self.calls.append((text, voice, rate, raw_ssml))
        await asyncio.sleep(0)
        if self.fail or (raw_ssml and self.fail_ssml):
            raise RuntimeError("closed 1007")
        return b"ID3" + text.encode()


# ------------------------------------------------------------------ text rules

def test_parse_keeps_english_names_and_letters():
    segs = ev.parse(f"Pojačaj {EN.format('Q')}. Kupi {ZHONYA}, protivnički džangler.")
    assert ev.display_text(segs) == "Pojačaj Q. Kupi Zhonya's Hourglass, protivnički džangler."
    assert [s.text for s in segs if s.english] == ["Q", "Zhonya's Hourglass"]


def test_spoken_sr_respells_marked_english_only():
    segs = ev.parse(f"{EN.format('Dragon')} se pojavljuje za 30 sekundi. Pojačaj {EN.format('W')}.")
    assert ev.spoken_text(segs, "sr") == "Drejgon se pojavljuje za 30 sekundi. Pojačaj dablju."
    # Unmarked words are never touched; English mode reads the original names.
    assert ev.spoken_text(ev.parse("Pojačaj Q."), "sr") == "Pojačaj Q."
    assert ev.spoken_text(segs, "en") == "Dragon se pojavljuje za 30 sekundi. Pojačaj W."
    # Case-insensitive lookup; unknown names stay as written.
    assert ev.spoken_text(ev.parse(EN.format("guardian angel")), "sr") == "Gardijan Ejndžel"
    assert ev.spoken_text(ev.parse(EN.format("Rabadon's Deathcap")), "sr") == "Rabadon's Deathcap"


def test_ssml_body_wraps_english_and_escapes_everything_else():
    segs = ev.parse(f"Kupi {ZHONYA} & <b>bold</b>")
    body = ev.ssml_body(segs)
    assert body == "Kupi <lang xml:lang=\"en-US\">Zhonya's Hourglass</lang> &amp; &lt;b&gt;bold&lt;/b&gt;"


def test_only_lang_markup_is_read_and_control_chars_go():
    segs = ev.parse("Hi\x00 <lang xml:lang='fr-FR'>Bonjour</lang>  <voice name='x'>y</voice>")
    assert not any(s.english for s in segs)
    assert ev.display_text(segs) == "Hi <lang xml:lang='fr-FR'>Bonjour</lang> <voice name='x'>y</voice>"


def test_every_dynamic_build_item_has_a_croatian_reading():
    items = ["Black Cleaver", "Serylda's Grudge", "Lord Dominik's Regards", "Terminus", "Mortal Reminder",
             "Void Staff", "Cryptbloom", "Maw of Malmortius", "Kaenic Rookern", "Wit's End", "Banshee's Veil",
             "Mercury's Treads", "Verdant Barrier", "Force of Nature", "Spirit Visage", "Death's Dance",
             "Guardian Angel", "Plated Steelcaps", "Zhonya's Hourglass", "Seeker's Armguard", "Frozen Heart",
             "Randuin's Omen", "Thornmail", "Executioner's Calling", "Chempunk Chainsword", "Morellonomicon",
             "Oblivion Orb", "Bramble Vest", "Serpent's Fang", "Shadowflame"]
    assert [i for i in items if i not in ev.EN_SPOKEN_HR] == []


def test_rate_str():
    assert ev.rate_str(5) == "+5%" and ev.rate_str(0) == "+0%" and ev.rate_str(-10) == "-10%"


# ------------------------------------------------------------------ EdgeVoice

async def test_voice_per_language_and_lru_cache():
    fake = FakeSynth()
    v = EdgeVoice(fake, cache_size=2)
    a, hit = await v.speak("Pojačaj Q.", "sr", 5)
    assert not hit and a.startswith(b"ID3")
    assert fake.calls[-1] == ("Pojačaj Q.", "hr-HR-SreckoNeural", "+5%", False)
    _, hit = await v.speak("Pojačaj Q.", "sr", 5)
    assert hit and len(fake.calls) == 1
    await v.speak("Level up Q.", "en", 5)
    assert fake.calls[-1][1] == "en-US-AndrewNeural"
    # Different rate = different audio.
    await v.speak("Pojačaj Q.", "sr", 0)
    assert len(fake.calls) == 3
    # cache_size=2: the oldest line was dropped.
    _, hit = await v.speak("Pojačaj Q.", "sr", 5)
    assert not hit and len(fake.calls) == 4


async def test_same_line_at_once_is_synthesized_once():
    fake = FakeSynth()
    v = EdgeVoice(fake)
    results = await asyncio.gather(*(v.speak("Baron.", "en") for _ in range(5)))
    assert len(fake.calls) == 1 and len({r[0] for r in results}) == 1


async def test_ssml_mode_falls_back_to_plain_text():
    fake = FakeSynth(fail_ssml=True)
    v = EdgeVoice(fake, use_ssml=True)
    audio, _ = await v.speak(f"Kupi {EN.format('Guardian Angel')}.", "sr")
    assert [c[3] for c in fake.calls] == [True, False]
    assert fake.calls[0][0] == 'Kupi <lang xml:lang="en-US">Guardian Angel</lang>.'
    assert audio == "ID3Kupi Gardijan Ejndžel.".encode()


async def test_failure_is_not_cached():
    fake = FakeSynth(fail=True)
    v = EdgeVoice(fake)
    with pytest.raises(RuntimeError):
        await v.speak("Baron.", "en")
    fake.fail = False
    _, hit = await v.speak("Baron.", "en")
    assert not hit and len(fake.calls) == 2


# ------------------------------------------------------------------ endpoint

@pytest.fixture
async def tts_client(settings):
    # No database: tables are not created, and this router never opens a session.
    s = settings.model_copy(update={"auto_create_tables": False})
    application = create_app(s, redis=FakeAsyncRedis(decode_responses=True),
                             qdrant=AsyncQdrantClient(location=":memory:"))
    async with application.router.lifespan_context(application):
        fake = FakeSynth()
        application.state.edge_voice = EdgeVoice(fake)
        async with AsyncClient(transport=ASGITransport(app=application), base_url="http://test") as c:
            c.fake = fake  # type: ignore[attr-defined]
            yield c


async def test_endpoint_returns_mp3_without_login(tts_client):
    r = await tts_client.post("/api/v1/tts", json={"text": f"{EN.format('Baron')} se pojavljuje za 30 sekundi.",
                                                   "lang": "sr", "rate": 5})
    assert r.status_code == 200
    assert r.headers["content-type"] == "audio/mpeg"
    assert r.headers["x-tts-cache"] == "miss"
    assert r.content == "ID3Beron se pojavljuje za 30 sekundi.".encode()
    r2 = await tts_client.post("/api/v1/tts", json={"text": f"{EN.format('Baron')} se pojavljuje za 30 sekundi.",
                                                    "lang": "sr", "rate": 5})
    assert r2.headers["x-tts-cache"] == "hit" and len(tts_client.fake.calls) == 1


async def test_endpoint_validates_input(tts_client):
    assert (await tts_client.post("/api/v1/tts", json={"text": ""})).status_code == 422
    assert (await tts_client.post("/api/v1/tts", json={"text": "x" * 301})).status_code == 422
    assert (await tts_client.post("/api/v1/tts", json={"text": "hi", "lang": "de"})).status_code == 422
    assert (await tts_client.post("/api/v1/tts", json={"text": "hi", "rate": 90})).status_code == 422
    assert (await tts_client.post("/api/v1/tts", json={"text": "<lang xml:lang='en-US'> </lang>"})).status_code == 422
    assert tts_client.fake.calls == []


async def test_endpoint_limits_new_lines_per_ip(tts_client, monkeypatch):
    monkeypatch.setattr(tts_router, "LIMIT_NEW_LINES", 2)
    for i in range(2):
        assert (await tts_client.post("/api/v1/tts", json={"text": f"line {i}"})).status_code == 200
    r = await tts_client.post("/api/v1/tts", json={"text": "line 3"})
    assert r.status_code == 429 and r.json()["detail"] == "rate_limited"
    # Cached lines are still served.
    assert (await tts_client.post("/api/v1/tts", json={"text": "line 0"})).status_code == 200


async def test_endpoint_reports_service_failure(tts_client):
    tts_client.fake.fail = True
    r = await tts_client.post("/api/v1/tts", json={"text": "Baron.", "lang": "en"})
    assert r.status_code == 503 and r.json()["detail"] == "tts_unavailable"
