"""Deleting a player's account and data (GDPR "right to erasure"; Riot's developer policies ask for it too).

What goes, in this order:
  1. Qdrant: every remembered mistake of the player (player memory).
  2. Postgres: the `users` row. coach_progress and the usage numbers go with it (ON DELETE CASCADE); match summaries
     stay only as anonymous rows (user_id SET NULL), they carry no Riot ID or name.
  3. Redis: cached package, VIP / FOUNDER answers, coach conversations, limits and challenges keyed by the user id.
  4. Supabase: the auth user (Auth admin API, service role). `profiles` and the other per-user
     tables reference auth.users ON DELETE CASCADE, so they go with it.

A player with a running paid subscription must cancel it in Paddle first (409), so nobody is
billed for an account that no longer exists.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass, field

import httpx
from redis.asyncio import Redis
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models import BillingSubscription, SubscriptionTier, User
from app.services.billing import LIVE_STATUSES

log = logging.getLogger("riftsense.account_deletion")

REDIS_KEYS = ("sub:{u}", "flags:{u}", "founder:pro:{u}", "founder:tries:{u}", "founder:chal:{u}", "ingest:{u}",
              "llm:player:{u}", "billing:checkout:{u}", "voice:rl:{u}", "coach:rl:{u}", "export:rl:{u}")


class ActiveSubscription(Exception):
    pass


@dataclass
class DeletionReport:
    postgres: bool = False
    memory: bool = False
    cache: bool = False
    supabase: str = "skipped"  # deleted | not_found | not_configured | failed
    notes: list[str] = field(default_factory=list)


async def delete_supabase_user(user_id: uuid.UUID, settings: Settings, http: httpx.AsyncClient) -> str:
    if not (settings.supabase_url and settings.supabase_service_role_key):
        return "not_configured"
    key = settings.supabase_service_role_key
    try:
        r = await http.delete(
            f"{settings.supabase_url.rstrip('/')}/auth/v1/admin/users/{user_id}",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
            timeout=settings.user_flags_timeout,
        )
    except httpx.HTTPError as exc:
        log.error("account deletion: Supabase unreachable for %s (%s)", user_id, type(exc).__name__)
        return "failed"
    if r.status_code in (200, 204):
        return "deleted"
    if r.status_code == 404:
        return "not_found"
    log.error("account deletion: Supabase answered HTTP %s for %s", r.status_code, user_id)
    return "failed"


async def delete_account(
    user_id: uuid.UUID, session: AsyncSession, redis: Redis, memory, settings: Settings, http: httpx.AsyncClient,
) -> DeletionReport:
    rep = DeletionReport()
    user = await session.get(User, user_id)
    if user is not None and user.paddle_subscription_id and user.subscription_tier != SubscriptionTier.free:
        # Also while a failed payment is being retried (expired access): Paddle may still charge it.
        raise ActiveSubscription()
    if await session.scalar(select(BillingSubscription.subscription_id).where(
            BillingSubscription.user_id == user_id, BillingSubscription.status.in_(LIVE_STATUSES), ~BillingSubscription.ends).limit(1)):
        raise ActiveSubscription()  # paused, or a second one that Paddle has not cancelled yet

    try:
        await memory.delete_all()
        rep.memory = True
    except Exception as exc:  # noqa: BLE001 - reported, the rest still runs
        log.error("account deletion: player memory of %s not deleted (%s)", user_id, type(exc).__name__)
        rep.notes.append("memory_failed")

    await session.execute(delete(User).where(User.user_id == user_id))
    await session.commit()
    rep.postgres = True

    try:
        # The coach conversations hold the player's own questions (they would expire after two hours).
        talks = [k async for k in redis.scan_iter(match=f"coach:conv:{user_id}:*", count=500)]
        await redis.delete(*[k.format(u=user_id) for k in REDIS_KEYS], *talks)
        rep.cache = True
    except Exception:  # noqa: BLE001
        rep.notes.append("cache_failed")

    rep.supabase = await delete_supabase_user(user_id, settings, http)
    return rep
