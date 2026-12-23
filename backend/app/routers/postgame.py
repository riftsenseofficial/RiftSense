import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session, paid_user_id, player_memory
from app.riot import RiotError, RiotNotFound
from app.routers.riot_helpers import resolve_platform, ensure_puuid, riot_http_error
from app.services.allowance import player_llm
from app.services.memory import PlayerMemory
from app.services.postgame import PostGameReport, analyse

router = APIRouter(prefix="/api/v1/coach", tags=["coach"])


class PostGameIn(BaseModel):
    # Either a Match-V5 id ("EUN1_123") or the numeric game id the League client shows (LCU gameId).
    match_id: str | None = Field(default=None, min_length=3, max_length=32, pattern=r"^[A-Z0-9]+_\d+$")
    game_id: int | None = Field(default=None, gt=0)
    platform: str | None = None

    @model_validator(mode="after")
    def _one_id(self):
        if (self.match_id is None) == (self.game_id is None):
            raise ValueError("send exactly one of match_id or game_id")
        return self


@router.post("/postgame", response_model=PostGameReport)
async def post_game(
    body: PostGameIn,
    request: Request,
    user_id: uuid.UUID = Depends(paid_user_id),
    session: AsyncSession = Depends(db_session),
    memory: PlayerMemory = Depends(player_memory),
) -> PostGameReport:
    """All paid tiers: top 3 mistakes, saved to the player's memory. Premium: deep analysis with exact times."""
    state = request.app.state
    platform = await resolve_platform(request, session, user_id, body.platform)
    tier = request.state.subscription_tier
    deep = state.entitlements.allows("deep_timeline", tier)
    match_id = body.match_id or f"{platform.upper()}_{body.game_id}"
    try:
        puuid = await ensure_puuid(session, state.riot, user_id, platform)
        match = await state.riot.match(platform, match_id)
        try:
            timeline = await state.riot.timeline(platform, match_id)
        except RiotNotFound:  # some modes and old games have none: the analysis then has no exact times
            timeline = None
        static = await state.ddragon.load()
    except RiotError as exc:
        raise riot_http_error(exc, "match_not_found") from None
    try:
        return await analyse(session=session, memory=memory, static=static, user_id=user_id, match=match,
                             timeline=timeline, puuid=puuid, deep=deep, min_games=state.settings.postgame_min_games,
                             llm=player_llm(state, tier, user_id, "postgame_deep" if deep else "postgame"),
                             knowledge_min_games=state.settings.knowledge_min_games, platform=platform)
    except LookupError:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "player_not_in_match") from None
