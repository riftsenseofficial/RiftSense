"""v2.5.0 POST /api/v1/welcome-email. No database: Redis is fakeredis, Resend is a mock transport."""

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import jwt
import pytest
from fakeredis import FakeAsyncRedis
from httpx import ASGITransport, AsyncClient
from qdrant_client import AsyncQdrantClient

from app.main import create_app
from app.routers.welcome import render

from .conftest import SECRET


def token(email: str | None, uid: uuid.UUID | None = None) -> dict:
    now = datetime.now(UTC)
    claims = {"sub": str(uid or uuid.uuid4()), "aud": "authenticated", "iat": now, "exp": now + timedelta(hours=1)}
    if email:
        claims["email"] = email
    return {"Authorization": f"Bearer {jwt.encode(claims, SECRET, algorithm='HS256')}"}


@pytest.fixture
def sent() -> list:
    return []


@pytest.fixture
async def welcome_client(settings, sent, request):
    status = getattr(request, "param", 200)

    def handler(req: httpx.Request) -> httpx.Response:
        sent.append(req)
        return httpx.Response(status, json={"id": "em_1"})

    s = settings.model_copy(update={"auto_create_tables": False, "resend_api_key": "re_test"})
    application = create_app(s, redis=FakeAsyncRedis(decode_responses=True), qdrant=AsyncQdrantClient(location=":memory:"),
                             http=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    async with application.router.lifespan_context(application):
        async with AsyncClient(transport=ASGITransport(app=application), base_url="http://test") as c:
            yield c


async def test_needs_login(welcome_client):
    r = await welcome_client.post("/api/v1/welcome-email", json={})
    assert r.status_code == 401


async def test_sends_once_to_the_token_email(welcome_client, sent):
    uid = uuid.uuid4()
    r = await welcome_client.post("/api/v1/welcome-email", json={"full_name": "Marko <b>Marković</b>"}, headers=token("a@b.com", uid))
    assert r.json() == {"sent": True, "reason": None}
    assert len(sent) == 1
    body = sent[0].read().decode()
    assert '"to":["a@b.com"]' in body.replace(" ", "")
    assert "<b>" not in body  # the name is escaped
    r2 = await welcome_client.post("/api/v1/welcome-email", json={}, headers=token("a@b.com", uid))
    assert r2.json()["reason"] == "already_sent" and len(sent) == 1


async def test_token_without_email(welcome_client, sent):
    r = await welcome_client.post("/api/v1/welcome-email", json={}, headers=token(None))
    assert r.json() == {"sent": False, "reason": "no_email_in_token"} and not sent


@pytest.mark.parametrize("welcome_client", [500], indirect=True)
async def test_provider_error_can_retry(welcome_client, sent):
    uid = uuid.uuid4()
    r = await welcome_client.post("/api/v1/welcome-email", json={}, headers=token("a@b.com", uid))
    assert r.json()["reason"] == "email_provider_error"
    r2 = await welcome_client.post("/api/v1/welcome-email", json={}, headers=token("a@b.com", uid))
    assert r2.json()["reason"] == "email_provider_error" and len(sent) == 2


async def test_not_configured(settings):
    s = settings.model_copy(update={"auto_create_tables": False, "resend_api_key": None})
    application = create_app(s, redis=FakeAsyncRedis(decode_responses=True), qdrant=AsyncQdrantClient(location=":memory:"))
    async with application.router.lifespan_context(application):
        async with AsyncClient(transport=ASGITransport(app=application), base_url="http://test") as c:
            r = await c.post("/api/v1/welcome-email", json={}, headers=token("a@b.com"))
    assert r.json() == {"sent": False, "reason": "email_not_configured"}


def test_render_languages():
    assert render("Ana Anić", "sr")[0] == "Dobrodošao u RiftSense"
    assert "Hi Ana," in render("Ana Anić", "en")[2]
