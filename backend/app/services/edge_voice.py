"""Free Voice Alerts speech: Microsoft Edge neural voices through the `edge-tts` package (v2.3.1).

POST /api/v1/tts (app/routers/tts.py) turns one short alert line into MP3:
  sr -> hr-HR-SreckoNeural (Croatian male voice, reads Serbian / Croatian / Bosnian text)
  en -> en-US-AndrewNeural

The app marks English names (items, objectives, Q / W / E / R) inside a Serbian line as
`<lang xml:lang="en-US">Zhonya's Hourglass</lang>`. Two ways to honour that mark:

* SSML: the marked spans go to the service as real SSML <lang> elements. Microsoft's free Edge
  read-aloud endpoint currently REJECTS every SSML element inside the text (<lang>, <say-as>,
  <break>: the socket closes with code 1007 and no audio; checked 2026-12-08 with edge-tts 7.4.2),
  so this path is off by default (settings.tts_ssml_lang) and falls back to plain text if it fails.
* Plain text (default): for the Croatian voice each marked English name is replaced by a spelling
  that the Croatian voice reads with English pronunciation (EN_SPOKEN_HR, e.g. "Guardian Angel" ->
  "Gardijan Ejndžel"). Names not in the table are read as written. The text the app shows and sends
  keeps the original English names and the letters Q / W / E / R; the respelling is only what is
  handed to the voice.

Generated audio is kept in an in-memory LRU cache, so a line that was said before (the same
objective call every game) comes back instantly.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from xml.sax.saxutils import escape

log = logging.getLogger(__name__)

VOICES: dict[str, str] = {"sr": "hr-HR-SreckoNeural", "en": "en-US-AndrewNeural"}
MAX_TEXT_CHARS = 300

# English names in the Croatian voice: how a Balkan player says them. Keys are compared case-insensitively.
# Only what the voice should hear; the app keeps the original English names on screen.
EN_SPOKEN_HR: dict[str, str] = {
    # skills (Pojačaj Q / W / E / R)
    "Q": "kju", "W": "dablju", "E": "i", "R": "ar",
    # objectives
    "Dragon": "Drejgon", "Elder Dragon": "Elder Drejgon", "Baron": "Beron", "Baron Nashor": "Beron Nešor",
    "Void Grubs": "Vojd Grabs", "Atakhan": "Atakan",
    # app / game words
    "RiftSense": "Riftsens", "carry": "keri", "jungler": "džangler",
    # items the Live Dynamic Build can call out (src/engine/dynamicBuild.ts)
    "Zhonya's Hourglass": "Žonjas Auerglas",
    "Guardian Angel": "Gardijan Ejndžel",
    "Mortal Reminder": "Mortal Rimajnder",
    "Black Cleaver": "Blek Kliver",
    "Serylda's Grudge": "Serildas Gradž",
    "Lord Dominik's Regards": "Lord Dominiks Rigards",
    "Terminus": "Terminus",
    "Void Staff": "Vojd Staf",
    "Cryptbloom": "Kriptblum",
    "Maw of Malmortius": "Mo of Malmortijus",
    "Kaenic Rookern": "Kenik Rukern",
    "Wit's End": "Vits End",
    "Banshee's Veil": "Benšiz Vejl",
    "Mercury's Treads": "Merkjuriz Treds",
    "Verdant Barrier": "Verdant Berijer",
    "Force of Nature": "Fors of Nejčer",
    "Spirit Visage": "Spirit Vizidž",
    "Death's Dance": "Dets Dens",
    "Plated Steelcaps": "Plejtid Stilkeps",
    "Seeker's Armguard": "Sikers Armgard",
    "Frozen Heart": "Frouzen Hart",
    "Randuin's Omen": "Randuins Oumen",
    "Thornmail": "Tornmejl",
    "Executioner's Calling": "Eksekjušeners Koling",
    "Chempunk Chainsword": "Kempank Čejnsord",
    "Morellonomicon": "Morelonomikon",
    "Oblivion Orb": "Oblivijon Orb",
    "Bramble Vest": "Brembl Vest",
    "Serpent's Fang": "Serpents Feng",
    "Shadowflame": "Šedouflejm",
}
_EN_SPOKEN_HR_LOWER = {k.lower(): v for k, v in EN_SPOKEN_HR.items()}

# The only markup the client may send. Everything else is plain text (escaped for SSML).
_LANG_RE = re.compile(r"""<lang\s+xml:lang\s*=\s*["']en-US["']\s*>([^<>]*)</lang>""", re.IGNORECASE)
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_SPACES_RE = re.compile(r"\s+")


@dataclass(frozen=True)
class Segment:
    text: str
    english: bool


def parse(text: str) -> list[Segment]:
    """Split a line into plain parts and `<lang xml:lang="en-US">` parts (tags removed)."""
    text = _SPACES_RE.sub(" ", _CONTROL_RE.sub(" ", text)).strip()
    out: list[Segment] = []
    pos = 0
    for m in _LANG_RE.finditer(text):
        if m.start() > pos:
            out.append(Segment(text[pos:m.start()], False))
        if m.group(1).strip():
            out.append(Segment(m.group(1).strip(), True))
        pos = m.end()
    if pos < len(text):
        out.append(Segment(text[pos:], False))
    return out


def display_text(segments: list[Segment]) -> str:
    """The line as written (tags removed, English names kept)."""
    return "".join(s.text for s in segments).strip()


def spoken_text(segments: list[Segment], lang: str) -> str:
    """Plain text for the voice: in SR mode marked English names are respelled for the Croatian voice."""
    parts = []
    for s in segments:
        if s.english and lang == "sr":
            parts.append(_EN_SPOKEN_HR_LOWER.get(s.text.lower(), s.text))
        else:
            parts.append(s.text)
    return "".join(parts).strip()


def ssml_body(segments: list[Segment]) -> str:
    """Inner SSML (goes inside <voice><prosody>): English names wrapped in <lang xml:lang="en-US">."""
    parts = []
    for s in segments:
        if s.english:
            parts.append(f'<lang xml:lang="en-US">{escape(s.text)}</lang>')
        else:
            parts.append(escape(s.text))
    return "".join(parts).strip()


def rate_str(rate: int) -> str:
    return f"{'+' if rate >= 0 else ''}{int(rate)}%"


# synth(text_or_ssml, voice, rate, raw_ssml) -> mp3 bytes; raises on failure.
Synth = Callable[[str, str, str, bool], Awaitable[bytes]]


async def edge_synth(text: str, voice: str, rate: str, raw_ssml: bool) -> bytes:
    import edge_tts  # imported lazily: tests never touch the network

    comm = edge_tts.Communicate(text, voice, rate=rate, connect_timeout=8, receive_timeout=20)
    if raw_ssml:
        # Communicate XML-escapes its text; to send real SSML the escaped chunks are replaced by ours.
        comm.texts = iter([text.encode("utf-8")])
    audio = bytearray()
    async for chunk in comm.stream():
        if chunk["type"] == "audio":
            audio += chunk["data"]
    if not audio:
        raise RuntimeError("no audio")
    return bytes(audio)


class EdgeVoice:
    def __init__(self, synth: Synth = edge_synth, *, cache_size: int = 300, use_ssml: bool = False,
                 concurrency: int = 4) -> None:
        self._synth = synth
        self._cache: OrderedDict[tuple[str, str, str], bytes] = OrderedDict()
        self._cache_size = cache_size
        self._use_ssml = use_ssml
        self._sem = asyncio.Semaphore(concurrency)
        self._inflight: dict[tuple[str, str, str], asyncio.Future[bytes]] = {}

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
    def key(text: str, lang: str, rate: int) -> tuple[str, str, str]:
        segs = parse(text)
        # Marked and unmarked spellings of the same line sound different, so the markup is part of the key.
        return VOICES[lang], rate_str(rate), "|".join(("1" if s.english else "0") + s.text for s in segs)

    async def speak(self, text: str, lang: str, rate: int = 0) -> tuple[bytes, bool]:
        """MP3 for one line and whether it came from the cache. Raises on a service failure."""
        k = self.key(text, lang, rate)
        hit = self.cached(k)
        if hit is not None:
            return hit, True
        # Two windows asking for the same line at once share one synthesis.
        pending = self._inflight.get(k)
        if pending is not None:
            return await asyncio.shield(pending), True
        fut: asyncio.Future[bytes] = asyncio.get_running_loop().create_future()
        self._inflight[k] = fut
        try:
            audio = await self._make(text, lang, rate)
            self._store(k, audio)
            fut.set_result(audio)
            return audio, False
        except Exception as exc:
            fut.set_exception(exc)
            fut.exception()  # mark retrieved: nobody else may be waiting
            raise
        finally:
            self._inflight.pop(k, None)

    async def _make(self, text: str, lang: str, rate: int) -> bytes:
        segs = parse(text)
        voice, r = VOICES[lang], rate_str(rate)
        async with self._sem:
            if self._use_ssml and any(s.english for s in segs):
                try:
                    return await self._synth(ssml_body(segs), voice, r, True)
                except Exception as exc:  # noqa: BLE001  (service refuses SSML: fall back to plain text)
                    log.info("edge-tts refused SSML (%s); using plain text", type(exc).__name__)
            return await self._synth(spoken_text(segs, lang), voice, r, False)
