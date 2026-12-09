"""Voice Alerts speech for the desktop app (free, no login): app/services/edge_voice.py.

POST /api/v1/tts  {"text": "...", "lang": "sr" | "en", "rate": -50..50}  ->  audio/mpeg

`text` is one short alert line (at most 300 characters), plain text with č, ć, ž, š, đ. Tags such as
<lang xml:lang="en-US">...</lang> (sent by app 2.3.1) are removed before the voice reads it. A light per-IP limit keeps the free
endpoint from being used as a general TTS service; lines served from the cache are not counted.
503 tts_unavailable when Microsoft's service fails: the app then speaks with the Windows voice.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app.routers.players import _client_ip
from app.services.edge_voice import MAX_TEXT_CHARS, clean_text

router = APIRouter(prefix="/api/v1", tags=["tts"])

LIMIT_WINDOW = 600
LIMIT_NEW_LINES = 60


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    lang: Literal["sr", "en"] = "sr"
    rate: int = Field(0, ge=-50, le=50)


async def _limit(request: Request) -> None:
    redis = request.app.state.redis
    key = f"tts:rl:{_client_ip(request)}"
    n = await redis.incr(key)
    if n == 1:
        await redis.expire(key, LIMIT_WINDOW)
    if n > LIMIT_NEW_LINES:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "rate_limited", headers={"Retry-After": "60"})


@router.post("/tts", response_class=Response,
             responses={200: {"content": {"audio/mpeg": {}}, "description": "MP3 audio"}})
async def tts(body: TTSRequest, request: Request) -> Response:
    if not clean_text(body.text):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "empty_text")
    voice = request.app.state.edge_voice
    key = voice.key(body.text, body.lang, body.rate)
    if voice.cached(key) is None:
        await _limit(request)
    try:
        audio, hit = await voice.speak(body.text, body.lang, body.rate)
    except Exception:  # noqa: BLE001  (network / Microsoft service error: the app falls back to Windows voices)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "tts_unavailable") from None
    return Response(audio, media_type="audio/mpeg",
                    headers={"Cache-Control": "public, max-age=86400", "X-TTS-Cache": "hit" if hit else "miss"})
