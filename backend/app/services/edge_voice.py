"""Free Voice Alerts / Voice Coach speech: Microsoft Edge neural voices through `edge-tts` (v2.3.3).

POST /api/v1/tts (app/routers/tts.py) turns one short line into MP3:
  sr -> hr-HR-SreckoNeural (Croatian male voice, reads Serbian / Croatian / Bosnian text)
  en -> en-US-AndrewNeural

Only clean plain text reaches the voice. Microsoft's free Edge read-aloud endpoint REJECTS every SSML
element inside the text (<lang>, <say-as>, <break>: the socket closes with code 1007 and no audio;
checked 2026-12-08 with edge-tts 7.4.2), and edge-tts XML-escapes what it gets anyway. So before
edge_tts.Communicate() every tag is removed: older app versions (2.3.1) still wrap English names as
`<lang xml:lang="en-US">Zhonya's Hourglass</lang>`; the name inside is kept and read as written.

Since v2.3.3 nothing is respelled: "Pojačaj Q", item and objective names go to the voice exactly as
the app writes them, with the Serbian / Croatian letters č, ć, ž, š, đ (Unicode NFC).

Generated audio is kept in an in-memory LRU cache, so a line that was said before (the same
objective call every game) comes back instantly.
"""

from __future__ import annotations

import asyncio
import re
import unicodedata
from collections import OrderedDict
from collections.abc import Awaitable, Callable

VOICES: dict[str, str] = {"sr": "hr-HR-SreckoNeural", "en": "en-US-AndrewNeural"}
MAX_TEXT_CHARS = 300

# Any tag: <lang xml:lang="en-US">, </lang>, <break time="1s"/>, <voice ...>, ...
_TAG_RE = re.compile(r"</?[A-Za-z][^<>]*>")
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_SPACES_RE = re.compile(r"\s+")


def clean_text(text: str) -> str:
    """The line the voice reads: tags and control characters removed, letters composed (NFC), one space."""
    text = unicodedata.normalize("NFC", text)
    text = _TAG_RE.sub("", _CONTROL_RE.sub(" ", text))
    # Leftover angle brackets would only be read out as symbols.
    text = text.replace("<", " ").replace(">", " ")
    return _SPACES_RE.sub(" ", text).strip()


def rate_str(rate: int) -> str:
    return f"{'+' if rate >= 0 else ''}{int(rate)}%"


# synth(plain_text, voice, rate) -> mp3 bytes; raises on failure.
Synth = Callable[[str, str, str], Awaitable[bytes]]


async def edge_synth(text: str, voice: str, rate: str) -> bytes:
    import edge_tts  # imported lazily: tests never touch the network

    comm = edge_tts.Communicate(text, voice, rate=rate, connect_timeout=8, receive_timeout=20)
    audio = bytearray()
    async for chunk in comm.stream():
        if chunk["type"] == "audio":
            audio += chunk["data"]
    if not audio:
        raise RuntimeError("no audio")
    return bytes(audio)


class EdgeVoice:
    def __init__(self, synth: Synth = edge_synth, *, cache_size: int = 300, concurrency: int = 4, ledger=None) -> None:
        self._ledger = ledger
        self._synth = synth
        self._cache: OrderedDict[tuple[str, str, str], bytes] = OrderedDict()
        self._cache_size = cache_size
        self._sem = asyncio.Semaphore(concurrency)
        self._inflight: dict[tuple[str, str, str], asyncio.Task[bytes]] = {}

    def cached(self, key: tuple[str, str, str]) -> bytes | None:
        hit = self._cache.get(key)
        if hit is not None:
            self._cache.move_to_end(key)
        return hit

    def _store(self, key: tuple[str, str, str], audio: bytes) -> None:
        self._cache[key] = audio
        self._cache.move_to_end(key)
        while len(self._cache) > self._cache_size:
            self._cache.popitem(last=False)

    @staticmethod
    def key(text: str, lang: str, rate: int, voice: str | None = None) -> tuple[str, str, str]:
        # Old (marked) and new (plain) app versions sound the same now, so they share one entry.
        return voice or VOICES[lang], rate_str(rate), clean_text(text)

    async def speak(self, text: str, lang: str, rate: int = 0, voice: str | None = None) -> tuple[bytes, bool]:
        """MP3 for one line and whether it came from the cache. Raises on a service failure."""
        k = self.key(text, lang, rate, voice)
        hit = self.cached(k)
        if hit is not None:
            return hit, True
        # Two windows asking for the same line at once share one synthesis.
        # It runs in a task of its own, so a caller that gives up does not take the line from the others.
        task = self._inflight.get(k)
        shared = task is not None
        if task is None:
            task = asyncio.create_task(self._make(k))
            self._inflight[k] = task
            task.add_done_callback(lambda t: self._finished(k, t))
        return await asyncio.shield(task), shared

    async def _make(self, k: tuple[str, str, str]) -> bytes:
        voice, rate, plain = k
        async with self._sem:
            audio = await self._synth(plain, voice, rate)
        if self._ledger is not None:
            self._ledger.add("speech_synthesis", "edge:edge-tts", len(plain))
        self._store(k, audio)
        return audio

    def _finished(self, k: tuple[str, str, str], task: asyncio.Task[bytes]) -> None:
        self._inflight.pop(k, None)
        if not task.cancelled():
            task.exception()  # mark retrieved: every caller may have left already
