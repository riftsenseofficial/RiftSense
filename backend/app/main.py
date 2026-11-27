from contextlib import asynccontextmanager

from fastapi import FastAPI
from qdrant_client import AsyncQdrantClient
from redis.asyncio import Redis

from app import models  # noqa: F401  (registers tables on Base.metadata)
from app.config import Settings, get_settings
from app.db import Base, make_engine, make_sessionmaker
from app.paywall import PaywallMiddleware
from app.routers import coach, matches, users
from app.services.memory import HashingEmbedder, PlayerMemoryStore


def create_app(
    settings: Settings | None = None,
    *,
    redis: Redis | None = None,
    qdrant: AsyncQdrantClient | None = None,
) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = make_engine(settings.database_url)
        if settings.auto_create_tables:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
        r = redis or Redis.from_url(settings.redis_url, decode_responses=True)
        q = qdrant or AsyncQdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_api_key)
        store = PlayerMemoryStore(q, settings.memory_collection, HashingEmbedder(settings.embedding_dim))
        await store.ensure_collection()

        app.state.engine = engine
        app.state.sessionmaker = make_sessionmaker(engine)
        app.state.redis = r
        app.state.memory_store = store
        try:
            yield
        finally:
            await engine.dispose()
            if redis is None:
                await r.aclose()
            if qdrant is None:
                await q.close()

    app = FastAPI(title="RiftSense AI Coach API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.add_middleware(PaywallMiddleware)
    app.include_router(users.router)
    app.include_router(matches.router)
    app.include_router(coach.router)

    @app.get("/health", tags=["meta"])
    async def health() -> dict:
        return {"status": "ok"}

    return app


app = create_app()
