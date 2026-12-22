import uuid

from fastapi import HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User
from app.riot import RiotClient, RiotError, RiotNotConfigured, RiotNotFound, RiotRateLimited, regional_for


def valid_platform(platform: str) -> str:
    platform = platform.strip().lower()
    try:
        regional_for(platform)
    except ValueError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "unknown_platform") from None
    return platform


async def resolve_platform(request: Request, session: AsyncSession, user_id: uuid.UUID, platform: str | None) -> str:
    """Explicit ?platform= wins, otherwise the server saved on the user's account."""
    if platform:
        return valid_platform(platform)
    user = await session.get(User, user_id)
    return valid_platform(user.riot_platform if user and user.riot_platform else request.app.state.settings.riot_platform)


async def ensure_puuid(session: AsyncSession, riot: RiotClient, user_id: uuid.UUID, platform: str) -> str:
    """PUUIDs are global across Riot servers, so one lookup is enough."""
    user = await session.get(User, user_id)
    if user is None or not user.riot_id and not user.riot_puuid:
        # No Riot ID linked yet (the app asks the player to link one on this detail).
        raise HTTPException(status.HTTP_403_FORBIDDEN, "user_not_registered")
    if user.riot_puuid:
        return user.riot_puuid
    account = await riot.account_by_riot_id(platform, user.riot_id)
    user.riot_puuid = account["puuid"]
    await session.commit()
    return user.riot_puuid


def riot_http_error(exc: RiotError, not_found: str) -> HTTPException:
    if isinstance(exc, RiotNotFound):
        return HTTPException(status.HTTP_404_NOT_FOUND, not_found)
    if isinstance(exc, RiotRateLimited):
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "riot_rate_limited",
                             headers={"Retry-After": str(exc.retry_after)})
    if isinstance(exc, RiotNotConfigured):
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "riot_not_configured")
    return HTTPException(status.HTTP_502_BAD_GATEWAY, "riot_error")
