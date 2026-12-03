"""Supabase access tokens: ES256 via the project's JWKS (default project), HS256 fallback, iss/aud/exp."""

import json
import time
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from app import auth as auth_mod
from app.config import Settings

PROJECT = "https://jczkzdbyaryhtjenmnji.supabase.co"
ISS = PROJECT + "/auth/v1"
SECRET = "hs256-secret-at-least-32-bytes-long-xx"


def _settings(**kw) -> Settings:
    return Settings(_env_file=None, jwt_secret=SECRET, **kw)


@pytest.fixture
def es_key(monkeypatch):
    key = ec.generate_private_key(ec.SECP256R1())
    jwk = jwt.PyJWK.from_dict({**json.loads(jwt.algorithms.ECAlgorithm.to_jwk(key.public_key())), "kid": "k1"})
    seen = {}

    class FakeJWKS:
        def get_signing_key_from_jwt(self, token):
            assert jwt.get_unverified_header(token)["kid"] == "k1"
            return jwk

    def fake(url, apikey=None):
        seen["url"] = url
        return FakeJWKS()

    monkeypatch.setattr(auth_mod, "_jwks", fake)
    return key, seen


def _es(key, **claims) -> str:
    body = {"sub": str(uuid.uuid4()), "aud": "authenticated", "iss": ISS, "exp": int(time.time()) + 600, **claims}
    return jwt.encode(body, key, algorithm="ES256", headers={"kid": "k1"})


def test_default_project_accepts_es256_without_env(es_key):
    key, seen = es_key
    uid = uuid.uuid4()
    s = _settings()  # no SUPABASE_URL on the host
    assert auth_mod.decode_user_id(_es(key, sub=str(uid)), s) == uid
    assert seen["url"] == PROJECT + "/auth/v1/.well-known/jwks.json"


def test_es256_rejects_wrong_issuer_audience_expired_and_forged(es_key):
    key, _ = es_key
    s = _settings()
    for bad in (_es(key, iss="https://evil.supabase.co/auth/v1"), _es(key, aud="anon"),
                _es(key, exp=int(time.time()) - 3600),
                _es(ec.generate_private_key(ec.SECP256R1()))):
        with pytest.raises(auth_mod.AuthError):
            auth_mod.decode_user_id(bad, s)


def test_es256_small_clock_skew_allowed(es_key):
    key, _ = es_key
    assert auth_mod.decode_user_id(_es(key, exp=int(time.time()) - 5), _settings())


def test_hs256_fallback_still_works():
    uid = uuid.uuid4()
    tok = jwt.encode({"sub": str(uid), "aud": "authenticated", "exp": int(time.time()) + 600}, SECRET, algorithm="HS256")
    assert auth_mod.decode_user_id(tok, _settings()) == uid
    with pytest.raises(auth_mod.AuthError):
        auth_mod.decode_user_id(jwt.encode({"sub": str(uid), "aud": "authenticated", "exp": int(time.time()) + 600},
                                           "wrong-secret-at-least-32-bytes-long-x", algorithm="HS256"), _settings())


def test_jwks_client_sends_user_agent_and_apikey():
    auth_mod._jwks_clients.clear()
    c = auth_mod._jwks(PROJECT + "/auth/v1/.well-known/jwks.json", "sb_publishable_x")
    assert c.headers["User-Agent"].startswith("RiftSense-API") and c.headers["apikey"] == "sb_publishable_x"
    assert auth_mod._jwks(PROJECT + "/auth/v1/.well-known/jwks.json", "sb_publishable_x") is c
