import uuid

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session, paid_user_id
from app.models import SubscriptionTier
from app.riot import RiotError
from app.routers.riot_helpers import resolve_platform, ensure_puuid, riot_http_error
from app.services.scouting import ScoutingReport, scout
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
    """Standard+. Call from the loading screen: scouts the enemy team and returns 3 tips."""
    state = request.app.state
    platform = await resolve_platform(request, session, user_id, platform)
    try:
        puuid = await ensure_puuid(session, state.riot, user_id, platform)
        static = await state.ddragon.load()
        return await scout(riot=state.riot, static=static, session=session, platform=platform, puuid=puuid,
                           min_games=state.settings.meta_min_games, llm=getattr(state, "llm", None))
    except RiotError as exc:
        raise riot_http_error(exc, "not_in_game") from None
