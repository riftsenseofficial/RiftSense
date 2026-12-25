import logging
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts import ensure_user
from app.auth import current_user_id, require_admin
from app.cache import invalidate_subscription
from app.deps import db_session, redis_client
from app.founder import has_founder_pro
from app.models import BillingSubscription, CoachProgress, FeatureUsage, MatchSummary, SubscriptionTier, User, VoiceAllowance, VoiceModelUsage
from app.net import over_limit
from app.riot import REGIONAL, RiotError
from app.routers.riot_helpers import valid_platform
from app.services.account_deletion import ActiveSubscription, delete_account
from app.services.billing import ProfileSyncError, sync_profile_package
from app.schemas import SubscriptionUpdate, UserOut, UserRegister, UserUpdate
from app.subscription import is_subscription_active
from app.user_flags import has_vip_or_tester

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1", tags=["users"])


def _out(user: User, vip: bool = False, founder: bool = False) -> UserOut:
    out = UserOut.model_validate(user)
    out.has_active_subscription = is_subscription_active(user.subscription_tier, user.subscription_expires_at)
    if founder and not vip:
        # FOUNDER 100 free month: Premium until founder_claims.pro_until.
        out.subscription_tier = SubscriptionTier.premium
        out.has_active_subscription = True
    if vip:
        # VIP / Tester: every Premium feature, whatever the stored package says.
        out.subscription_tier = SubscriptionTier.premium
        out.has_active_subscription = True
        out.is_vip = True
    return out


async def _detect_platform(request: Request, riot_id: str) -> tuple[str, str | None]:
    default = request.app.state.settings.riot_platform
    riot = request.app.state.riot
    try:
        puuid = (await riot.account_by_riot_id(default, riot_id))["puuid"]
    except (RiotError, KeyError):
        return default, None
    try:
        return (await riot.active_platform(puuid)) or default, puuid
    except RiotError:
        return default, puuid


@router.post("/users/me", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def register_me(
    body: UserRegister,
    request: Request,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> UserOut:
    """Link the logged-in Supabase user's Riot ID. New users start on free.

    The account row may already exist (made on the first valid login, without a Riot ID): then the
    Riot ID is filled in. A row that already has one answers 409 already_registered (use PATCH).

    `platform` is optional: without it the server is detected from Riot (account-v1 active region),
    falling back to RIOT_PLATFORM."""
    existing = await session.get(User, user_id)
    if existing is not None and existing.riot_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_registered")
    platform, puuid = (valid_platform(body.platform) if body.platform else None), None
    if platform is None:
        platform, puuid = await _detect_platform(request, body.riot_id)
    if existing is None:
        user = User(user_id=user_id, riot_id=body.riot_id, riot_platform=platform, riot_puuid=puuid,
                    subscription_tier=SubscriptionTier.free)
        session.add(user)
    else:
        user = existing
        user.riot_id, user.riot_platform, user.riot_puuid = body.riot_id, platform, puuid
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "riot_id_taken") from None
    await session.refresh(user)
    return _out(user)


@router.get("/users/me", response_model=UserOut)
async def get_me(
    request: Request, user_id: uuid.UUID = Depends(current_user_id), session: AsyncSession = Depends(db_session)
) -> UserOut:
    return await _with_flags(await ensure_user(session, user_id, request.app.state.settings.riot_platform), request)


async def _with_flags(user: User, request: Request) -> UserOut:
    """The account with Premium from the VIP / Tester flag or a founder month counted in."""
    st, user_id = request.app.state, user.user_id
    vip = await has_vip_or_tester(user_id, st.settings, st.redis, st.http)
    paid = user.subscription_tier == SubscriptionTier.premium and is_subscription_active(
        user.subscription_tier, user.subscription_expires_at
    )
    founder = not vip and not paid and await has_founder_pro(user_id, st.settings, st.redis, st.http)
    return _out(user, vip, founder)


@router.patch("/users/me", response_model=UserOut)
async def update_me(
    body: UserUpdate,
    request: Request,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> UserOut:
    """Change Riot ID and/or server (e.g. moved from EUNE to EUW)."""
    await ensure_user(session, user_id, request.app.state.settings.riot_platform)
    user = (await session.execute(select(User).where(User.user_id == user_id).with_for_update())).scalar_one_or_none()
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user_not_registered")
    if body.platform is not None:
        user.riot_platform = valid_platform(body.platform)
    if body.riot_id is not None and body.riot_id != user.riot_id:
        user.riot_id = body.riot_id
        user.riot_puuid = None  # looked up again on next use
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "riot_id_taken") from None
    await session.refresh(user)
    return await _with_flags(user, request)


@router.get("/users/me/export")
async def export_me(
    request: Request, user_id: uuid.UUID = Depends(current_user_id), session: AsyncSession = Depends(db_session)
) -> dict:
    """Everything this server stores about the signed-in player, as one JSON document. No package needed.
    The profile in Supabase and the data on the player's own computer are not on this server."""
    st = request.app.state
    if await over_limit(st.redis, f"export:rl:{user_id}", 10, 3600):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too_many_requests", headers={"Retry-After": "3600"})
    user = await session.get(User, user_id)
    out: dict = {"made_at": datetime.now(UTC), "account": None if user is None else _row(user)}
    for name, table in (("matches", MatchSummary), ("subscriptions", BillingSubscription), ("training_progress", CoachProgress), ("allowances", FeatureUsage),
                        ("voice_allowance", VoiceAllowance), ("voice_usage", VoiceModelUsage)):
        out[name] = [_row(r) for r in await session.scalars(select(table).where(table.user_id == user_id))]
    try:
        out["remembered_mistakes"] = await st.memory_store.for_player(user_id).recent(limit=10_000)
    except Exception as exc:  # noqa: BLE001  the rest is still given, and the gap is named
        log.error("export: player memory of %s not read (%s)", user_id, type(exc).__name__)
        out["remembered_mistakes"], out["missing"] = None, ["remembered_mistakes"]
    return out


def _row(r) -> dict:
    return {c.key: getattr(r, c.key) for c in type(r).__table__.columns}


class DeleteAccountIn(BaseModel):
    # Typed by the player, so the account is never deleted by an accidental call.
    confirm: str


@router.delete("/users/me")
async def delete_me(
    body: DeleteAccountIn,
    request: Request,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> dict:
    """Delete the signed-in player's account and data (see app/services/account_deletion.py).

    Body {"confirm": "DELETE"}. 409 active_subscription while a paid Paddle subscription runs.
    `complete` is false when a part could not be removed (e.g. Supabase unreachable): calling again
    is safe and finishes the rest."""
    if body.confirm != "DELETE":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "confirm_with_DELETE")
    st = request.app.state
    try:
        rep = await delete_account(user_id, session, st.redis, st.memory_store.for_player(user_id), st.settings, st.http)
    except ActiveSubscription:
        raise HTTPException(status.HTTP_409_CONFLICT, "active_subscription") from None
    complete = rep.postgres and rep.memory and rep.cache and rep.supabase in ("deleted", "not_found")
    log.info("account deleted: %s (supabase=%s, notes=%s)", user_id, rep.supabase, rep.notes)
    return {"deleted": True, "complete": complete, "supabase": rep.supabase, "notes": rep.notes}


@router.get("/regions", tags=["meta"])
async def regions() -> list[dict]:
    """All supported Riot servers (platform) and their routing region."""
    return [{"platform": p, "region": r} for p, r in REGIONAL.items()]


@router.put("/admin/users/{user_id}/subscription", response_model=UserOut, dependencies=[Depends(require_admin)])
async def set_subscription(
    user_id: uuid.UUID,
    request: Request,
    body: SubscriptionUpdate,
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
) -> UserOut:
    """Change a user's package by hand (support). Mirrored to Supabase `profiles` like the webhook."""
    if body.subscription_tier != SubscriptionTier.free and body.subscription_expires_at is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "paid_tier_needs_expiry")
    user = (await session.execute(select(User).where(User.user_id == user_id).with_for_update())).scalar_one_or_none()
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user_not_found")
    user.subscription_tier = body.subscription_tier
    user.subscription_expires_at = body.subscription_expires_at
    await session.commit()
    await session.refresh(user)
    await invalidate_subscription(user_id, redis)
    try:
        await sync_profile_package(request.app.state.http, request.app.state.settings, user_id,
                                   user.subscription_tier, user.subscription_expires_at)
    except ProfileSyncError as exc:
        log.error("admin: package of %s saved in Postgres but NOT in Supabase profiles (%s)", user_id, exc)
    return _out(user)
