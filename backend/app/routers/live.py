"""In-game coach over WebSocket: /api/v1/coach/live

Auth: the paywall checks the token (Authorization header, or `?token=` since
browser WebSockets can't set headers) before the socket is accepted. By default live
cards need Standard or Premium: Basic is closed with 4409 "upgrade_required"
(app/entitlements.py). Written and spoken lines use the monthly allowance `live_ai_text`;
without it the cards keep the text of the rules.

Client -> server: {"type": "snapshot", "data": LiveSnapshot}
                  {"type": "question", "text": "..."}                       (Premium)
                  {"type": "question", "audio_b64": "...", "mime": "audio/webm"} (Premium, push-to-talk clip)
Server -> client: {"type": "card", "card": {...}}           (Standard+)
                  {"type": "voice", "text", "audio_b64", "mime"}  (Premium, critical moments only)
                  {"type": "answer", "question", "text", "audio_b64", "mime", "source"}  (Premium)
                  {"type": "error", "detail": ...}
"""

import base64
import binascii

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from app.services.allowance import player_llm, player_tts
from app.services.live_coach import AUDIO_MIMES, MAX_AUDIO_BYTES, CoachSettings, LiveCoachSession, LiveSnapshot

router = APIRouter(prefix="/api/v1/coach", tags=["coach"])


@router.websocket("/live")
async def live_coach(ws: WebSocket) -> None:
    state, tier, player = ws.app.state, ws.state.subscription_tier, ws.state.user_id
    s = state.settings
    session = LiveCoachSession(
        tier=tier,
        settings=CoachSettings(s.live_card_cooldown, s.live_min_gap, s.live_voice_cooldown, s.live_back_gold,
                               s.gemini_live_timeout, s.live_question_cooldown, s.live_max_questions,
                               s.gemini_question_timeout),
        memory=state.memory_store.for_player(player),
        tts=player_tts(state, tier, player),
        llm=player_llm(state, tier, player, "live_card", "live_ai_text"),
        question_llm=player_llm(state, tier, player, "live_question", "live_ai_text"),
        questions=state.entitlements.allows("live_questions", tier),
    )
    await ws.accept()
    try:
        while True:
            try:
                msg = await ws.receive_json()
            except (ValueError, KeyError):  # not JSON, or a binary frame: keep the session alive
                await ws.send_json({"type": "error", "detail": "invalid_json"})
                continue
            if isinstance(msg, dict) and msg.get("type") == "question":
                await ws.send_json(await _question(session, msg))
                continue
            if not isinstance(msg, dict) or msg.get("type") != "snapshot":
                await ws.send_json({"type": "error", "detail": "expected_snapshot"})
                continue
            try:
                snap = LiveSnapshot.model_validate(msg.get("data"))
            except ValidationError as exc:
                await ws.send_json({"type": "error", "detail": "invalid_snapshot", "errors": exc.errors(include_url=False, include_context=False, include_input=False)[:3]})
                continue
            for out in await session.handle(snap):
                await ws.send_json(out)
    except WebSocketDisconnect:
        return


async def _question(session: LiveCoachSession, msg: dict) -> dict:
    text = msg.get("text") if isinstance(msg.get("text"), str) else None
    audio = None
    if msg.get("audio_b64") is not None:
        mime = str(msg.get("mime") or "").split(";")[0].strip().lower()
        if mime not in AUDIO_MIMES:
            return {"type": "error", "detail": "unsupported_audio"}
        raw = msg["audio_b64"]
        if not isinstance(raw, str) or len(raw) > MAX_AUDIO_BYTES * 4 // 3 + 4:
            return {"type": "error", "detail": "audio_too_large"}
        try:
            audio = (base64.b64decode(raw, validate=True), mime)
        except (binascii.Error, ValueError):
            return {"type": "error", "detail": "invalid_audio"}
        if not audio[0]:
            audio = None
    return await session.ask(text=text, audio=audio)
