"""Paywall middleware.

Every request whose path starts with one of `settings.paywalled_prefixes` must carry a valid Supabase
bearer token, and the player's package must include the feature behind the route (app/entitlements.py).
Anything else is refused before it reaches a route:

  401 missing_token / invalid_token
  429 too_many_requests      (COACH_REQUESTS_PER_MINUTE of one player)
  402 subscription_required  (no active package: free, or a paid one that has ended)
  403 upgrade_required       (an active package that does not include the feature)

WebSockets under the same prefix are closed before accept with 4401 / 4429 / 4402 / 4409.

Users with a VIP or Tester flag and FOUNDER 100 players in their free month pass as Premium
(app/access.py). Deleting one's own stored data needs a login, not a package.
"""

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.access import access_of
from app.auth import AuthError, bearer_token, verify_user_id
from app.entitlements import OWN_DATA, route_feature
from app.models import SubscriptionTier
from app.net import over_limit


class PaywallMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)

        state = scope["app"].state
        settings = state.settings
        path: str = scope["path"]
        if not any(path == p or path.startswith(p.rstrip("/") + "/") for p in settings.paywalled_prefixes):
            return await self.app(scope, receive, send)

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        token = bearer_token(headers.get("authorization"))
        if token is None and scope["type"] == "websocket":
            # Browser WebSockets can't set headers, so the token may come as ?token=
            from urllib.parse import parse_qs

            token = (parse_qs(scope.get("query_string", b"").decode()).get("token") or [None])[0]
        if token is None:
            return await _reject(scope, receive, send, 401, {"detail": "missing_token"})
        try:
            user_id = await verify_user_id(token, settings)
        except AuthError:
            return await _reject(scope, receive, send, 401, {"detail": "invalid_token"})

        if await over_limit(state.redis, f"coach:rl:{user_id}", settings.coach_requests_per_minute, 60):
            return await _reject(scope, receive, send, 429, {"detail": "too_many_requests"})

        access = await access_of(user_id, state)
        feature = route_feature(path)
        if (scope.get("method"), path.rstrip("/")) not in OWN_DATA and not state.entitlements.allows(feature, access.tier):
            if access.tier == SubscriptionTier.free:
                return await _reject(scope, receive, send, 402, {
                    "detail": "subscription_required", "tier": access.stored.value, "expired": access.expired})
            need = state.entitlements.required(feature)
            return await _reject(scope, receive, send, 403, {"detail": {
                "detail": "upgrade_required", "required": need.value if need else None, "tier": access.tier.value}})

        scope.setdefault("state", {})
        scope["state"]["user_id"] = user_id
        scope["state"]["subscription_tier"] = access.tier
        return await self.app(scope, receive, send)


WS_CLOSE_CODES = {401: 4401, 402: 4402, 403: 4409, 429: 4429}


async def _reject(scope: Scope, receive: Receive, send: Send, code: int, body: dict) -> None:
    if scope["type"] == "websocket":
        await receive()  # websocket.connect
        reason = body["detail"] if isinstance(body["detail"], str) else body["detail"]["detail"]
        await send({"type": "websocket.close", "code": WS_CLOSE_CODES[code], "reason": reason})
        return
    headers = {401: {"WWW-Authenticate": "Bearer"}, 429: {"Retry-After": "60"}}.get(code)
    await JSONResponse(body, status_code=code, headers=headers)(scope, receive, send)
