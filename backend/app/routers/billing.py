"""Paywall support. Not behind the paywall itself: free users must reach it to buy a package."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts import ensure_user
from app.auth import current_user_id
from app.deps import db_session
from app.models import SubscriptionTier, User
from app.routers.webhooks import publish_package
from app.services.billing import (
    ChangeRefused,
    PaddleError,
    ProfileSyncError,
    change_package,
    create_checkout,
    live_subscription,
    preview_change,
    price_for_tier,
)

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
    if await live_subscription(session, user) is not None:
        # A checkout always makes a new subscription, and the running one would be charged as well.
        raise HTTPException(status.HTTP_409_CONFLICT, "already_subscribed" if user.subscription_tier == body.tier else "change_package")
    try:
        url = await create_checkout(request.app.state.http, request.app.state.settings, user, body.tier, request.app.state.redis)
    except PaddleError as exc:
        raise _paddle_failed(exc) from None
    return CheckoutOut(checkout_url=url)


def _paddle_failed(exc: PaddleError) -> HTTPException:
    code = {"paddle_not_configured": status.HTTP_503_SERVICE_UNAVAILABLE,
            "payment_processing": status.HTTP_409_CONFLICT}.get(str(exc), status.HTTP_502_BAD_GATEWAY)
    return HTTPException(code, str(exc))


class Money(BaseModel):
    amount: str  # in the smallest unit of the currency
    currency: str


class ChangePreview(BaseModel):
    direction: str  # upgrade | downgrade
    due_now: Money | None
    next_bill: Money | None
    then: Money | None
    renews_at: str | None


class ChangeOut(BaseModel):
    tier: SubscriptionTier


async def _change(call, body: CheckoutIn, request: Request, user_id: uuid.UUID, session: AsyncSession):
    if body.tier == SubscriptionTier.free:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "not_a_paid_tier")
    user = await session.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "no_subscription")
    try:
        return await call(session, request.app.state.http, request.app.state.settings, user, body.tier)
    except ChangeRefused as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from None
    except PaddleError as exc:
        raise _paddle_failed(exc) from None


@router.post("/change/preview", response_model=ChangePreview)
async def change_preview(body: CheckoutIn, request: Request, user_id: uuid.UUID = Depends(current_user_id),
                         session: AsyncSession = Depends(db_session)) -> dict:
    """What moving the running subscription to another package costs. Changes nothing."""
    return await _change(preview_change, body, request, user_id, session)


@router.post("/change", response_model=ChangeOut)
async def change(body: CheckoutIn, request: Request, user_id: uuid.UUID = Depends(current_user_id),
                 session: AsyncSession = Depends(db_session)) -> ChangeOut:
    """Moves the running subscription to another package. The app asks the player first, with the amounts."""
    result = await _change(change_package, body, request, user_id, session)
    if result.status == "updated":
        try:
            await publish_package(request.app.state, request.app.state.redis, result)
        except ProfileSyncError:
            pass  # logged; the webhook that follows brings it, and Paddle repeats that one
    return ChangeOut(tier=body.tier)
