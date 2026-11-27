import os
import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fakeredis import FakeAsyncRedis
from httpx import ASGITransport, AsyncClient
from qdrant_client import AsyncQdrantClient
from sqlalchemy import text

from app.config import Settings
from app.main import create_app

TEST_DB = os.getenv("TEST_DATABASE_URL", "postgresql+asyncpg://postgres:postgres@localhost:5432/riftsense_test")
SECRET = "test-secret-at-least-32-bytes-long-xx"
ADMIN = "test-admin-key"


@pytest.fixture
def settings() -> Settings:
    return Settings(
        database_url=TEST_DB,
        jwt_secret=SECRET,
        admin_api_key=ADMIN,
        meta_min_games=1,
        memory_collection="player_memory_test",
    )


@pytest.fixture
async def app(settings):
    application = create_app(
        settings, redis=FakeAsyncRedis(decode_responses=True), qdrant=AsyncQdrantClient(location=":memory:")
    )
    async with application.router.lifespan_context(application):
        async with application.state.engine.begin() as conn:
            await conn.execute(text("TRUNCATE match_summaries, users RESTART IDENTITY CASCADE"))
        yield application


@pytest.fixture
async def client(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


def make_token(user_id: uuid.UUID, *, secret: str = SECRET, expires_in: int = 3600, aud: str = "authenticated") -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {"sub": str(user_id), "aud": aud, "iat": now, "exp": now + timedelta(seconds=expires_in)},
        secret,
        algorithm="HS256",
    )


def auth(user_id: uuid.UUID) -> dict:
    return {"Authorization": f"Bearer {make_token(user_id)}"}


async def register(client: AsyncClient, riot_id: str | None = None) -> uuid.UUID:
    uid = uuid.uuid4()
    r = await client.post("/api/v1/users/me", json={"riot_id": riot_id or f"Player{uid.hex[:6]}#EUW"}, headers=auth(uid))
    assert r.status_code == 201, r.text
    return uid


async def set_tier(client: AsyncClient, uid: uuid.UUID, tier: str, expires_in_days: float | None = 30):
    exp = None if expires_in_days is None else (datetime.now(UTC) + timedelta(days=expires_in_days)).isoformat()
    r = await client.put(
        f"/api/v1/admin/users/{uid}/subscription",
        json={"subscription_tier": tier, "subscription_expires_at": exp},
        headers={"X-Admin-Key": ADMIN},
    )
    assert r.status_code == 200, r.text
    return r.json()


async def paid_user(client: AsyncClient, tier: str = "premium") -> uuid.UUID:
    uid = await register(client)
    await set_tier(client, uid, tier)
    return uid
