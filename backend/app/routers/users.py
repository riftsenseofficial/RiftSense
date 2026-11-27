import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import current_user_id, require_admin
from app.cache import invalidate_subscription
from app.deps import db_session, redis_client
from app.models import SubscriptionTier, User
from app.schemas import SubscriptionUpdate, UserOut, UserRegister
from app.subscription import is_subscription_active

router = APIRouter(prefix="/api/v1", tags=["users"])


def _out(user: User) -> UserOut:
    out = UserOut.model_validate(user)
    out.has_active_subscription = is_subscription_active(user.subscription_tier, user.subscription_expires_at)
    return out


@router.post("/users/me", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def register_me(
    body: UserRegister,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> UserOut:
    """Register the logged-in Supabase user with their Riot ID. New users start on free."""
    if await session.get(User, user_id) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_registered")
    user = User(user_id=user_id, riot_id=body.riot_id, subscription_tier=SubscriptionTier.free)
    session.add(user)
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "riot_id_taken") from None
    await session.refresh(user)
    return _out(user)


@router.get("/users/me", response_model=UserOut)
async def get_me(user_id: uuid.UUID = Depends(current_user_id), session: AsyncSession = Depends(db_session)) -> UserOut:
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user_not_registered")
    return _out(user)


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
