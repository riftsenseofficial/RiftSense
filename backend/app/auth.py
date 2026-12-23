import asyncio
import hmac
import logging
import uuid

import jwt
from fastapi import Depends, Header, HTTPException, Request, status

from app.config import Settings, admin_key, gamedata_worker_key, hs256_secret

log = logging.getLogger(__name__)


class AuthError(Exception):
    pass


ASYMMETRIC = ["ES256", "RS256", "EdDSA"]
_jwks_clients: dict[tuple[str, str | None], jwt.PyJWKClient] = {}


def _jwks(url: str, apikey: str | None = None) -> jwt.PyJWKClient:
    """One cached JWKS client per project: keys are kept for an hour and refetched when a new `kid` shows up
    (PyJWT waits 30 s between such refetches, so made-up key ids cannot make the server hammer Supabase).

    A browser-like User-Agent is sent because Supabase sits behind Cloudflare, which can refuse
    Python's default "Python-urllib" agent; that refusal used to turn every ES256 login into a 401.
    """
    cache_key = (url, apikey)
    if cache_key not in _jwks_clients:
        headers = {"User-Agent": "RiftSense-API/1.0 (+https://riftsense.live)", "Accept": "application/json"}
        if apikey:
            headers["apikey"] = apikey
        _jwks_clients[cache_key] = jwt.PyJWKClient(url, lifespan=3600, timeout=10, headers=headers)
    return _jwks_clients[cache_key]


def jwks_url(settings: Settings) -> str | None:
    if settings.supabase_jwks_url:
        return settings.supabase_jwks_url
    if settings.supabase_url:
        return settings.supabase_url.rstrip("/") + "/auth/v1/.well-known/jwks.json"
    return None


def expected_issuer(settings: Settings) -> str | None:
    """Supabase puts `https://<project>.supabase.co/auth/v1` in `iss`."""
    return settings.supabase_url.rstrip("/") + "/auth/v1" if settings.supabase_url else None


def decode_user_id(token: str, settings: Settings) -> uuid.UUID:
    """Validate a Supabase access token and return its user id (`sub`)."""
    return uuid.UUID(decode_claims(token, settings)["sub"])


def decode_claims(token: str, settings: Settings) -> dict:
    """Validate a Supabase access token and return all of its claims (`sub` is a valid UUID).

    New Supabase projects sign with asymmetric keys (ES256/RS256): those are checked against the
    project's JWKS (SUPABASE_URL, which defaults to RiftSense's project), including `iss`, `aud`
    and `exp`. Legacy projects use the HS256 JWT secret (JWT_SECRET).
    """
    options = {"require": ["sub", "exp"], "verify_aud": settings.jwt_audience is not None}
    try:
        alg = jwt.get_unverified_header(token).get("alg")
        if alg in ASYMMETRIC:
            url = jwks_url(settings)
            if url is None:
                raise AuthError("asymmetric token but SUPABASE_URL is not set")
            key = _jwks(url, settings.supabase_anon_key).get_signing_key_from_jwt(token).key
            claims = jwt.decode(token, key, algorithms=ASYMMETRIC, audience=settings.jwt_audience,
                                issuer=expected_issuer(settings), leeway=settings.jwt_leeway_seconds, options=options)
        else:
            secret = hs256_secret(settings)
            if secret is None:
                raise AuthError("HS256 token but JWT_SECRET is not set (only the project's ES256 tokens are accepted)")
            claims = jwt.decode(token, secret, algorithms=[settings.jwt_algorithm],
                                audience=settings.jwt_audience, leeway=settings.jwt_leeway_seconds, options=options)
        uuid.UUID(claims["sub"])
        return claims
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise AuthError(f"{type(exc).__name__}: {exc}") from exc


async def verify_user_id(token: str, settings: Settings) -> uuid.UUID:
    """For request handlers. Checking a token can download the project's keys, which may take seconds: in a
    worker thread that download makes only this request wait, not every player on the server."""
    return await asyncio.to_thread(decode_user_id, token, settings)


def bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        return None
    return token.strip()


def get_settings_dep(request: Request) -> Settings:
    return request.app.state.settings


async def current_user_id(
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings_dep),
) -> uuid.UUID:
    token = bearer_token(authorization)
    if token is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "missing_token")
    try:
        return await verify_user_id(token, settings)
    except AuthError as exc:
        # The reason goes to the server log (never the token itself), so a 401 can be diagnosed on Render.
        log.warning("auth: token rejected (%s)", exc)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid_token") from None


async def current_claims(
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings_dep),
) -> dict:
    """Like current_user_id, but returns every claim of the token (e.g. `email`)."""
    token = bearer_token(authorization)
    if token is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "missing_token")
    try:
        return await asyncio.to_thread(decode_claims, token, settings)
    except AuthError as exc:
        log.warning("auth: token rejected (%s)", exc)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid_token") from None


async def require_admin(
    x_admin_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings_dep),
) -> None:
    expected = admin_key(settings)
    if not x_admin_key or expected is None or not hmac.compare_digest(x_admin_key.encode(), expected.encode()):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "admin_only")


async def require_gamedata_worker(
    x_worker_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings_dep),
) -> None:
    expected = gamedata_worker_key(settings)
    if not x_worker_key or expected is None or not hmac.compare_digest(x_worker_key.encode(), expected.encode()):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "worker_only")
