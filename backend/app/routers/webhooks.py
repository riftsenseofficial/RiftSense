import json

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import invalidate_subscription
from app.deps import db_session, redis_client
from app.services.billing import apply_event, verify_signature

router = APIRouter(prefix="/api/v1/webhooks", tags=["billing"])


@router.post("/lemonsqueezy")
async def lemonsqueezy(
    request: Request,
    x_signature: str | None = Header(default=None),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
) -> dict:
    settings = request.app.state.settings
    if not settings.lemonsqueezy_signing_secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "webhook_not_configured")
    body = await request.body()
    if not verify_signature(settings.lemonsqueezy_signing_secret, body, x_signature):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid_signature")
    try:
        payload = json.loads(body)
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid_json") from None

    result = await apply_event(session, payload, settings)
    if result.user_id is not None and result.status == "updated":
        await invalidate_subscription(result.user_id, redis)
    # Always 200 for a verified event, so LemonSqueezy doesn't retry events we chose to ignore.
    return {
        "status": result.status,
        "reason": result.reason,
        "tier": result.tier.value if result.tier else None,
        "expires_at": result.expires_at.isoformat() if result.expires_at else None,
    }
