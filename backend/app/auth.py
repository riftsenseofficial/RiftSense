import hmac
import uuid

import jwt
from fastapi import Depends, Header, HTTPException, Request, status

from app.config import Settings


class AuthError(Exception):
    pass


def decode_user_id(token: str, settings: Settings) -> uuid.UUID:
    """Validate a Supabase access token and return its user id (`sub`)."""
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            audience=settings.jwt_audience,
            options={"require": ["sub", "exp"], "verify_aud": settings.jwt_audience is not None},
        )
        return uuid.UUID(claims["sub"])
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise AuthError(str(exc)) from exc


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
        return decode_user_id(token, settings)
    except AuthError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid_token") from None


async def require_admin(
    x_admin_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings_dep),
) -> None:
    if not x_admin_key or not hmac.compare_digest(x_admin_key, settings.admin_api_key):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "admin_only")
