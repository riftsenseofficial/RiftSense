"""Cloud deploy settings: database URL from the host and the /health check (no database needed)."""
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.main import create_app


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("postgres://u:p@db:5432/x", "postgresql+asyncpg://u:p@db:5432/x"),
        ("postgresql://u:p@db:5432/x", "postgresql+asyncpg://u:p@db:5432/x"),
        ("postgresql+asyncpg://u:p@db:5432/x", "postgresql+asyncpg://u:p@db:5432/x"),
    ],
)
def test_database_url_gets_asyncpg_driver(given, expected):
    assert Settings(_env_file=None, database_url=given).database_url == expected


def test_riot_key_comes_from_environment(monkeypatch):
    monkeypatch.setenv("RIOT_API_KEY", "RGAPI-from-env")
    assert Settings(_env_file=None).riot_api_key == "RGAPI-from-env"


async def test_health_answers_without_backing_services():
    app = create_app(Settings(_env_file=None, meta_collector_enabled=False))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        r = await c.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


async def test_server_starts_without_qdrant(settings):
    """No QDRANT_URL, or an unreachable one: startup succeeds and player memory is simply off."""
    import httpx
    from fakeredis import FakeAsyncRedis

    from app.services.memory import NullMemoryStore
    from app.schemas import MistakeIn

    for url in (None, "http://127.0.0.1:1"):
        s = Settings(**{**settings.model_dump(), "qdrant_url": url})
        app = create_app(s, redis=FakeAsyncRedis(decode_responses=True), http=httpx.AsyncClient())
        async with app.router.lifespan_context(app):
            assert isinstance(app.state.memory_store, NullMemoryStore)
            memory = app.state.memory_store.for_player(uuid.uuid4())
            assert await memory.search("anything") == []
            assert await memory.recent() == []
            saved = await memory.add_mistake(MistakeIn(text="died to gank without vision", champion="Ahri"))
            assert saved.text == "died to gank without vision"  # echoed back, nothing stored
            assert await memory.recent() == []
