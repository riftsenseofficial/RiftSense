"""Short voice clips for names: champions, items and objectives, made once and kept.

Why: the voice coach says the same names all the time ("Zhonya's Hourglass", "Baron", "Ahri").
Generating them with server TTS on every line is slow and every name can come out a little
differently. Here every name is spoken ONCE, stored permanently, and served instantly:

  - Clip ids: "champion:Ahri", "item:3157", "objective:baron". The text is the name exactly as the
    game writes it (English names for champions and items, BCS or English for objectives).
  - Storage: Redis (base64, no expiry), so clips survive restarts; a set per language lists the
    ready ones. The first request for a missing clip makes it with the same Edge voice as /tts.
  - Real recordings: an admin can replace any clip with a recorded MP3 (PUT with X-Admin-Key);
    `source` then says "recorded" and the generated one is never made again for it.
  - Server TTS only for the rest: `segments()` cuts a line into clip parts and plain text, so the
    app can play the clips straight from its own cache and send only the remaining words to /tts.

Nothing here talks during a game on its own: it only turns text the app already wants to say
into audio. Riot's rules on what may be said in game are handled where the lines are written.
"""

from __future__ import annotations

import base64
import contextlib
import re
from dataclasses import dataclass

from redis.exceptions import RedisError

from app.cache import peek
from app.services.edge_voice import EdgeVoice, clean_text

LANGS = ("sr", "en")
OBJECTIVES = {
    "baron": {"sr": "Baron", "en": "Baron"},
    "dragon": {"sr": "Zmaj", "en": "Dragon"},
    "elder": {"sr": "Elder zmaj", "en": "Elder Dragon"},
    "herald": {"sr": "Rift Herald", "en": "Rift Herald"},
    "grubs": {"sr": "Voidgrubs", "en": "Voidgrubs"},
    "atakhan": {"sr": "Atakhan", "en": "Atakhan"},
    "tower": {"sr": "Toranj", "en": "Tower"},
    "inhibitor": {"sr": "Inhibitor", "en": "Inhibitor"},
}
KEY = "voice:clip:v1:{lang}:{id}"
SOURCE = "voice:clip:v1:src:{lang}:{id}"
READY = "voice:clips:v1:ready:{lang}"


@dataclass(frozen=True)
class Clip:
    id: str
    kind: str  # champion | item | objective
    text: str


def vocabulary(lang: str, static=None) -> dict[str, Clip]:
    """Every name that gets a clip. Without Data Dragon: the objectives only."""
    out: dict[str, Clip] = {}
    for key, names in OBJECTIVES.items():
        out[f"objective:{key}"] = Clip(f"objective:{key}", "objective", names[lang])
    if static is not None:
        for champ in sorted(static.champions_by_key.values()):
            out[f"champion:{champ}"] = Clip(f"champion:{champ}", "champion", static.display(champ))
        seen = set()
        for item_id, name in sorted(static.item_names.items()):
            name = clean_text(name)
            if not name or name in seen:
                continue  # the same item exists in several modes under different ids: one clip
            seen.add(name)
            out[f"item:{item_id}"] = Clip(f"item:{item_id}", "item", name)
    return out


class ClipLibrary:
    def __init__(self, redis, voice: EdgeVoice) -> None:
        self.redis, self.voice = redis, voice

    async def get(self, lang: str, clip: Clip) -> tuple[bytes, bool]:
        """MP3 of one clip and whether it was already stored. Raises when the voice fails."""
        hit = await peek(self.redis, KEY.format(lang=lang, id=clip.id))
        if hit is not None:
            return base64.b64decode(hit), True
        audio, _ = await self.voice.speak(clip.text, lang, 0)
        with contextlib.suppress(RedisError):  # not stored: the player still hears it
            await self._put(lang, clip.id, audio, "generated")
        return audio, False

    async def _put(self, lang: str, clip_id: str, audio: bytes, source: str) -> None:
        await self.redis.set(KEY.format(lang=lang, id=clip_id), base64.b64encode(audio).decode())
        await self.redis.set(SOURCE.format(lang=lang, id=clip_id), source)
        await self.redis.sadd(READY.format(lang=lang), clip_id)

    async def put_recorded(self, lang: str, clip_id: str, audio: bytes) -> None:
        await self._put(lang, clip_id, audio, "recorded")

    async def source(self, lang: str, clip_id: str) -> str | None:
        return await self.redis.get(SOURCE.format(lang=lang, id=clip_id))

    async def ready(self, lang: str) -> set[str]:
        return set(await self.redis.smembers(READY.format(lang=lang)))

    async def warm(self, lang: str, vocab: dict[str, Clip], limit: int) -> tuple[int, int]:
        """Makes up to `limit` missing clips, one at a time. (made, still missing)."""
        ready = await self.ready(lang)
        missing = [c for cid, c in vocab.items() if cid not in ready]
        made = 0
        for clip in missing[:limit]:
            try:
                await self.get(lang, clip)
                made += 1
            except Exception:  # noqa: BLE001  one failed name must not stop the rest
                continue
        return made, len(missing) - made


def _pattern(vocab: dict[str, Clip]) -> tuple[re.Pattern | None, dict[str, Clip]]:
    by_text = {}
    for c in vocab.values():
        by_text.setdefault(c.text, c)
    if not by_text:
        return None, by_text
    names = sorted(by_text, key=len, reverse=True)  # longest first: "Elder Dragon" before "Dragon"
    rx = re.compile(r"(?<![\w'])(" + "|".join(re.escape(n) for n in names) + r")(?![\w'])")
    return rx, by_text


def segments(text: str, vocab: dict[str, Clip]) -> list[dict]:
    """A line cut into clip parts and plain text, in order:
    [{"text": "Kupi "}, {"clip": "item:3157", "text": "Zhonya's Hourglass"}, {"text": "."}]."""
    line = clean_text(text)
    rx, by_text = _pattern(vocab)
    if rx is None:
        return [{"text": line}] if line else []
    out, pos = [], 0
    for m in rx.finditer(line):
        if m.start() > pos:
            out.append({"text": line[pos:m.start()]})
        out.append({"clip": by_text[m.group(1)].id, "text": m.group(1)})
        pos = m.end()
    if pos < len(line):
        out.append({"text": line[pos:]})
    return out


def exact(text: str, vocab: dict[str, Clip]) -> Clip | None:
    """The clip when the whole line is just one name (punctuation at the end allowed)."""
    line = clean_text(text).rstrip(".!?, ")
    for c in vocab.values():
        if c.text == line:
            return c
    return None
