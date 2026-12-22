import json
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import invalidate_subscription
from app.deps import db_session, redis_client
from app.services.billing import ProfileSyncError, apply_event, sync_profile_package, verify_signature

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/webhooks", tags=["billing"])


@router.post("/paddle")
async def paddle(
    request: Request,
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

    result = await apply_event(session, payload, settings)
    synced = None
    if result.user_id is not None and result.status == "updated":
        await invalidate_subscription(result.user_id, redis)
        # The app reads the package from Supabase `profiles`: mirror what the server decided there.
        try:
            await sync_profile_package(request.app.state.http, settings, result.user_id, result.tier, result.expires_at)
            synced = True
        except ProfileSyncError as exc:
            synced = False
            log.error("paddle: package of %s saved in Postgres but NOT in Supabase profiles (%s)", result.user_id, exc)
            if str(exc) != "supabase_not_configured":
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
