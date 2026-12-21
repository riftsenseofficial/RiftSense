"""Voice Alerts speech for the desktop app (free, no login): app/services/edge_voice.py.

POST /api/v1/tts  {"text": "...", "lang": "sr" | "en", "rate": -50..50}  ->  audio/mpeg

`text` is one short alert line (at most 300 characters), plain text with č, ć, ž, š, đ. Tags such as
<lang xml:lang="en-US">...</lang> (sent by app 2.3.1) are removed before the voice reads it. A light per-IP limit keeps the free
endpoint from being used as a general TTS service; lines served from the cache are not counted.
503 tts_unavailable when Microsoft's service fails: the app then speaks with the Windows voice.

Name clips (app/services/voice_clips.py): champions, items and objectives are spoken once and kept.
  GET  /api/v1/tts/clips?lang=sr            manifest: every clip id, its text, and whether it is ready
  GET  /api/v1/tts/clips/{lang}/{clip_id}   MP3 of one name (made on the first request, then stored)
  POST /api/v1/tts/segments                 a line cut into clip parts and plain text
  PUT  /api/v1/tts/clips/{lang}/{clip_id}   (admin) replace a clip with a real recording
  POST /api/v1/tts/clips/warm               (admin) make up to `limit` missing clips now
A /tts line that is only one name is answered from the clip store (X-TTS-Clip: hit).
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from pydantic import BaseModel, Field

from app.auth import require_admin
from app.routers.players import _client_ip
from app.services import voice_clips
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
    if body.rate == 0:
        clip = voice_clips.exact(body.text, await _vocab(request, body.lang, fetch=False))
        if clip is not None:
            try:
                audio, hit = await _library(request).get(body.lang, clip)
                return Response(audio, media_type="audio/mpeg",
                                headers={"Cache-Control": "public, max-age=86400", "X-TTS-Cache": "hit" if hit else "miss",
                                         "X-TTS-Clip": "hit" if hit else "new"})
            except Exception:  # noqa: BLE001  fall through to the normal line
                pass
    key = voice.key(body.text, body.lang, body.rate)
    if voice.cached(key) is None:
        await _limit(request)
    try:
        audio, hit = await voice.speak(body.text, body.lang, body.rate)
    except Exception:  # noqa: BLE001  (network / Microsoft service error: the app falls back to Windows voices)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "tts_unavailable") from None
    return Response(audio, media_type="audio/mpeg",
                    headers={"Cache-Control": "public, max-age=86400", "X-TTS-Cache": "hit" if hit else "miss"})


# ---- name clips --------------------------------------------------------------

Lang = Literal["sr", "en"]
CLIP_ID = r"^(champion|item|objective):[A-Za-z0-9_]{1,40}$"
MAX_CLIP_BYTES = 512 * 1024


def _library(request: Request) -> voice_clips.ClipLibrary:
    return voice_clips.ClipLibrary(request.app.state.redis, request.app.state.edge_voice)


async def _vocab(request: Request, lang: str, *, fetch: bool = True) -> dict[str, voice_clips.Clip]:
    """Names with clips. fetch=False never goes to Data Dragon: only names already cached (the
    /tts hot path must not wait for a download)."""
    dd = getattr(request.app.state, "ddragon", None)
    static = None
    if dd is not None:
        try:
            if fetch or await request.app.state.redis.exists(dd.KEY):
                static = await dd.load()
        except Exception:  # noqa: BLE001  without Data Dragon only the objectives have clips
            static = None
    return voice_clips.vocabulary(lang, static)


class ClipInfo(BaseModel):
    id: str
    kind: str
    text: str
    ready: bool


class ClipManifest(BaseModel):
    lang: str
    total: int
    ready: int
    clips: list[ClipInfo]


@router.get("/tts/clips", response_model=ClipManifest)
async def clip_manifest(request: Request, lang: Lang = "sr",
                        kind: Literal["champion", "item", "objective"] | None = None) -> ClipManifest:
    vocab = await _vocab(request, lang)
    ready = await _library(request).ready(lang)
    clips = [ClipInfo(id=c.id, kind=c.kind, text=c.text, ready=c.id in ready)
             for c in vocab.values() if kind is None or c.kind == kind]
    return ClipManifest(lang=lang, total=len(clips), ready=sum(c.ready for c in clips), clips=clips)


@router.get("/tts/clips/{lang}/{clip_id}", response_class=Response,
            responses={200: {"content": {"audio/mpeg": {}}, "description": "MP3 audio"}})
async def clip_audio(request: Request, lang: Lang, clip_id: str = Path(pattern=CLIP_ID)) -> Response:
    vocab = await _vocab(request, lang)
    clip = vocab.get(clip_id)
    if clip is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown_clip")
    lib = _library(request)
    if clip_id not in await lib.ready(lang):
        await _limit(request)  # making a new clip counts like a new /tts line
    try:
        audio, hit = await lib.get(lang, clip)
    except Exception:  # noqa: BLE001
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "tts_unavailable") from None
    return Response(audio, media_type="audio/mpeg",
                    headers={"Cache-Control": "public, max-age=604800", "X-TTS-Clip": "hit" if hit else "new",
                             "X-Clip-Source": await lib.source(lang, clip_id) or "generated"})


class SegmentsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    lang: Lang = "sr"


class Segment(BaseModel):
    text: str
    clip: str | None = None  # clip id: play the stored clip; None: send this text to /tts


@router.post("/tts/segments", response_model=list[Segment])
async def tts_segments(body: SegmentsRequest, request: Request) -> list[Segment]:
    return [Segment(**s) for s in voice_clips.segments(body.text, await _vocab(request, body.lang, fetch=False))]


@router.put("/tts/clips/{lang}/{clip_id}", status_code=status.HTTP_204_NO_CONTENT,
            dependencies=[Depends(require_admin)])
async def clip_upload(request: Request, lang: Lang, clip_id: str = Path(pattern=CLIP_ID)) -> None:
    """Replace a clip with a real recording (MP3 body)."""
    if clip_id not in await _vocab(request, lang):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown_clip")
    audio = await request.body()
    if not audio or len(audio) > MAX_CLIP_BYTES or not (audio[:3] == b"ID3" or audio[:1] == b"\xff"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "not_mp3")
    await _library(request).put_recorded(lang, clip_id, audio)


class WarmResult(BaseModel):
    made: int
    missing: int


@router.post("/tts/clips/warm", response_model=WarmResult, dependencies=[Depends(require_admin)])
async def clip_warm(request: Request, lang: Lang = "sr", limit: int = Query(default=50, ge=1, le=500)) -> WarmResult:
    made, missing = await _library(request).warm(lang, await _vocab(request, lang), limit)
    return WarmResult(made=made, missing=missing)
