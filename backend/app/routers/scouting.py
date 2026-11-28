import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session, paid_user_id
from app.models import SubscriptionTier
from app.riot import RiotError
from app.routers.riot_helpers import ensure_puuid, resolve_platform, riot_http_error
from app.services.player_scout import ROLES, Seat
from app.services.scouting import ScoutingReport, scout, scout_champ_select
from app.tiers import require_tier

router = APIRouter(prefix="/api/v1/coach", tags=["coach"])


@router.get(
    "/scouting",
    response_model=ScoutingReport,
    dependencies=[Depends(require_tier(SubscriptionTier.standard))],
)
async def pre_game_scouting(
    request: Request,
    platform: str | None = None,
    user_id: uuid.UUID = Depends(paid_user_id),
    session: AsyncSession = Depends(db_session),
) -> ScoutingReport:
    """Standard+. Loading screen / in game: all 10 players from the live game, advice and 3 tips."""
    state = request.app.state
    s = state.settings
    platform = await resolve_platform(request, session, user_id, platform)
    try:
        puuid = await ensure_puuid(session, state.riot, user_id, platform)
        static = await state.ddragon.load()
        return await scout(riot=state.riot, static=static, session=session, platform=platform, puuid=puuid,
                           min_games=s.meta_min_games, llm=getattr(state, "llm", None), redis=state.redis,
                           match_count=s.scout_recent_matches, jungle_timelines=s.scout_jungle_timelines)
    except RiotError as exc:
        raise riot_http_error(exc, "not_in_game") from None


class LobbySeat(BaseModel):
    team: Literal["ally", "enemy"]
    puuid: str | None = Field(default=None, max_length=100)
    riot_id: str | None = Field(default=None, max_length=64)
    champion_id: int | None = Field(default=None, ge=0, le=100_000)
    position: str | None = Field(default=None, max_length=16)
    is_me: bool = False


class LobbyIn(BaseModel):
    platform: str | None = Field(default=None, max_length=8)
    players: list[LobbySeat] = Field(min_length=1, max_length=10)


@router.post(
    "/scouting/lobby",
    response_model=ScoutingReport,
    dependencies=[Depends(require_tier(SubscriptionTier.standard))],
)
async def champ_select_scouting(
    body: LobbyIn,
    request: Request,
    user_id: uuid.UUID = Depends(paid_user_id),
    session: AsyncSession = Depends(db_session),
) -> ScoutingReport:
    """Standard+. Champion select: the app sends the seats it sees in the client (LCU)."""
    state = request.app.state
    s = state.settings
    platform = await resolve_platform(request, session, user_id, body.platform)
    try:
        me_puuid = await ensure_puuid(session, state.riot, user_id, platform)
        static = await state.ddragon.load()
        seats = [
            Seat(team=p.team, puuid=p.puuid or None, riot_id=p.riot_id or None, champion_id=p.champion_id or None,
                 position=(p.position or "").upper() if (p.position or "").upper() in ROLES else None,
                 is_me=p.is_me or (bool(p.puuid) and p.puuid == me_puuid))
            for p in body.players
        ]
        return await scout_champ_select(riot=state.riot, redis=state.redis, static=static, session=session,
                                        platform=platform, seats=seats, min_games=s.meta_min_games,
                                        match_count=s.scout_recent_matches, jungle_timelines=s.scout_jungle_timelines)
    except RiotError as exc:
        raise riot_http_error(exc, "riot_error") from None
