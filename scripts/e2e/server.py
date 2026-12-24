"""The RiftSense server for the end-to-end tests: the real one, with test secrets and its own database.

Riot is replaced by scripts/e2e/world.ts. Nothing is read from backend/.env. A real language model is used only
when E2E_GEMINI_KEY is given (scripts/e2e/coach.ts).
"""
import os
import sys
from pathlib import Path

import httpx
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
os.environ.setdefault("ADMIN_API_KEY", os.environ["E2E_ADMIN_KEY"])
os.environ.setdefault("JWT_SECRET", os.environ["E2E_SECRET"])

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402


class Riot(httpx.AsyncBaseTransport):
    """api.riotgames.com -> the fake on this PC; everything else goes where it always goes."""

    def __init__(self):
        self.real = httpx.AsyncHTTPTransport(retries=1)

    async def handle_async_request(self, request):
        host = request.url.host
        if host.endswith(".riotgames.com") and ".api." in host:
            url = request.url.copy_with(scheme="http", host="127.0.0.1", port=int(os.environ["E2E_RIOT_PORT"]),
                                        raw_path=f"/{host.split('.')[0]}".encode() + request.url.raw_path)
            request = httpx.Request(request.method, url, headers={"accept": "application/json"})
        elif host.endswith(("supabase.co", "paddle.com", "resend.com")):
            raise httpx.ConnectError("not in a test")
        return await self.real.handle_async_request(request)

    async def aclose(self):
        await self.real.aclose()


settings = Settings(
    _env_file=None,
    database_url=os.environ["E2E_DATABASE_URL"],
    redis_url=os.environ.get("E2E_REDIS_URL", "redis://127.0.0.1:6379/9"),
    qdrant_url=os.environ.get("E2E_QDRANT_URL", "http://127.0.0.1:6333"),
    memory_collection="player_memory_e2e",
    jwt_secret=os.environ["E2E_SECRET"], supabase_url=None, admin_api_key=os.environ["E2E_ADMIN_KEY"],
    riot_api_key="RGAPI-e2e", riot_platform="eun1", meta_collector_enabled=False, valorant_collector_enabled=False,
    gemini_api_key=os.environ.get("E2E_GEMINI_KEY") or None, gemini_model=os.environ.get("E2E_GEMINI_MODEL") or "gemini-3.6-flash",
    paddle_environment="sandbox",
)
app = create_app(settings, http=httpx.AsyncClient(transport=Riot(), timeout=settings.riot_timeout))

async def empty_database():
    """Every run starts without the accounts of the last one. Only ever the database of these tests."""
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine

    engine = create_async_engine(settings.database_url)
    if engine.url.database != "riftsense_e2e":
        raise SystemExit("E2E_DATABASE_URL has to be a database named riftsense_e2e")
    async with engine.begin() as c:
        await c.execute(text("DROP SCHEMA public CASCADE"))
        await c.execute(text("CREATE SCHEMA public"))
    await engine.dispose()


if __name__ == "__main__":
    if os.environ.get("E2E_FRESH"):
        import asyncio

        asyncio.run(empty_database())
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ["E2E_API_PORT"]), log_level="info")
