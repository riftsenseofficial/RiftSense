"""Paywall support. Not behind the paywall itself: free users must reach it to buy a package."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts import ensure_user
from app.auth import current_user_id
from app.deps import db_session
from app.models import TIER_RANK, SubscriptionTier
from app.services.billing import PaddleError, create_checkout, price_for_tier

router = APIRouter(prefix="/api/v1/billing", tags=["billing"])

PLAN_FEATURES = {
    SubscriptionTier.basic: ["Post-Game Analyst: neograničeni izvještaji poslije meča (3 glavne greške)",
                             "Lična Coach memorija grešaka koje ponavljaš",
                             "Analiza izgubljenog zlata i tempa"],
    SubscriptionTier.standard: ["Sve iz Basic paketa", "Pre-game scouting protivnika (OTP, niz pobjeda) na loading ekranu",
                                "In-game live kartice (Alt+O): tajmeri objektiva i upozorenja uživo"],
    SubscriptionTier.premium: ["Sve iz Standard paketa", "Dvosmjerni Voice Coach: pitaš ga glasom (Alt+V), odgovara uživo",
                               "Duboka timeline analitika (CS na 10:00, smrti prije Zmaja/Barona)",
                               "Personalizovani trening plan za tvoj champion pool"],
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
    # A paying player may not have linked a Riot ID yet: the row is made here, the package is
    # still decided only by the Paddle webhook.
    user = await ensure_user(session, user_id, request.app.state.settings.riot_platform)
    if user.paddle_subscription_id and TIER_RANK[user.subscription_tier] >= TIER_RANK[body.tier]:
        # The same or a higher package already runs in Paddle: a second one would be charged as well.
        raise HTTPException(status.HTTP_409_CONFLICT, "already_subscribed")
    try:
        url = await create_checkout(request.app.state.http, request.app.state.settings, user, body.tier)
    except PaddleError as exc:
        code = status.HTTP_503_SERVICE_UNAVAILABLE if str(exc) == "paddle_not_configured" else status.HTTP_502_BAD_GATEWAY
        raise HTTPException(code, str(exc)) from None
    return CheckoutOut(checkout_url=url)
