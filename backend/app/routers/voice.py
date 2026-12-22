"""Voice coach (packages with an entry in VOICE_LIMITS; Premium by default): app/services/voice.py.

  GET  /api/v1/coach/voice/status      what is available, the voices, this month's allowance
  POST /api/v1/coach/voice/transcribe  one push-to-talk recording (WAV body) -> its words
  POST /api/v1/coach/voice/answer      the app's facts -> checked paragraphs as they are finished (SSE)
  POST /api/v1/coach/voice/speak       one sentence -> MP3
  GET  /api/v1/admin/voice/usage       (admin) one month per model: audio, characters, tokens, cost

There is no endpoint that accepts an open microphone stream: a recording is one finished request.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import time
import uuid
from collections.abc import AsyncIterator, Coroutine
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.auth import require_admin
from app.deps import paid_user_id
from app.models import SubscriptionTier
from app.routers.personal_coach import _gateway
from app.services import personal_coach
from app.services.voice import MAX_SPOKEN_CHARS, SAMPLE_RATE, VoiceError, VoiceService, month_of

router = APIRouter(prefix="/api/v1", tags=["voice-coach"])
Lang = Literal["en", "sr"]
_tidying: set[asyncio.Task] = set()


def _voice(request: Request) -> VoiceService:
    return request.app.state.voice


def voice_tier(request: Request) -> SubscriptionTier:
    """The paywall already checked that the package is paid and active; here it must include the voice coach."""
    tier, meter = request.state.subscription_tier, _voice(request).meter
    if meter.limits_for(tier) is None:
        need = min((t for t in meter.limits), key=lambda t: list(SubscriptionTier).index(t), default=SubscriptionTier.premium)
        raise HTTPException(status.HTTP_403_FORBIDDEN, {"detail": "upgrade_required", "required": need.value, "tier": SubscriptionTier(tier).value})
    return tier


def _refuse(e: VoiceError) -> HTTPException:
    return HTTPException(e.status, e.code)


async def _until_left(request: Request, work: Coroutine) -> Any:
    """Runs `work`, and cancels it with its provider call when the player closes the request."""
    task = asyncio.create_task(work)
    try:
        while not (await asyncio.wait({task}, timeout=0.25))[0]:
            if await request.is_disconnected():
                return Response(status_code=499)
        return task.result()
    except VoiceError as e:
        raise _refuse(e) from None
    finally:
        if not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


class VoiceInfo(BaseModel):
    id: str
    lang: Lang
    name: str


class Status(BaseModel):
    stt: bool
    tts: bool
    answers: bool
    voices: list[VoiceInfo]
    max_clip_seconds: int
    month: str
    resets_at: datetime
    limits: dict[str, int]
    used: dict[str, int]


@router.get("/coach/voice/status", response_model=Status)
async def voice_status(request: Request, tier: SubscriptionTier = Depends(voice_tier), user_id: uuid.UUID = Depends(paid_user_id)) -> Status:
    v, now = _voice(request), datetime.now(UTC)
    return Status(stt=bool(v.hearing), tts=bool(v.speech), answers=_gateway(request) is not None, voices=[VoiceInfo(id=x.id, lang=x.lang, name=x.name) for x in v.voices],
                  max_clip_seconds=v.settings.voice_max_clip_seconds, month=month_of(now), resets_at=datetime(now.year + now.month // 12, now.month % 12 + 1, 1, tzinfo=UTC),
                  limits=v.meter.limits_for(tier), used=await v.meter.used(user_id))


class Transcript(BaseModel):
    text: str  # empty = no clear speech
    seconds: float
    provider_ms: int


@router.post("/coach/voice/transcribe", response_model=Transcript)
async def transcribe(request: Request, lang: Lang, tier: SubscriptionTier = Depends(voice_tier), user_id: uuid.UUID = Depends(paid_user_id)):
    v, body = _voice(request), bytearray()
    most = (v.settings.voice_max_clip_seconds + 1) * SAMPLE_RATE * 2 + 1024
    async for part in request.stream():
        body += part
        if len(body) > most:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "too_long")
    done = await _until_left(request, v.hear(user_id, tier, bytes(body), lang))
    return done if isinstance(done, Response) else Transcript(text=done.text, seconds=done.ms / 1000, provider_ms=done.provider_ms)


class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_SPOKEN_CHARS)
    lang: Lang
    voice: str | None = Field(default=None, max_length=60)
    rate: int = Field(0, ge=-50, le=50)


@router.post("/coach/voice/speak", response_class=Response, responses={200: {"content": {"audio/mpeg": {}}}})
async def speak(body: SpeakIn, request: Request, tier: SubscriptionTier = Depends(voice_tier), user_id: uuid.UUID = Depends(paid_user_id)):
    done = await _until_left(request, _voice(request).say(user_id, tier, body.text, body.lang, body.voice, body.rate))
    return done if isinstance(done, Response) else Response(done[0], media_type="audio/mpeg", headers={"Cache-Control": "no-store", "X-Voice-Cache": "hit" if done[1] else "miss"})


@router.post("/coach/voice/answer", response_class=StreamingResponse, responses={200: {"content": {"text/event-stream": {}}}})
async def answer(body: personal_coach.ChatIn, request: Request, tier: SubscriptionTier = Depends(voice_tier), user_id: uuid.UUID = Depends(paid_user_id)):
    """`{"type":"paragraph",...}` for every checked paragraph, then `{"type":"done",...}`. With source
    "rules" nothing was usable and the app speaks its own answer."""
    v, gateway, start = _voice(request), _gateway(request), time.monotonic()
    month = None
    if gateway is not None:
        try:
            month = await v.meter.take(user_id, tier, "answers", 1)
        except VoiceError as e:
            raise _refuse(e) from None

    async def events() -> AsyncIterator[str]:
        first, charged, left = None, False, False
        run = personal_coach.stream_answer(gateway, body, player=str(user_id), timeout=v.settings.voice_answer_timeout)
        step: asyncio.Task | None = None
        try:
            while True:
                step = asyncio.create_task(_next(run))
                while not (await asyncio.wait({step}, timeout=0.25))[0]:
                    if await request.is_disconnected():
                        charged = left = True  # the model was already working on it
                        return
                x, now = step.result(), round((time.monotonic() - start) * 1000)
                if x is None:
                    return
                if isinstance(x, personal_coach.Paragraph):
                    first, charged = first or now, True
                    yield _event({"type": "paragraph", **x.model_dump(), "ms": now})
                    continue
                out, end = x
                charged = end is not None and end.provider is not None  # a cached answer is free
                if charged:
                    price = gateway.prices.get(end.model)
                    known = price is not None and end.tokens_in is not None and end.tokens_out is not None
                    await v.meter.record(user_id, month, "answer", f"{end.provider}:{end.model}", tokens_in=end.tokens_in or 0, tokens_out=end.tokens_out or 0,
                                         cost=(end.tokens_in * price[0] + end.tokens_out * price[1]) / 1e6 if known else None)
                yield _event({"type": "done", **out.model_dump(exclude={"paragraphs"}), "first_ms": first, "total_ms": now})
        finally:
            # Its own task: when the player leaves, this generator is cancelled at its next await.
            end_task = asyncio.create_task(tidy(run, step, refund=not charged, left=left))
            _tidying.add(end_task)
            end_task.add_done_callback(_tidying.discard)
            await asyncio.shield(end_task)

    async def tidy(run, step: asyncio.Task | None, *, refund: bool, left: bool) -> None:
        if step is not None and not step.done():
            step.cancel()
            await asyncio.wait({step})
        await run.aclose()
        if month is not None and refund:
            await v.meter.correct(user_id, month, "answers", -1)
        if month is not None and left:
            await v.meter.record(user_id, month, "answer", "cancelled", cost=None)  # its real cost is not known

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


async def _next(run: AsyncIterator) -> Any:
    return await anext(run, None)


def _event(x: dict) -> str:
    return f"data: {json.dumps(x, ensure_ascii=False)}\n\n"


@router.get("/admin/voice/usage", dependencies=[Depends(require_admin)])
async def usage(request: Request, month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$")) -> list[dict]:
    return await _voice(request).meter.report(month or month_of())
