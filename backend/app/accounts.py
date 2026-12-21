"""Server-side account rows (Postgres `users`) for every valid Supabase login.

Before, a row was made only by POST /api/v1/users/me, which the app calls fire-and-forget after the
player links a Riot ID. A player who paid, or a VIP / FOUNDER, without that row got
403 user_not_registered from the paywall and from checkout. Now any request with a valid token
gets a free row on first use; the Riot ID is filled in later (POST or PATCH /users/me).
"""

import uuid

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import SubscriptionTier, User


def _insert(user_id: uuid.UUID, platform: str):
    return (
        insert(User)
        .values(user_id=user_id, riot_id=None, riot_platform=platform, subscription_tier=SubscriptionTier.free)
        .on_conflict_do_nothing(index_elements=[User.user_id])
    )


async def ensure_user(session: AsyncSession, user_id: uuid.UUID, default_platform: str) -> User:
    """The user's row, created on the free package when missing (safe under concurrent calls)."""
    user = await session.get(User, user_id)
    if user is not None:
        return user
    await session.execute(_insert(user_id, default_platform))
    await session.commit()
    return await session.get(User, user_id, populate_existing=True)


async def ensure_user_row(sessionmaker: async_sessionmaker, user_id: uuid.UUID, default_platform: str) -> None:
    async with sessionmaker() as session:
        await session.execute(_insert(user_id, default_platform))
        await session.commit()
