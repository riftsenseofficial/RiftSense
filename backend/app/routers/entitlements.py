"""What the player's package includes (app/entitlements.py), for the app: GET /api/v1/entitlements."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel

from app.access import NOBODY, access_of
from app.auth import AuthError, bearer_token, verify_user_id
from app.entitlements import FeatureOut
from app.models import SubscriptionTier

router = APIRouter(prefix="/api/v1", tags=["entitlements"])


class EntitlementsOut(BaseModel):
    tier: SubscriptionTier
    source: Literal["subscription", "flag", "founder", "none"]
    expired: bool
    features: dict[str, FeatureOut]
    resets_at: datetime  # when the monthly allowances start again


@router.get("/entitlements", response_model=EntitlementsOut)
async def entitlements(request: Request) -> EntitlementsOut:
    """Works without a login too: then it is the free package."""
    state, now = request.app.state, datetime.now(UTC)
    access, used = NOBODY, {}
    if (token := bearer_token(request.headers.get("authorization"))) is not None:
        try:
            user_id = await verify_user_id(token, state.settings)
        except AuthError:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid_token", headers={"WWW-Authenticate": "Bearer"}) from None
        access, used = await access_of(user_id, state), await state.allowances.used(user_id)
    return EntitlementsOut(tier=access.tier, source=access.source, expired=access.expired, features=state.entitlements.table(access.tier, used),
                           resets_at=datetime(now.year + now.month // 12, now.month % 12 + 1, 1, tzinfo=UTC))
