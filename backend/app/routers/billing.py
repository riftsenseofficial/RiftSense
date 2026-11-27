"""Paywall support. Not behind the paywall itself: free users must reach it to buy a package."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import current_user_id
from app.deps import db_session
from app.models import SubscriptionTier, User
from app.services.billing import PaddleError, create_checkout, price_for_tier

router = APIRouter(prefix="/api/v1/billing", tags=["billing"])

PLAN_FEATURES = {
    SubscriptionTier.basic: ["Tekstualne in-game kartice sa savjetima", "Post-game: 3 najveće greške", "Lična memorija grešaka"],
    SubscriptionTier.standard: ["Sve iz Basic paketa", "Pre-game scouting protivnika", "Tekstualni savjeti uživo u toku meča"],
    SubscriptionTier.premium: ["Sve iz Standard paketa", "AI Voice Coach: trener ti govori uživo u toku meča",
                               "Duboka post-game analiza sa tačnim vremenima (CS na 10:00, smrti prije objektiva)"],
}
PLAN_NAMES = {SubscriptionTier.basic: "Basic", SubscriptionTier.standard: "Standard", SubscriptionTier.premium: "Premium"}


class Plan(BaseModel):
    tier: SubscriptionTier
    name: str
    price_label: str | None
    features: list[str]
    available: bool


class CheckoutIn(BaseModel):
    tier: SubscriptionTier


class CheckoutOut(BaseModel):
    checkout_url: str


@router.get("/plans", response_model=list[Plan])
async def plans(request: Request) -> list[Plan]:
    s = request.app.state.settings
    return [
        Plan(tier=t, name=PLAN_NAMES[t], price_label=s.paddle_price_labels.get(t.value), features=f,
             available=bool(s.paddle_api_key and price_for_tier(s, t)))
        for t, f in PLAN_FEATURES.items()
    ]


@router.post("/checkout", response_model=CheckoutOut)
async def checkout(
    body: CheckoutIn,
    request: Request,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> CheckoutOut:
    """Returns a Paddle checkout URL for the chosen package; the client opens it in the browser."""
    if body.tier == SubscriptionTier.free:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "not_a_paid_tier")
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "user_not_registered")
    try:
        url = await create_checkout(request.app.state.http, request.app.state.settings, user, body.tier)
    except PaddleError as exc:
        code = status.HTTP_503_SERVICE_UNAVAILABLE if str(exc) == "paddle_not_configured" else status.HTTP_502_BAD_GATEWAY
        raise HTTPException(code, str(exc)) from None
    return CheckoutOut(checkout_url=url)
