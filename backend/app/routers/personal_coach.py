"""Personal coach: the written answer (paid packages) and the usage report of the language models."""

from __future__ import annotations

import asyncio
import contextlib
import uuid

from fastapi import APIRouter, Depends, Query, Request, Response

from app.auth import require_admin
from app.deps import paid_user_id
from app.services import personal_coach
from app.services.allowance import budget_for
from app.services.llm_gateway import LLMGateway

router = APIRouter(prefix="/api/v1", tags=["personal-coach"])


def _gateway(request: Request) -> LLMGateway | None:
    llm = getattr(request.app.state, "llm", None)
    return llm if isinstance(llm, LLMGateway) else None


@router.post("/coach/chat", response_model=personal_coach.ChatOut)
async def chat(body: personal_coach.ChatIn, request: Request, user_id: uuid.UUID = Depends(paid_user_id)):
    """The app's facts in, worded paragraphs out. Nothing of the question or the facts is stored under the
    player: only a count of the day, and the answer under a hash for a few hours. When the player closes
    the question, the call to the model is cancelled too."""
    work = asyncio.create_task(personal_coach.answer(
        _gateway(request), body, player=str(user_id), timeout=request.app.state.settings.personal_coach_timeout,
        budget=budget_for(request.app.state, request.state.subscription_tier, user_id, "ai_text_analysis")))
    try:
        while not (await asyncio.wait({work}, timeout=0.25))[0]:
            if await request.is_disconnected():
                return Response(status_code=499)
        return work.result()
    finally:
        if not work.done():
            work.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await work


@router.get("/admin/llm/usage", dependencies=[Depends(require_admin)])
async def usage(request: Request, days: int = Query(default=7, ge=1, le=40)) -> list[dict]:
    gateway = _gateway(request)
    return await gateway.usage(days) if gateway else []
