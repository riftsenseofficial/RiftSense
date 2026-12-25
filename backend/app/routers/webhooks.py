import json
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import invalidate_subscription
from app.deps import db_session, redis_client
from app.services.billing import (
    BillingResult,
    PaddleError,
    ProfileSyncError,
    apply_adjustment,
    apply_event,
    forget_checkout,
    stop_surplus,
    sync_profile_package,
    verify_signature,
)

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/webhooks", tags=["billing"])


async def publish_package(state, redis: Redis, result: BillingResult) -> bool:
    """The new package reaches the paywall (cache) and the app, which reads it from Supabase `profiles`.
    False when Supabase is not configured; ProfileSyncError when it did not take it."""
    await invalidate_subscription(result.user_id, redis)
    try:
        await sync_profile_package(state.http, state.settings, result.user_id, result.tier, result.expires_at)
        return True
    except ProfileSyncError as exc:
        log.error("paddle: package of %s saved in Postgres but NOT in Supabase profiles (%s)", result.user_id, exc)
        if str(exc) != "supabase_not_configured":
            raise
        return False


@router.post("/paddle")
async def paddle(
    request: Request,
    background: BackgroundTasks,
    paddle_signature: str | None = Header(default=None),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
) -> dict:
    settings = request.app.state.settings
    if not settings.paddle_webhook_secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "webhook_not_configured")
    body = await request.body()
    if not verify_signature(settings.paddle_webhook_secret, body, paddle_signature):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid_signature")
    try:
        payload = json.loads(body)
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid_json") from None

    if not isinstance(payload, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid_json")

    http = request.app.state.http
    if str(payload.get("event_type", "")).startswith("adjustment."):
        try:
            result = await apply_adjustment(session, http, payload, settings)
        except PaddleError as exc:
            log.error("paddle: refund not applied (%s)", exc)
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "refund_not_checked") from None
    else:
        result = await apply_event(session, payload, settings)
        if result.user_id is not None:
            await forget_checkout(redis, result.user_id)
            if settings.paddle_api_key:
                # After the answer: Paddle waits five seconds at most.
                background.add_task(stop_surplus, request.app.state.sessionmaker, http, settings, result.user_id)
    synced = None
    if result.user_id is not None and result.status == "updated":
        try:
            synced = await publish_package(request.app.state, redis, result)
        except ProfileSyncError:
            # 503 = Paddle retries the event later; applying it again is safe (same result).
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "profile_sync_failed") from None
    # Otherwise 200 for a verified event, so Paddle doesn't retry events we chose to ignore.
    return {
        "status": result.status,
        "reason": result.reason,
        "tier": result.tier.value if result.tier else None,
        "expires_at": result.expires_at.isoformat() if result.expires_at else None,
        "profile_synced": synced,
    }
