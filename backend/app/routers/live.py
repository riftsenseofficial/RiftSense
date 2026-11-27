"""In-game coach over WebSocket: /api/v1/coach/live

Auth: the paywall checks the token (Authorization header, or `?token=` since
browser WebSockets can't set headers) before the socket is accepted.

Client -> server: {"type": "snapshot", "data": LiveSnapshot}
Server -> client: {"type": "card", "card": {...}}           (Basic+)
                  {"type": "voice", "text", "audio_b64", "mime"}  (Standard+, critical moments only)
                  {"type": "error", "detail": ...}
"""

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from app.services.live_coach import CoachSettings, LiveCoachSession, LiveSnapshot

router = APIRouter(prefix="/api/v1/coach", tags=["coach"])


@router.websocket("/live")
async def live_coach(ws: WebSocket) -> None:
    state = ws.app.state
    s = state.settings
    session = LiveCoachSession(
        tier=ws.state.subscription_tier,
        settings=CoachSettings(s.live_card_cooldown, s.live_min_gap, s.live_voice_cooldown, s.live_back_gold, s.gemini_live_timeout),
        memory=state.memory_store.for_player(ws.state.user_id),
        tts=state.tts,
        llm=getattr(state, "llm", None),
    )
    await ws.accept()
    try:
        while True:
            msg = await ws.receive_json()
            if not isinstance(msg, dict) or msg.get("type") != "snapshot":
                await ws.send_json({"type": "error", "detail": "expected_snapshot"})
                continue
            try:
                snap = LiveSnapshot.model_validate(msg.get("data"))
            except ValidationError as exc:
                await ws.send_json({"type": "error", "detail": "invalid_snapshot", "errors": exc.errors()[:3]})
                continue
            for out in await session.handle(snap):
                await ws.send_json(out)
    except WebSocketDisconnect:
        return
