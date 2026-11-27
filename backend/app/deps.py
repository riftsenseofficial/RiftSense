import uuid
from collections.abc import AsyncIterator

from fastapi import Request
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.memory import PlayerMemory


async def db_session(request: Request) -> AsyncIterator[AsyncSession]:
    async with request.app.state.sessionmaker() as session:
        yield session


def redis_client(request: Request) -> Redis:
    return request.app.state.redis


def paid_user_id(request: Request) -> uuid.UUID:
    """Set by PaywallMiddleware; only available on paywalled routes."""
    return request.state.user_id


def player_memory(request: Request) -> PlayerMemory:
    return request.app.state.memory_store.for_player(paid_user_id(request))
