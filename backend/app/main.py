import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from qdrant_client import AsyncQdrantClient
from qdrant_client.http.exceptions import ApiException
from redis.asyncio import Redis
from sqlalchemy import text

from app import migrations, models  # noqa: F401  (models registers tables on Base.metadata)
from app.config import Settings, check_secrets, get_settings
from app.db import Base, make_engine, make_sessionmaker
from app.net import install_log_redaction
from app.entitlements import Entitlements
from app.paywall import PaywallMiddleware
from app.riot import DataDragon, RiotClient
from app.routers import ads, billing, coach, coach_training, costs, entitlements, founder, gamedata, live, matches, meta_public, personal_coach, players, postgame, scouting, tts, users, valorant, voice, webhooks, welcome
from app.services import housekeeping
from app.services.allowance import Allowances
from app.services.ledger import CountTransfer, Ledger
from app.services.llm_gateway import build_gateway
from app.services.prices import PriceBook
from app.services.meta_collector import MetaCollector
from app.services.valorant_collector import ValorantApi, ValorantCollector
from app.services.memory import HashingEmbedder, NullMemoryStore, PlayerMemoryStore
from app.services.edge_voice import EdgeVoice
from app.services.tts import ElevenLabsTTS, NullTTS
from app.services.voice import build_voice

log = logging.getLogger(__name__)


def create_app(
    settings: Settings | None = None,
    *,
    redis: Redis | None = None,
    qdrant: AsyncQdrantClient | None = None,
    http: httpx.AsyncClient | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    install_log_redaction()  # ?token= of the live-coach WebSocket never reaches the logs

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        check_secrets(settings)  # no placeholder secrets in a running server
        engine = make_engine(settings.database_url)
        if settings.auto_create_tables:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
                await migrations.upgrade(conn)
        r = redis or Redis.from_url(settings.redis_url, decode_responses=True)
        # Qdrant (player memory) is optional: without QDRANT_URL, or if it can't be reached at
        # startup, the server still starts and the coach simply remembers nothing.
        q = qdrant
        if q is None and settings.qdrant_url:
            q = AsyncQdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_api_key or None)
        store = NullMemoryStore()
        if q is not None:
            try:
                real = PlayerMemoryStore(q, settings.memory_collection, HashingEmbedder(settings.embedding_dim))
                await real.ensure_collection()
                store = real
            except Exception as exc:  # noqa: BLE001  (any Qdrant/network error must not stop the server)
                log.warning("Qdrant unavailable (%s); player memory is off", type(exc).__name__)
        else:
            log.warning("QDRANT_URL not set; player memory is off")

        app.state.engine = engine
        app.state.sessionmaker = make_sessionmaker(engine)
        app.state.redis = r
        app.state.memory_store = store
        h = http or httpx.AsyncClient(timeout=settings.riot_timeout)
        app.state.http = h
        app.state.riot = RiotClient(h, settings.riot_api_key)
        app.state.ddragon = DataDragon(h, r, settings.ddragon_base)
        app.state.tts = (
            ElevenLabsTTS(h, settings.elevenlabs_api_key, settings.elevenlabs_voice_id, settings.elevenlabs_model)
            if settings.elevenlabs_api_key
            else NullTTS()
        )
        app.state.ledger = Ledger(app.state.sessionmaker)
        app.state.allowances = Allowances(app.state.sessionmaker)
        app.state.edge_voice = EdgeVoice(cache_size=settings.tts_cache_size, ledger=app.state.ledger)
        app.state.llm = build_gateway(settings, h, r, app.state.ledger)
        app.state.voice = build_voice(settings, h, r, app.state.sessionmaker, app.state.llm, app.state.edge_voice, app.state.ledger)
        app.state.prices = PriceBook(app.state.sessionmaker, settings)
        keeper = asyncio.create_task(housekeeping.run_forever(app.state))
        collector_task = None
        if settings.meta_collector_enabled and settings.riot_api_key:
            app.state.meta_collector = MetaCollector(settings, app.state.riot, app.state.ddragon, r,
                                                     app.state.sessionmaker)
            collector_task = asyncio.create_task(app.state.meta_collector.run_forever())
        val_task = None
        if settings.valorant_collector_enabled and settings.valorant_api_key:
            app.state.valorant_collector = ValorantCollector(
                settings, ValorantApi(h, settings.valorant_api_key), r, app.state.sessionmaker)
            val_task = asyncio.create_task(app.state.valorant_collector.run_forever())
        try:
            yield
        finally:
            for task in (keeper, collector_task, val_task):
                if task is not None:
                    task.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await task
            await app.state.ledger.flush()
            await engine.dispose()
            if http is None:
                await h.aclose()
            if redis is None:
                await r.aclose()
            if qdrant is None and q is not None:
                await q.close()

    app = FastAPI(title="RiftSense AI Coach API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.entitlements = Entitlements(settings.entitlements, lambda: app.state.voice.meter.limits if settings.voice_enabled else {})
    app.add_middleware(PaywallMiddleware)
    # Added last = outermost, so preflights and 401/402/403 paywall replies also carry CORS headers.
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=False,
                       allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"], allow_headers=["Authorization", "Content-Type"])

    @app.exception_handler(ApiException)
    async def memory_down(request, exc: ApiException) -> JSONResponse:
        """Qdrant did not answer. An empty list would tell the player that they made no mistakes."""
        log.error("player memory unavailable (%s)", type(exc).__name__)
        return JSONResponse({"detail": "memory_unavailable"}, status_code=503)

    app.add_middleware(CountTransfer)
    app.include_router(users.router)
    app.include_router(entitlements.router)
    app.include_router(costs.router)
    app.include_router(matches.router)
    app.include_router(coach.router)
    if settings.lol_coach_kb_enabled:
        app.include_router(coach_training.router)
    app.include_router(personal_coach.router)
    if settings.voice_enabled:
        app.include_router(voice.router)
    app.include_router(scouting.router)
    app.include_router(postgame.router)
    app.include_router(live.router)
    app.include_router(webhooks.router)
    app.include_router(billing.router)
    app.include_router(meta_public.router)
    app.include_router(players.router)
    app.include_router(tts.router)
    app.include_router(welcome.router)
    app.include_router(ads.router)
    app.include_router(founder.router)
    app.include_router(valorant.router)
    app.include_router(gamedata.router)

    @app.get("/health", tags=["meta"])
    async def health() -> dict:
        return {"status": "ok"}

    @app.get("/health/ready", tags=["meta"])
    async def ready(response: Response) -> dict:
        """Can it serve players: the database and Redis answer. /health only says that the process runs."""
        async def database() -> None:
            async with app.state.sessionmaker() as s:
                await s.execute(text("SELECT 1"))

        async def cache() -> None:
            await app.state.redis.ping()

        parts = {}
        for name, check in (("database", database), ("cache", cache)):
            try:
                await asyncio.wait_for(check(), 3)
                parts[name] = "ok"
            except Exception as exc:  # noqa: BLE001
                log.error("not ready: %s: %s", name, type(exc).__name__)
                parts[name] = "failed"
        ok = all(v == "ok" for v in parts.values())
        response.status_code = 200 if ok else 503
        return {"status": "ok" if ok else "failed", **parts}

    return app


app = create_app()
