import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import current_user_id, require_admin
from app.cache import invalidate_subscription
from app.deps import db_session, redis_client
from app.founder import has_founder_pro
from app.models import SubscriptionTier, User
from app.riot import REGIONAL, RiotError
from app.routers.riot_helpers import valid_platform
from app.schemas import SubscriptionUpdate, UserOut, UserRegister, UserUpdate
from app.subscription import is_subscription_active
from app.user_flags import has_vip_or_tester

router = APIRouter(prefix="/api/v1", tags=["users"])


def _out(user: User, vip: bool = False, founder: bool = False) -> UserOut:
    out = UserOut.model_validate(user)
    out.has_active_subscription = is_subscription_active(user.subscription_tier, user.subscription_expires_at)
    if founder and not vip:
        # FOUNDER 100 free month: Premium until founder_claims.pro_until.
        out.subscription_tier = SubscriptionTier.premium
        out.has_active_subscription = True
    if vip:
        # VIP / Tester: every Premium feature, whatever the stored package says.
        out.subscription_tier = SubscriptionTier.premium
        out.has_active_subscription = True
        out.is_vip = True
    return out


async def _detect_platform(request: Request, riot_id: str) -> tuple[str, str | None]:
    default = request.app.state.settings.riot_platform
    riot = request.app.state.riot
    try:
        puuid = (await riot.account_by_riot_id(default, riot_id))["puuid"]
    except (RiotError, KeyError):
        return default, None
    try:
        return (await riot.active_platform(puuid)) or default, puuid
    except RiotError:
        return default, puuid


@router.post("/users/me", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def register_me(
    body: UserRegister,
    request: Request,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> UserOut:
    """Register the logged-in Supabase user with their Riot ID. New users start on free.

    `platform` is optional: without it the server is detected from Riot (account-v1 active region),
    falling back to RIOT_PLATFORM."""
    if await session.get(User, user_id) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_registered")
    platform, puuid = (valid_platform(body.platform) if body.platform else None), None
    if platform is None:
        platform, puuid = await _detect_platform(request, body.riot_id)
    user = User(user_id=user_id, riot_id=body.riot_id, riot_platform=platform, riot_puuid=puuid,
                subscription_tier=SubscriptionTier.free)
    session.add(user)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "riot_id_taken") from None
    await session.refresh(user)
    return _out(user)


@router.get("/users/me", response_model=UserOut)
async def get_me(
    request: Request, user_id: uuid.UUID = Depends(current_user_id), session: AsyncSession = Depends(db_session)
) -> UserOut:
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user_not_registered")
    st = request.app.state
    vip = await has_vip_or_tester(user_id, st.settings, st.redis, st.http)
    paid = user.subscription_tier == SubscriptionTier.premium and is_subscription_active(
        user.subscription_tier, user.subscription_expires_at
    )
    founder = not vip and not paid and await has_founder_pro(user_id, st.settings, st.redis, st.http)
    return _out(user, vip, founder)


@router.patch("/users/me", response_model=UserOut)
async def update_me(
    body: UserUpdate,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> UserOut:
    """Change Riot ID and/or server (e.g. moved from EUNE to EUW)."""
    user = (await session.execute(select(User).where(User.user_id == user_id).with_for_update())).scalar_one_or_none()
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user_not_registered")
    if body.platform is not None:
        user.riot_platform = valid_platform(body.platform)
    if body.riot_id is not None and body.riot_id != user.riot_id:
        user.riot_id = body.riot_id
        user.riot_puuid = None  # looked up again on next use
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "riot_id_taken") from None
    await session.refresh(user)
    return _out(user)


@router.get("/regions", tags=["meta"])
async def regions() -> list[dict]:
    """All supported Riot servers (platform) and their routing region."""
    return [{"platform": p, "region": r} for p, r in REGIONAL.items()]


@router.put("/admin/users/{user_id}/subscription", response_model=UserOut, dependencies=[Depends(require_admin)])
async def set_subscription(
    user_id: uuid.UUID,
    body: SubscriptionUpdate,
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
) -> UserOut:
    """Change a user's package. Will be called by the payment webhook in a later phase."""
    if body.subscription_tier != SubscriptionTier.free and body.subscription_expires_at is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "paid_tier_needs_expiry")
    user = (await session.execute(select(User).where(User.user_id == user_id).with_for_update())).scalar_one_or_none()
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user_not_found")
    user.subscription_tier = body.subscription_tier
    user.subscription_expires_at = body.subscription_expires_at
    await session.commit()
    await session.refresh(user)
    await invalidate_subscription(user_id, redis)
    return _out(user)
