"""Paywall middleware.

Every request whose path starts with one of `settings.paywalled_prefixes`
must carry a valid Supabase bearer token of a registered user with an
active paid package (basic / standard / premium, not expired). Anything
else is rejected before it reaches a route:

  401 missing_token / invalid_token
  403 user_not_registered
  402 subscription_required  (free tier, or paid tier that has expired)

The expiry is checked on every request, so a cached status can never
extend a subscription past subscription_expires_at.
"""

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth import AuthError, bearer_token, decode_user_id
from app.cache import get_subscription
from app.models import SubscriptionTier
from app.subscription import is_subscription_active


class PaywallMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        state = scope["app"].state
        settings = state.settings
        path: str = scope["path"]
        if not any(path == p or path.startswith(p.rstrip("/") + "/") for p in settings.paywalled_prefixes):
            return await self.app(scope, receive, send)

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        token = bearer_token(headers.get("authorization"))
        if token is None:
            return await _reject(scope, receive, send, 401, {"detail": "missing_token"})
        try:
            user_id = decode_user_id(token, settings)
        except AuthError:
            return await _reject(scope, receive, send, 401, {"detail": "invalid_token"})

        status = await get_subscription(user_id, state.redis, state.sessionmaker, settings.subscription_cache_ttl)
        if status is None:
            return await _reject(scope, receive, send, 403, {"detail": "user_not_registered"})

        if not is_subscription_active(status.tier, status.expires_at):
            body = {
                "detail": "subscription_required",
                "tier": status.tier.value,
                "expired": status.tier != SubscriptionTier.free,
            }
            return await _reject(scope, receive, send, 402, body)

        scope.setdefault("state", {})
        scope["state"]["user_id"] = user_id
        scope["state"]["subscription_tier"] = status.tier
        return await self.app(scope, receive, send)


async def _reject(scope: Scope, receive: Receive, send: Send, code: int, body: dict) -> None:
    headers = {"WWW-Authenticate": "Bearer"} if code == 401 else None
    await JSONResponse(body, status_code=code, headers=headers)(scope, receive, send)
