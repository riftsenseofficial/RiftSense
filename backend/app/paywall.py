"""Paywall middleware.

Every request whose path starts with one of `settings.paywalled_prefixes`
must carry a valid Supabase bearer token of a registered user with an
active paid package (basic / standard / premium, not expired). Anything
else is rejected before it reaches a route:

  401 missing_token / invalid_token
  402 subscription_required  (free tier, or paid tier that has expired)

WebSockets under the same prefix are closed before accept with 4401/4402.

A valid token without a `users` row gets a free row on the spot (app/accounts.py), so VIP, Tester
and FOUNDER players are never stopped with 403 before their flags are checked.

Users with a VIP or Tester flag (Supabase `user_flags`, see app/user_flags.py) pass as Premium,
and so does a FOUNDER 100 player during the free month (founder_claims.pro_until, app/founder.py).

The expiry is checked on every request, so a cached status can never
extend a subscription past subscription_expires_at.
"""

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.accounts import ensure_user_row
from app.auth import AuthError, bearer_token, decode_user_id
from app.cache import SubscriptionStatus, get_subscription
from app.founder import has_founder_pro
from app.models import SubscriptionTier
from app.subscription import is_subscription_active
from app.user_flags import has_vip_or_tester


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
            user_id = decode_user_id(token, settings)
        except AuthError:
            return await _reject(scope, receive, send, 401, {"detail": "invalid_token"})

        status = await get_subscription(user_id, state.redis, state.sessionmaker, settings.subscription_cache_ttl)
        if status is None:
            await ensure_user_row(state.sessionmaker, user_id, settings.riot_platform)
            status = SubscriptionStatus(SubscriptionTier.free, None)

        tier = status.tier
        active = is_subscription_active(status.tier, status.expires_at)
        if tier != SubscriptionTier.premium or not active:
            # VIP / Tester (set by the site admin) = every Premium feature. Fail-closed lookup.
            if await has_vip_or_tester(user_id, settings, state.redis, state.http) or await has_founder_pro(
                user_id, settings, state.redis, state.http
            ):
                tier, active = SubscriptionTier.premium, True

        if not active:
            body = {
                "detail": "subscription_required",
                "tier": status.tier.value,
                "expired": status.tier != SubscriptionTier.free,
            }
            return await _reject(scope, receive, send, 402, body)

        scope.setdefault("state", {})
        scope["state"]["user_id"] = user_id
        scope["state"]["subscription_tier"] = tier
        return await self.app(scope, receive, send)


WS_CLOSE_CODES = {401: 4401, 402: 4402, 403: 4403}


async def _reject(scope: Scope, receive: Receive, send: Send, code: int, body: dict) -> None:
    if scope["type"] == "websocket":
        await receive()  # websocket.connect
        await send({"type": "websocket.close", "code": WS_CLOSE_CODES[code], "reason": body["detail"]})
        return
    headers = {"WWW-Authenticate": "Bearer"} if code == 401 else None
    await JSONResponse(body, status_code=code, headers=headers)(scope, receive, send)
