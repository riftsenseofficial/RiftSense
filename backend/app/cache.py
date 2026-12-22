"""Redis cache for subscription status, so the paywall doesn't hit Postgres on every request."""

import contextlib
import json
import logging
import uuid
from dataclasses import dataclass
from datetime import datetime

from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models import SubscriptionTier, User


log = logging.getLogger(__name__)


@dataclass(frozen=True)
class SubscriptionStatus:
    tier: SubscriptionTier
    expires_at: datetime | None


def _key(user_id: uuid.UUID) -> str:
    return f"sub:{user_id}"


async def get_subscription(
    user_id: uuid.UUID, redis: Redis, sessionmaker: async_sessionmaker, ttl: int
) -> SubscriptionStatus | None:
    try:
        cached = await redis.get(_key(user_id))
    except RedisError as exc:  # Redis down: read Postgres, never lock out a paying player
        log.warning("subscription cache unavailable (%s)", type(exc).__name__)
        cached = None
    if cached is not None:
        data = json.loads(cached)
        exp = datetime.fromisoformat(data["exp"]) if data["exp"] else None
        return SubscriptionStatus(SubscriptionTier(data["tier"]), exp)

    async with sessionmaker() as session:
        row = (
            await session.execute(
                select(User.subscription_tier, User.subscription_expires_at).where(User.user_id == user_id)
            )
        ).first()
    if row is None:
        return None
    status = SubscriptionStatus(row[0], row[1])
    payload = {"tier": status.tier.value, "exp": status.expires_at.isoformat() if status.expires_at else None}
    with contextlib.suppress(RedisError):
        await redis.set(_key(user_id), json.dumps(payload), ex=ttl)
    return status


async def invalidate_subscription(user_id: uuid.UUID, redis: Redis) -> None:
    await redis.delete(_key(user_id))
